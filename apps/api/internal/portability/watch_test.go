package portability_test

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"hash/crc32"
	"net/http/httptest"
	"strings"
	"testing"
)

// Chave de backup dos testes (64 hex minúsculos).
const watchKey = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

type zkwNote struct {
	ID, Title, T9, Body string
	Song                bool
	Out, In             []uint32
	UpdatedAt           uint32
}

type zkwFile struct {
	Notes []zkwNote
	Hubs  []uint32
}

// decodeZKW é o leitor mínimo do formato: só usa o cabeçalho e os offsets,
// como o firmware do relógio.
func decodeZKW(t *testing.T, b []byte) zkwFile {
	t.Helper()
	le := binary.LittleEndian
	if len(b) < 64 || string(b[0:4]) != "ZKW1" {
		t.Fatalf("magic inválido")
	}
	if v := le.Uint16(b[4:]); v != 1 {
		t.Fatalf("versão %d", v)
	}
	if hs := le.Uint16(b[6:]); hs != 64 {
		t.Fatalf("header_size %d", hs)
	}
	if got, want := crc32.ChecksumIEEE(b[64:]), le.Uint32(b[60:]); got != want {
		t.Fatalf("crc %08x, cabeçalho diz %08x", got, want)
	}
	n := int(le.Uint32(b[16:]))
	hubCount := int(le.Uint32(b[20:]))
	indexOff := int(le.Uint32(b[56:]))
	str := func(off uint32, l int) string {
		end := int(off) + l
		if b[end] != 0 {
			t.Fatalf("string em %d sem NUL", off)
		}
		return string(b[off:end])
	}
	u32s := func(off uint32, k int) []uint32 {
		var out []uint32
		for i := 0; i < k; i++ {
			out = append(out, le.Uint32(b[int(off)+4*i:]))
		}
		return out
	}
	var f zkwFile
	for i := 0; i < n; i++ {
		e := b[indexOff+40*i : indexOff+40*(i+1)]
		out, in := int(le.Uint16(e[32:])), int(le.Uint16(e[34:]))
		links := le.Uint32(e[28:])
		f.Notes = append(f.Notes, zkwNote{
			ID:        str(le.Uint32(e[0:]), int(le.Uint16(e[4:]))),
			Title:     str(le.Uint32(e[8:]), int(le.Uint16(e[6:]))),
			T9:        str(le.Uint32(e[12:]), int(le.Uint16(e[16:]))),
			Song:      le.Uint16(e[18:])&1 != 0,
			Body:      str(le.Uint32(e[20:]), int(le.Uint32(e[24:]))),
			Out:       u32s(links, out),
			In:        u32s(links+uint32(4*out), in),
			UpdatedAt: le.Uint32(e[36:]),
		})
	}
	f.Hubs = u32s(le.Uint32(b[48:]), hubCount)
	return f
}

// watchEnv cria o ambiente com a chave de backup de alice registrada.
func watchEnv(t *testing.T) *env {
	t.Helper()
	e := newEnv(t, 1<<20)
	sum := sha256.Sum256([]byte(watchKey))
	raw := openRaw(t, e.dbPath)
	mustExec(t, raw, `INSERT INTO backup_keys (key_hash, user_id, created_at) VALUES (?, ?, 1)`, hex.EncodeToString(sum[:]), e.userA)
	return e
}

func (e *env) watch(t *testing.T, auth, query, ifNoneMatch string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest("GET", "/api/watch/export"+query, nil)
	if auth != "" {
		req.Header.Set("Authorization", auth)
	}
	if ifNoneMatch != "" {
		req.Header.Set("If-None-Match", ifNoneMatch)
	}
	rec := httptest.NewRecorder()
	e.srv.ServeHTTP(rec, req)
	return rec
}

func (e *env) create(t *testing.T, token, title, body string) string {
	t.Helper()
	payload, _ := json.Marshal(map[string]any{"title": title, "body": body, "tags": []string{}})
	rec := e.do("POST", "/api/zettels", token, bytes.NewReader(payload))
	if rec.Code >= 300 {
		t.Fatalf("create %q: %d %s", title, rec.Code, rec.Body.String())
	}
	var z struct {
		ID string `json:"id"`
	}
	json.Unmarshal(rec.Body.Bytes(), &z)
	return z.ID
}

func TestWatchExportAuth(t *testing.T) {
	e := watchEnv(t)
	cases := []struct {
		name, auth, query string
		want              int
	}{
		{"sem header", "", "", 401},
		{"chave na query", "", "?key=" + watchKey, 401},
		{"chave de API", "Bearer zk_" + watchKey, "", 401},
		{"chave desconhecida", "Bearer " + strings.Repeat("f", 64), "", 401},
		{"JWT", "Bearer " + e.tokenA, "", 401},
		{"chave válida", "Bearer " + watchKey, "", 200},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if rec := e.watch(t, c.auth, c.query, ""); rec.Code != c.want {
				t.Errorf("status %d, want %d (%s)", rec.Code, c.want, rec.Body.String())
			}
		})
	}
}

