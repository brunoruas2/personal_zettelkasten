package zettel_test

import (
	"path/filepath"
	"testing"

	"github.com/brunofullstack/zettelkasten/api/internal/auth"
	"github.com/brunofullstack/zettelkasten/api/internal/db"
	"github.com/brunofullstack/zettelkasten/api/internal/models"
	"github.com/brunofullstack/zettelkasten/api/internal/zettel"
)

func oneLink(t *testing.T, e *svcEnv, id string) zettel.LinkRef {
	t.Helper()
	out, _, err := e.svc.Links(e.user, id)
	if err != nil {
		t.Fatal(err)
	}
	if len(out) != 1 {
		t.Fatalf("links: %+v", out)
	}
	return out[0]
}

func TestSourceLinkTypeAndPrecedence(t *testing.T) {
	e := newSvc(t)
	e.mk(t, "SICP", "")
	cases := []struct {
		body           string
		parent, source bool
	}{
		{"[[@SICP]]", false, true},
		{"[[@SICP|SICP 1.1.3]]", false, true},
		{"[[@SICP]] e [[SICP]]", false, false},
		{"[[SICP]] e [[@SICP]]", false, false},
		{"[[@SICP]] e [[^SICP]]", true, false},
	}
	for _, c := range cases {
		l := oneLink(t, e, e.mk(t, "Nota "+c.body, c.body))
		if l.Parent != c.parent || l.Source != c.source {
			t.Errorf("%q: %+v", c.body, l)
		}
	}
}

func TestSourceLinkRenameAndRelink(t *testing.T) {
	e := newSvc(t)
	citing := e.mk(t, "Átomo", "[[@Livro|p. 3]]")
	id := e.mk(t, "Livro", "") // criado depois de citado
	if l := oneLink(t, e, citing); l.ID != id || !l.Source {
		t.Fatalf("não religou: %+v", l)
	}
	if _, _, err := e.svc.Rename(e.ctx, e.user, id, "Livro novo"); err != nil {
		t.Fatal(err)
	}
	if got := e.body(t, citing); got != "[[@Livro novo|p. 3]]" {
		t.Fatalf("corpo: %q", got)
	}
	if l := oneLink(t, e, citing); l.ID != id || !l.Source {
		t.Fatalf("link depois de renomear: %+v", l)
	}
	if _, _, err := e.svc.Rename(e.ctx, e.user, id, "@Livro"); err == nil {
		t.Fatal("título com @ deveria ser recusado")
	}
}

func TestResyncSourceLinksKeepsUpdatedAt(t *testing.T) {
	database, err := db.Open(filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { database.Close() })
	u, err := auth.NewRepository(database).CreateUser("alice", "password-a", "member")
	if err != nil {
		t.Fatal(err)
	}
	repo := zettel.NewRepository(database)
	svc := zettel.NewService(repo, nil)
	e := &svcEnv{svc: svc, user: u.ID, ctx: t.Context()}
	book := e.mk(t, "Livro", "")
	atom := e.mk(t, "Átomo", "[[@Livro]]")
	// Estado deixado pela versão anterior: corpo com [[@ e nenhum link.
	if err := repo.UpsertLinks(atom, []models.Link{}); err != nil {
		t.Fatal(err)
	}
	before, _ := svc.Get(u.ID, atom)
	for range 2 { // idempotente
		if n, err := repo.ResyncSourceLinks(); err != nil || n != 1 {
			t.Fatalf("resync: %d, %v", n, err)
		}
	}
	if l := oneLink(t, e, atom); l.ID != book || !l.Source {
		t.Fatalf("link: %+v", l)
	}
	if after, _ := svc.Get(u.ID, atom); after.UpdatedAt != before.UpdatedAt {
		t.Fatal("updated_at mudou")
	}
}
