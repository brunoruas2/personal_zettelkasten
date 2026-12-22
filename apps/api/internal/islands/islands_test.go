package islands_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/brunofullstack/zettelkasten/api/internal/auth"
	"github.com/brunofullstack/zettelkasten/api/internal/db"
	"github.com/brunofullstack/zettelkasten/api/internal/islands"
	"github.com/go-chi/chi/v5"
	"github.com/golang-jwt/jwt/v5"
)

const secret = "test-secret"

type env struct {
	srv    http.Handler
	tokenA string
	tokenB string
	events *[]string
}

func newEnv(t *testing.T) env {
	t.Helper()
	database, err := db.Open(filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { database.Close() })
	token := func(id string) string {
		s, _ := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
			"sub": id, "role": "member", "exp": time.Now().Add(time.Hour).Unix(),
		}).SignedString([]byte(secret))
		return s
	}
	events := &[]string{}
	h := islands.NewHandler(islands.NewRepository(database)).WithNotify(func(_ context.Context, _ string, ids []string) {
		*events = append(*events, ids...)
	})
	r := chi.NewRouter()
	r.Group(func(r chi.Router) {
		r.Use(auth.RequireAuth(secret))
		r.Get("/api/map-islands", h.List)
		r.Put("/api/map-islands", h.Put)
	})
	return env{srv: r, tokenA: token("a"), tokenB: token("b"), events: events}
}

func (e env) do(method, path, token, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	e.srv.ServeHTTP(rec, req)
	return rec
}

func isle(id string, x float64, at int64) string {
	return fmt.Sprintf(`{"islands":[{"id":%q,"data":{"v":1,"x":%g,"y":0,"c":{"z1":[1.5,-2,3]}},"updated_at":%d}]}`, id, x, at)
}

func (e env) list(t *testing.T, token string) []islands.Island {
	t.Helper()
	var out struct {
		Islands []islands.Island `json:"islands"`
	}
	rec := e.do("GET", "/api/map-islands?since=0", token, "")
	if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &out) != nil {
		t.Fatalf("list: %d %s", rec.Code, rec.Body.String())
	}
	return out.Islands
}

func TestLastWriteWinsDevolveAVersaoDoServidor(t *testing.T) {
	e := newEnv(t)
	if rec := e.do("PUT", "/api/map-islands", e.tokenA, isle("i:t1", 10, 500)); rec.Code != 200 {
		t.Fatalf("put: %d %s", rec.Code, rec.Body.String())
	}
	// Gerada do zero (updated_at = 1) e empate perdem.
	for _, at := range []int64{1, 500} {
		rec := e.do("PUT", "/api/map-islands", e.tokenA, isle("i:t1", 99, at))
		var out struct {
			Ignored []islands.Island `json:"ignored"`
		}
		json.Unmarshal(rec.Body.Bytes(), &out)
		if len(out.Ignored) != 1 || out.Ignored[0].Data.X != 10 || out.Ignored[0].UpdatedAt != 500 {
			t.Fatalf("at=%d: ignored = %+v", at, out.Ignored)
		}
	}
	e.do("PUT", "/api/map-islands", e.tokenA, isle("i:t1", 20, 501))
	got := e.list(t, e.tokenA)
	if len(got) != 1 || got[0].Data.X != 20 || got[0].Data.C["z1"] != [3]float64{1.5, -2, 3} {
		t.Fatalf("got %+v", got)
	}
	if len(*e.events) != 2 {
		t.Fatalf("só gravação efetiva publica: %v", *e.events)
	}
}

func TestIlhasSaoPorUsuario(t *testing.T) {
	e := newEnv(t)
	e.do("PUT", "/api/map-islands", e.tokenA, isle("l:none:0", 1, 10))
	if got := e.list(t, e.tokenB); len(got) != 0 {
		t.Fatalf("b vê ilhas de a: %+v", got)
	}
}

func TestRecusaDadoInvalido(t *testing.T) {
	e := newEnv(t)
	bad := []string{
		isle("x", 1, 10),
		isle("i:../t", 1, 10),
		isle("i:t", 1, 0),
		isle("i:t", 1e9, 10),
		`{"islands":[{"id":"i:t","data":{"v":2,"x":0,"y":0,"c":{}},"updated_at":1}]}`,
		`{"islands":[{"id":"i:t","data":{"v":1,"x":0,"y":0,"c":{"z":["a",0,0]}},"updated_at":1}]}`,
		`{"islands":[{"id":"i:t","data":{"v":1,"x":0,"y":0,"c":{"z z":[0,0,0]}},"updated_at":1}]}`,
	}
	for _, b := range bad {
		if rec := e.do("PUT", "/api/map-islands", e.tokenA, b); rec.Code != 400 {
			t.Errorf("%s → %d", b, rec.Code)
		}
	}
	if got := e.list(t, e.tokenA); len(got) != 0 {
		t.Fatalf("nada devia ser gravado: %+v", got)
	}
}

func TestExigeJWT(t *testing.T) {
	e := newEnv(t)
	if rec := e.do("GET", "/api/map-islands", "zk_"+strings.Repeat("a", 64), ""); rec.Code != 401 {
		t.Fatalf("chave de API: %d", rec.Code)
	}
}
