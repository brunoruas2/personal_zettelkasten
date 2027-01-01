package zettel

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/brunofullstack/zettelkasten/api/internal/models"
)

type Repository struct {
	db *sql.DB
}

func NewRepository(db *sql.DB) *Repository {
	return &Repository{db: db}
}

func (r *Repository) List(userID string, since int64, query string) ([]models.Zettel, error) {
	return r.ListFiltered(userID, since, query, TypeFilter{})
}

// ListFiltered é o List restrito a um tipo e/ou nível (atribuições vivas).
func (r *Repository) ListFiltered(userID string, since int64, query string, f TypeFilter) ([]models.Zettel, error) {
	var (
		rows *sql.Rows
		err  error
	)
	clause, extra := f.sql("z")
	switch {
	case query != "":
		args := append([]any{query + "*", userID}, extra...)
		rows, err = r.db.Query(`
			SELECT z.id, z.user_id, z.title, z.body, z.tags, z.created_at, z.updated_at, z.deleted_at
			FROM zettels z
			JOIN zettels_fts fts ON z.rowid = fts.rowid
			WHERE zettels_fts MATCH ? AND z.user_id = ? AND z.deleted_at IS NULL`+clause+`
			ORDER BY rank
		`, args...)
	case since > 0:
		args := append([]any{userID, since}, extra...)
		rows, err = r.db.Query(`
			SELECT z.id, z.user_id, z.title, z.body, z.tags, z.created_at, z.updated_at, z.deleted_at
			FROM zettels z WHERE z.user_id = ? AND z.updated_at > ?`+clause+` ORDER BY z.updated_at DESC
		`, args...)
	default:
		args := append([]any{userID}, extra...)
		rows, err = r.db.Query(`
			SELECT z.id, z.user_id, z.title, z.body, z.tags, z.created_at, z.updated_at, z.deleted_at
			FROM zettels z WHERE z.user_id = ? AND z.deleted_at IS NULL`+clause+` ORDER BY z.updated_at DESC
		`, args...)
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanRows(rows)
}

func (r *Repository) GetByID(userID, id string) (*models.Zettel, error) {
	row := r.db.QueryRow(`
		SELECT id, user_id, title, body, tags, created_at, updated_at, deleted_at
		FROM zettels WHERE id = ? AND user_id = ? AND deleted_at IS NULL
	`, id, userID)
	z, err := scanRow(row)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	return z, err
}

func (r *Repository) Create(z *models.Zettel) error {
	tags, err := json.Marshal(z.Tags)
	if err != nil {
		return err
	}
	_, err = r.db.Exec(`
		INSERT INTO zettels (id, user_id, title, body, tags, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)
	`, z.ID, z.UserID, z.Title, z.Body, string(tags), z.CreatedAt, z.UpdatedAt)
	if err != nil && strings.Contains(err.Error(), "UNIQUE constraint failed") {
		return conflict("id already exists")
	}
	return err
}

func (r *Repository) Update(z *models.Zettel) error {
	tags, err := json.Marshal(z.Tags)
	if err != nil {
		return err
	}
	res, err := r.db.Exec(`
		UPDATE zettels SET title=?, body=?, tags=?, updated_at=?
		WHERE id=? AND user_id=? AND deleted_at IS NULL
	`, z.Title, z.Body, string(tags), z.UpdatedAt, z.ID, z.UserID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

func (r *Repository) Delete(userID, id string, now int64) error {
	tx, err := r.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback() //nolint:errcheck
	res, err := tx.Exec(`
		UPDATE zettels SET deleted_at=?, updated_at=? WHERE id=? AND user_id=? AND deleted_at IS NULL
	`, now, now, id, userID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	// A vaga na galáxia é liberada junto; o cliente apaga a sua ao receber o
	// zettel deletado pelo pull.
	return tx.Commit()
}

func (r *Repository) UpsertLinks(sourceID string, links []models.Link) error {
	tx, err := r.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	if _, err := tx.Exec(`DELETE FROM links WHERE source_id = ?`, sourceID); err != nil {
		return err
	}
	for _, l := range links {
		var typeVal interface{}
		if l.Type != "" {
			typeVal = l.Type
		}
		if _, err := tx.Exec(
			`INSERT OR IGNORE INTO links (source_id, target_id, type) VALUES (?, ?, ?)`,
			sourceID, l.TargetID, typeVal,
		); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (r *Repository) GetBacklinks(userID, targetID string) ([]models.Zettel, error) {
	rows, err := r.db.Query(`
		SELECT z.id, z.user_id, z.title, z.body, z.tags, z.created_at, z.updated_at, z.deleted_at
		FROM zettels z
		JOIN links l ON l.source_id = z.id
		WHERE l.target_id = ? AND z.user_id = ? AND z.deleted_at IS NULL
	`, targetID, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanRows(rows)
}

func (r *Repository) GetAllLinks(userID string) ([]models.Link, error) {
	rows, err := r.db.Query(`
		SELECT l.source_id, l.target_id, l.type FROM links l
		JOIN zettels z ON z.id = l.source_id
		WHERE z.user_id = ? AND z.deleted_at IS NULL
	`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var links []models.Link
	for rows.Next() {
		var l models.Link
		var typ sql.NullString
		if err := rows.Scan(&l.SourceID, &l.TargetID, &typ); err != nil {
			return nil, err
		}
		if typ.Valid {
			l.Type = typ.String
		}
		links = append(links, l)
	}
	if links == nil {
		links = []models.Link{}
	}
	return links, rows.Err()
}

// ExportStamp devolve a contagem de zettels do usuário (inclusive apagados) e o
// maior updated_at: carimbo barato da versão da base, base do ETag do export
// do relógio. O soft-delete também atualiza updated_at.
func (r *Repository) ExportStamp(userID string) (count, maxUpdatedAt int64, err error) {
	err = r.db.QueryRow(`
		SELECT COUNT(*), COALESCE(MAX(updated_at), 0) FROM zettels WHERE user_id = ?
	`, userID).Scan(&count, &maxUpdatedAt)
	return count, maxUpdatedAt, err
}

func (r *Repository) FindByTitle(userID, title string) (*models.Zettel, error) {
	row := r.db.QueryRow(`
		SELECT id, user_id, title, body, tags, created_at, updated_at, deleted_at
		FROM zettels WHERE title = ? AND user_id = ? AND deleted_at IS NULL LIMIT 1
	`, title, userID)
	z, err := scanRow(row)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	return z, err
}

// Tipos gravados em links.type (vazio = link comum de conhecimento).
const (
	LinkParent = "parent-ref" // [[^título]]: o alvo é o pai
	LinkSource = "source-ref" // [[@título]]: o alvo é a fonte
)

// parsedLink é o título de um [[wiki link]] e o tipo dado pelo prefixo.
type parsedLink struct {
	title string
	typ   string
}

// parseLinkTitles extrai títulos de [[wiki links]] do corpo do zettel.
func parseLinkTitles(body string) []parsedLink {
	var links []parsedLink
	for {
		start := strings.Index(body, "[[")
		if start == -1 {
			break
		}
		end := strings.Index(body[start:], "]]")
		if end == -1 {
			break
		}
		inner := body[start+2 : start+end]
		if pipeIdx := strings.Index(inner, "|"); pipeIdx != -1 {
			inner = inner[:pipeIdx]
		}
		l := parsedLink{title: inner}
		switch {
		case strings.HasPrefix(inner, "^"):
			l = parsedLink{title: inner[1:], typ: LinkParent}
		case strings.HasPrefix(inner, "@"):
			l = parsedLink{title: inner[1:], typ: LinkSource}
		}
		if l.title != "" {
			links = append(links, l)
		}
		body = body[start+end+2:]
	}
	return links
}

// SyncLinks resolve os [[wiki links]] do corpo e regrava as linhas de saída do
// zettel. Cabe um link por par de zettels: conhecimento (comum ou pai) vence
// fonte, em qualquer ordem no corpo; entre comum e pai vale o primeiro.
func (r *Repository) SyncLinks(userID, sourceID, body string) error {
	var links, sources []models.Link
	for _, p := range parseLinkTitles(body) {
		z, err := r.FindByTitle(userID, p.title)
		if err != nil || z == nil {
			continue
		}
		l := models.Link{SourceID: sourceID, TargetID: z.ID, Type: p.typ}
		if p.typ == LinkSource {
			sources = append(sources, l)
		} else {
			links = append(links, l)
		}
	}
	return r.UpsertLinks(sourceID, append(links, sources...))
}

// ResyncSourceLinks refaz os links dos zettels vivos que têm [[@ no corpo, de
// todos os usuários, sem tocar corpo nem updated_at. Roda no boot: cobre o que
// foi escrito antes de o servidor conhecer o link de fonte.
func (r *Repository) ResyncSourceLinks() (int, error) {
	rows, err := r.db.Query(`SELECT user_id, id, body FROM zettels WHERE deleted_at IS NULL AND instr(body, '[[@') > 0`)
	if err != nil {
		return 0, err
	}
	type item struct{ user, id, body string }
	var items []item
	for rows.Next() {
		var i item
		if err := rows.Scan(&i.user, &i.id, &i.body); err != nil {
			rows.Close()
			return 0, err
		}
		items = append(items, i)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return 0, err
	}
	for _, i := range items {
		if err := r.SyncLinks(i.user, i.id, i.body); err != nil {
			return 0, err
		}
	}
	return len(items), nil
}

// --- scan helpers ---

func scanRow(row *sql.Row) (*models.Zettel, error) {
	var z models.Zettel
	var tagsJSON string
	var deletedAt sql.NullInt64
	if err := row.Scan(&z.ID, &z.UserID, &z.Title, &z.Body, &tagsJSON, &z.CreatedAt, &z.UpdatedAt, &deletedAt); err != nil {
		return nil, err
	}
	if err := json.Unmarshal([]byte(tagsJSON), &z.Tags); err != nil || z.Tags == nil {
		z.Tags = []string{}
	}
	if deletedAt.Valid {
		z.DeletedAt = &deletedAt.Int64
	}
	return &z, nil
}

// ListMeta é o List sem corpo (pull do índice): mesmas linhas e ordem do
// delta, inclusive deletados. body_len em bytes, como o TextEncoder do cliente.
func (r *Repository) ListMeta(userID string, since int64) ([]models.ZettelMeta, error) {
	var (
		rows *sql.Rows
		err  error
	)
	if since > 0 {
		rows, err = r.db.Query(`
			SELECT id, title, tags, created_at, updated_at, deleted_at, length(CAST(body AS BLOB))
			FROM zettels WHERE user_id = ? AND updated_at > ? ORDER BY updated_at DESC
		`, userID, since)
	} else {
		rows, err = r.db.Query(`
			SELECT id, title, tags, created_at, updated_at, deleted_at, length(CAST(body AS BLOB))
			FROM zettels WHERE user_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC
		`, userID)
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []models.ZettelMeta{}
	for rows.Next() {
		var m models.ZettelMeta
		var tagsJSON string
		var deletedAt sql.NullInt64
		var bodyLen sql.NullInt64
		if err := rows.Scan(&m.ID, &m.Title, &tagsJSON, &m.CreatedAt, &m.UpdatedAt, &deletedAt, &bodyLen); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(tagsJSON), &m.Tags); err != nil || m.Tags == nil {
			m.Tags = []string{}
		}
		if deletedAt.Valid {
			m.DeletedAt = &deletedAt.Int64
		}
		m.BodyLen = bodyLen.Int64
		out = append(out, m)
	}
	return out, rows.Err()
}

// Bodies devolve o corpo dos zettels vivos do usuário entre `ids`; ids
// desconhecidos ou de outro usuário são ignorados.
func (r *Repository) Bodies(userID string, ids []string) ([]models.ZettelBody, error) {
	out := []models.ZettelBody{}
	if len(ids) == 0 {
		return out, nil
	}
	placeholders := strings.TrimSuffix(strings.Repeat("?,", len(ids)), ",")
	args := make([]any, 0, len(ids)+1)
	args = append(args, userID)
	for _, id := range ids {
		args = append(args, id)
	}
	rows, err := r.db.Query(`
		SELECT id, body, updated_at FROM zettels
		WHERE user_id = ? AND deleted_at IS NULL AND id IN (`+placeholders+`)
	`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var b models.ZettelBody
		if err := rows.Scan(&b.ID, &b.Body, &b.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

func scanRows(rows *sql.Rows) ([]models.Zettel, error) {
	var zettels []models.Zettel
	for rows.Next() {
		var z models.Zettel
		var tagsJSON string
		var deletedAt sql.NullInt64
		if err := rows.Scan(&z.ID, &z.UserID, &z.Title, &z.Body, &tagsJSON, &z.CreatedAt, &z.UpdatedAt, &deletedAt); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(tagsJSON), &z.Tags); err != nil || z.Tags == nil {
			z.Tags = []string{}
		}
		if deletedAt.Valid {
			z.DeletedAt = &deletedAt.Int64
		}
		zettels = append(zettels, z)
	}
	if zettels == nil {
		zettels = []models.Zettel{}
	}
	return zettels, rows.Err()
}

// BulkImport imports zettels with per-zettel isolation: each zettel succeeds or
// fails independently. Import wins when input.updated_at > existing.updated_at.
// Returns the zettels that were actually inserted/updated (for link rebuilding).
func (r *Repository) BulkImport(userID string, zettels []models.Zettel) (imported, skipped int, done []models.Zettel, errs []string, err error) {
	now := time.Now().UnixMilli()

	for _, z := range zettels {
		if z.Title == "" {
			errs = append(errs, fmt.Sprintf("id=%s: título vazio", z.ID))
			continue
		}
		if z.Tags == nil {
			z.Tags = []string{}
		}
		tagsJSON, _ := json.Marshal(z.Tags)

		var existingUpdatedAt int64
		var existingDeletedAt sql.NullInt64
		scanErr := r.db.QueryRow(
			`SELECT updated_at, deleted_at FROM zettels WHERE id = ? AND user_id = ?`,
			z.ID, userID,
		).Scan(&existingUpdatedAt, &existingDeletedAt)

		if scanErr == sql.ErrNoRows {
			if z.CreatedAt == 0 {
				z.CreatedAt = now
			}
			if z.UpdatedAt == 0 {
				z.UpdatedAt = now
			}
			if z.ID == "" {
				z.ID = fmt.Sprintf("%d", now)
			}
			_, insErr := r.db.Exec(
				`INSERT INTO zettels (id, user_id, title, body, tags, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
				z.ID, userID, z.Title, z.Body, string(tagsJSON), z.CreatedAt, z.UpdatedAt,
			)
			if insErr != nil {
				errs = append(errs, fmt.Sprintf(`"%s": %s`, z.Title, insErr.Error()))
				continue
			}
			imported++
			done = append(done, z)
		} else if scanErr == nil {
			if z.UpdatedAt <= existingUpdatedAt {
				skipped++
				if existingDeletedAt.Valid {
					errs = append(errs, fmt.Sprintf(`"%s" ignorado: foi deletado após a data deste backup — delete o zettel permanentemente no banco ou use um backup mais recente`, z.Title))
				}
				continue
			}
			_, updErr := r.db.Exec(
				`UPDATE zettels SET title=?, body=?, tags=?, updated_at=?, deleted_at=NULL WHERE id=? AND user_id=?`,
				z.Title, z.Body, string(tagsJSON), z.UpdatedAt, z.ID, userID,
			)
			if updErr != nil {
				errs = append(errs, fmt.Sprintf(`"%s": %s`, z.Title, updErr.Error()))
				continue
			}
			imported++
			done = append(done, z)
		} else {
			errs = append(errs, fmt.Sprintf("id=%s: %s", z.ID, scanErr.Error()))
		}
	}

	return imported, skipped, done, errs, nil
}
