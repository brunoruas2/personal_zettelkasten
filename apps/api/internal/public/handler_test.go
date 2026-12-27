package public_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/brunofullstack/zettelkasten/api/internal/auth"
	"github.com/brunofullstack/zettelkasten/api/internal/db"
	"github.com/brunofullstack/zettelkasten/api/internal/images"
	"github.com/brunofullstack/zettelkasten/api/internal/public"
	"github.com/brunofullstack/zettelkasten/api/internal/zettel"
	"github.com/go-chi/chi/v5"
)

type env struct {
	r         *chi.Mux
	svc       *zettel.Service
	user, bob string
}

func newEnv(t *testing.T) *env {
	t.Helper()
	database, err := db.Open(filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { database.Close() })
	users := auth.NewRepository(database)
	alice, err := users.CreateUser("alice", "password-a", "member")
	if err != nil {
		t.Fatal(err)
	}
	bob, err := users.CreateUser("bob", "password-b", "member")
	if err != nil {
		t.Fatal(err)
	}
	svc := zettel.NewService(zettel.NewRepository(database), images.NewRepository(database))
	h := public.NewHandler(public.NewRepository(database), svc)
	r := chi.NewRouter()
	r.Get("/api/public/{token}", h.View)
	r.Post("/api/public/{token}/ops", h.Ops)
	r.Put("/api/public-links/{id}", h.Publish)
	r.Delete("/api/public-links/{id}", h.Revoke)
	r.With(auth.RequireAuth("secret")).Put("/locked/{id}", h.Publish)
	return &env{r: r, svc: svc, user: alice.ID, bob: bob.ID}
}

func (e *env) do(t *testing.T, method, path, userID, body string) (int, map[string]any) {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if userID != "" {
		// Chama o handler como o middleware JWT deixaria o contexto.
		req = req.WithContext(context.WithValue(req.Context(), auth.UserIDKey, userID))
	}
	w := httptest.NewRecorder()
	e.r.ServeHTTP(w, req)
	out := map[string]any{}
	_ = json.Unmarshal(w.Body.Bytes(), &out)
	return w.Code, out
}

func (e *env) publish(t *testing.T, title, body string) (id, token string) {
	t.Helper()
	z, err := e.svc.Create(context.Background(), e.user, zettel.CreateInput{Title: title, Body: body})
	if err != nil {
		t.Fatal(err)
	}
	_, out := e.do(t, "PUT", "/api/public-links/"+z.ID, e.user, "")
	token, _ = out["token"].(string)
	if len(token) != 43 {
		t.Fatalf("token %q", token)
	}
	return z.ID, token
}

func TestPublishViewRevoke(t *testing.T) {
	e := newEnv(t)
	id, token := e.publish(t, "Mercado", "- [ ] Leite")

	if _, out := e.do(t, "PUT", "/api/public-links/"+id, e.user, ""); out["token"] != token {
		t.Fatal("publicar de novo deve manter o link")
	}
	if code, _ := e.do(t, "PUT", "/api/public-links/"+id, e.bob, ""); code != http.StatusNotFound {
		t.Fatalf("zettel alheio: %d", code)
	}
	req := httptest.NewRequest("PUT", "/locked/"+id, nil)
	req.Header.Set("Authorization", "Bearer zk_"+strings.Repeat("a", 64))
	w := httptest.NewRecorder()
	e.r.ServeHTTP(w, req)
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("chave de API: %d", w.Code)
	}

	code, out := e.do(t, "GET", "/api/public/"+token, "", "")
	if code != http.StatusOK || len(out) != 3 || out["body"] != "- [ ] Leite" {
		t.Fatalf("view %d %v", code, out)
	}

	e.do(t, "DELETE", "/api/public-links/"+id, e.user, "")
	if code, _ := e.do(t, "GET", "/api/public/"+token, "", ""); code != http.StatusNotFound {
		t.Fatalf("revogado: %d", code)
	}
	if _, out := e.do(t, "PUT", "/api/public-links/"+id, e.user, ""); out["token"] == token {
		t.Fatal("republicar deve gerar outro token")
	}
}

func TestDeletedZettel(t *testing.T) {
	e := newEnv(t)
	id, token := e.publish(t, "Mercado", "- [ ] Leite")
	if err := e.svc.Delete(context.Background(), e.user, id); err != nil {
		t.Fatal(err)
	}
	if code, _ := e.do(t, "GET", "/api/public/"+token, "", ""); code != http.StatusNotFound {
		t.Fatalf("apagado: %d", code)
	}
}

func TestOpsReplayAndConcurrency(t *testing.T) {
	e := newEnv(t)
	id, token := e.publish(t, "Mercado", "- [ ] Leite")
	url := "/api/public/" + token + "/ops"

	op := `{"ops":[{"op":"set","text":"Leite","nth":0,"checked":true},{"op":"add","text":"Pão"}]}`
	e.do(t, "POST", url, "", op)
	_, out := e.do(t, "POST", url, "", op)
	if out["body"] != "- [x] Leite\n\n## Organizar depois\n\n- [ ] Pão" {
		t.Fatalf("reenvio: %q", out["body"])
	}

	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			e.do(t, "POST", url, "", fmt.Sprintf(`{"ops":[{"op":"add","text":"item %d"}]}`, i))
		}(i)
	}
	wg.Wait()
	z, err := e.svc.Get(e.user, id)
	if err != nil {
		t.Fatal(err)
	}
	if n := strings.Count(z.Body, "item "); n != 8 {
		t.Fatalf("concorrência: %d itens em %q", n, z.Body)
	}
}

func TestOpsLimits(t *testing.T) {
	e := newEnv(t)
	_, token := e.publish(t, "Mercado", "")
	url := "/api/public/" + token + "/ops"
	many := `{"ops":[` + strings.Repeat(`{"op":"add","text":"a"},`, 50) + `{"op":"add","text":"a"}]}`
	if code, _ := e.do(t, "POST", url, "", many); code != http.StatusBadRequest {
		t.Fatalf("51 ações: %d", code)
	}
	_, out := e.do(t, "POST", url, "", `{"ops":[{"op":"add","text":"`+strings.Repeat("a", 201)+`"}]}`)
	if out["rejected"] != float64(1) {
		t.Fatalf("item longo: %v", out)
	}
	last := 0
	for i := 0; i < 125; i++ {
		last, _ = e.do(t, "GET", "/api/public/"+token, "", "")
	}
	if last != http.StatusTooManyRequests {
		t.Fatalf("limite por minuto: %d", last)
	}
}
