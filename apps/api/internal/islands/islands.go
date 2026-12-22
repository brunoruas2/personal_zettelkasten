// Package islands guarda as ilhas do Mapa: a posição das cidades (zettels) de
// cada ilha. Uma linha por ilha, trocada inteira: o crescimento empurra
// vizinhas, e last-write-wins por cidade misturaria dois desenhos. Tabela
// própria: mexer no mapa nunca toca na linha do zettel (FTS5, updated_at).
package islands

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"regexp"
)

const (
	// MaxIslandBytes limita o JSON de uma ilha (cerca de 40 bytes por cidade).
	MaxIslandBytes = 256 << 10
	maxCoord       = 1e6
)

// ErrInvalid marca dado recusado pela validação.
var ErrInvalid = errors.New("invalid")

func invalid(format string, a ...any) error {
	return fmt.Errorf("%w: %s", ErrInvalid, fmt.Sprintf(format, a...))
}

// Data é o desenho da ilha: posição-base e zettel_id → [x, y, conexões].
type Data struct {
	V int                   `json:"v"`
	X float64               `json:"x"`
	Y float64               `json:"y"`
	C map[string][3]float64 `json:"c"`
}

// Island é uma ilha gravada. UpdatedAt é o relógio do cliente (decide o LWW).
type Island struct {
	ID        string `json:"id"`
	Data      Data   `json:"data"`
	UpdatedAt int64  `json:"updated_at"`
}

var (
	islandRE = regexp.MustCompile(`^(i:[A-Za-z0-9_-]{1,64}|l:[A-Za-z0-9_-]{1,64}:[0-9]{1,5})$`)
	zettelRE = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)
)

func okCoord(v float64) bool { return !math.IsNaN(v) && math.Abs(v) <= maxCoord }

// encode valida a ilha e devolve o JSON a gravar.
func (i *Island) encode() (string, error) {
	if !islandRE.MatchString(i.ID) {
		return "", invalid("id de ilha inválido")
	}
	if i.UpdatedAt <= 0 {
		return "", invalid("updated_at é obrigatório")
	}
	if i.Data.V != 1 {
		return "", invalid("versão de ilha desconhecida")
	}
	if !okCoord(i.Data.X) || !okCoord(i.Data.Y) {
		return "", invalid("coordenada fora do limite")
	}
	if i.Data.C == nil {
		i.Data.C = map[string][3]float64{}
	}
	for id, p := range i.Data.C {
		if !zettelRE.MatchString(id) || !okCoord(p[0]) || !okCoord(p[1]) || !okCoord(p[2]) || p[2] < 0 {
			return "", invalid("cidade inválida")
		}
	}
	b, err := json.Marshal(i.Data)
	if err != nil {
		return "", invalid("dados inválidos")
	}
	if len(b) > MaxIslandBytes {
		return "", invalid("ilha grande demais")
	}
	return string(b), nil
}

// Repository lê e grava ilhas, sempre por usuário.
type Repository struct {
	db *sql.DB
}

func NewRepository(db *sql.DB) *Repository { return &Repository{db: db} }

type scanner interface {
	Scan(dest ...any) error
}

func scan(s scanner) (Island, error) {
	var (
		i   Island
		raw string
	)
	if err := s.Scan(&i.ID, &raw, &i.UpdatedAt); err != nil {
		return i, err
	}
	return i, json.Unmarshal([]byte(raw), &i.Data)
}

// Since devolve as ilhas gravadas no servidor em synced_at >= since. O `>=`
// repete as do último milissegundo; o merge do cliente é idempotente.
func (r *Repository) Since(userID string, since int64) ([]Island, error) {
	rows, err := r.db.Query(`SELECT id, data, updated_at FROM map_islands WHERE user_id = ? AND synced_at >= ? ORDER BY id`, userID, since)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Island{}
	for rows.Next() {
		i, err := scan(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, i)
	}
	return out, rows.Err()
}

// Upsert grava o lote numa transação, last-write-wins por updated_at. Devolve
// em ignored a versão do servidor das ilhas que perderam (igual ou mais antiga):
// o cliente a adota sem esperar outro pull. Um item inválido recusa o lote.
func (r *Repository) Upsert(userID string, in []Island, now int64) (ignored []Island, err error) {
	tx, err := r.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback() //nolint:errcheck

	ignored = []Island{}
	for k := range in {
		data, err := in[k].encode()
		if err != nil {
			return nil, err
		}
		res, err := tx.Exec(`
			INSERT INTO map_islands (user_id, id, data, updated_at, synced_at) VALUES (?, ?, ?, ?, ?)
			ON CONFLICT (user_id, id) DO UPDATE SET
				data = excluded.data, updated_at = excluded.updated_at, synced_at = excluded.synced_at
			WHERE excluded.updated_at > map_islands.updated_at`,
			userID, in[k].ID, data, in[k].UpdatedAt, now)
		if err != nil {
			return nil, err
		}
		if n, _ := res.RowsAffected(); n > 0 {
			continue
		}
		cur, err := scan(tx.QueryRow(`SELECT id, data, updated_at FROM map_islands WHERE user_id = ? AND id = ?`, userID, in[k].ID))
		if err != nil {
			return nil, err
		}
		ignored = append(ignored, cur)
	}
	return ignored, tx.Commit()
}
