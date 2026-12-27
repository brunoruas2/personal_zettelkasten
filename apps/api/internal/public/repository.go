// Package public serve zettels por link secreto, sem login.
package public

import (
	"database/sql"
	"errors"
	"time"
)

type Repository struct{ db *sql.DB }

func NewRepository(db *sql.DB) *Repository { return &Repository{db: db} }

// TokenFor devolve o token do zettel publicado, ou "".
func (r *Repository) TokenFor(userID, zettelID string) (string, error) {
	var token string
	err := r.db.QueryRow(`SELECT token FROM public_links WHERE user_id=? AND zettel_id=?`, userID, zettelID).Scan(&token)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return token, err
}

// Insert publica; se já havia link, o antigo fica.
func (r *Repository) Insert(token, userID, zettelID string) error {
	_, err := r.db.Exec(`
		INSERT INTO public_links (token, user_id, zettel_id, created_at) VALUES (?, ?, ?, ?)
		ON CONFLICT (user_id, zettel_id) DO NOTHING
	`, token, userID, zettelID, time.Now().UnixMilli())
	return err
}

func (r *Repository) Delete(userID, zettelID string) error {
	_, err := r.db.Exec(`DELETE FROM public_links WHERE user_id=? AND zettel_id=?`, userID, zettelID)
	return err
}

// Resolve devolve o dono e o zettel do token; ok=false se não existe.
func (r *Repository) Resolve(token string) (userID, zettelID string, ok bool, err error) {
	err = r.db.QueryRow(`SELECT user_id, zettel_id FROM public_links WHERE token=?`, token).Scan(&userID, &zettelID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", "", false, nil
	}
	return userID, zettelID, err == nil, err
}