func TestWatchExportContent(t *testing.T) {
	e := watchEnv(t)
	raw := openRaw(t, e.dbPath)

	alvo := e.create(t, e.tokenA, "Hábitos Atômicos", "corpo ![i](zk:img/x)")
	origem := e.create(t, e.tokenA, "Origem", "ver [[Hábitos Atômicos|hábitos]]\n```chords\n[Am] letra\n```")
	e.create(t, e.tokenB, "Segredo do Bob", "não pode vazar")
	mustExec(t, raw, `INSERT INTO zettels (id, user_id, title, created_at, updated_at, deleted_at) VALUES ('del', ?, 'apagado', 1, 2, 3)`, e.userA)
	mustExec(t, raw, `INSERT INTO links (source_id, target_id) VALUES (?, 'del')`, origem)
	// Ordem de recentes determinística.
	mustExec(t, raw, `UPDATE zettels SET updated_at = 5000 WHERE id = ?`, alvo)
	mustExec(t, raw, `UPDATE zettels SET updated_at = 9000 WHERE id = ?`, origem)

	rec := e.watch(t, "Bearer "+watchKey, "", "")
	if rec.Code != 200 {
		t.Fatalf("status %d %s", rec.Code, rec.Body.String())
	}
	if ct := rec.Header().Get("Content-Type"); ct != "application/octet-stream" {
		t.Errorf("content-type %q", ct)
	}
	if cl := rec.Header().Get("Content-Length"); cl == "" {
		t.Error("sem Content-Length")
	}
	f := decodeZKW(t, rec.Body.Bytes())

	if len(f.Notes) != 2 {
		t.Fatalf("notas = %d: %+v", len(f.Notes), f.Notes)
	}
	o, a := f.Notes[0], f.Notes[1]
	if o.ID != origem || a.ID != alvo {
		t.Fatalf("ordem de recentes: %s, %s", o.ID, a.ID)
	}
	if o.UpdatedAt != 9 {
		t.Errorf("updated_at em segundos = %d", o.UpdatedAt)
	}
	if !o.Song || a.Song {
		t.Errorf("song: origem=%v alvo=%v", o.Song, a.Song)
	}
	if !strings.HasPrefix(o.Body, "ver hábitos\n```chords\n[Am] letra\n```") {
		t.Errorf("corpo origem %q", o.Body)
	}
	if a.Body != "corpo [imagem]" {
		t.Errorf("corpo alvo %q", a.Body)
	}
	if a.T9 != "4224867 28664267" || a.Title != "Hábitos Atômicos" {
		t.Errorf("título/t9 %q %q", a.Title, a.T9)
	}
	if len(o.Out) != 1 || o.Out[0] != 1 || len(a.In) != 1 || a.In[0] != 0 {
		t.Errorf("links: origem.out=%v alvo.in=%v", o.Out, a.In)
	}
	if len(f.Hubs) != 2 {
		t.Errorf("hubs %v", f.Hubs)
	}
	if bytes.Contains(rec.Body.Bytes(), []byte("Bob")) || bytes.Contains(rec.Body.Bytes(), []byte("apagado")) {
		t.Error("vazou zettel de outro usuário ou apagado")
	}
}

func TestWatchExportETag(t *testing.T) {
	e := watchEnv(t)
	id := e.create(t, e.tokenA, "Nota", "v1")

	first := e.watch(t, "Bearer "+watchKey, "", "")
	etag := first.Header().Get("ETag")
	if first.Code != 200 || !strings.HasPrefix(etag, `"zkw1-`) {
		t.Fatalf("status %d etag %q", first.Code, etag)
	}

	same := e.watch(t, "Bearer "+watchKey, "", etag)
	if same.Code != 304 || same.Body.Len() != 0 {
		t.Fatalf("sem mudança: status %d, corpo %d bytes", same.Code, same.Body.Len())
	}

	raw := openRaw(t, e.dbPath)
	mustExec(t, raw, `UPDATE zettels SET body = 'v2', updated_at = updated_at + 1000 WHERE id = ?`, id)
	changed := e.watch(t, "Bearer "+watchKey, "", etag)
	if changed.Code != 200 || changed.Header().Get("ETag") == etag {
		t.Fatalf("depois de editar: status %d etag %q", changed.Code, changed.Header().Get("ETag"))
	}
}
