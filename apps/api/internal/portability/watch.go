package portability

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"hash/crc32"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/brunofullstack/zettelkasten/api/internal/models"
	"github.com/brunofullstack/zettelkasten/api/internal/zettel"
)

// Export para o relógio (ESP32-S3, firmware S3Wear): um pacote binário único
// (ZKW v1) que o relógio grava no microSD e lê por offset, sem parse. Tudo que
// exige o grafo inteiro (recentes, backlinks, hubs, T9) é calculado aqui.
// Layout byte a byte: openspec/specs/watch-export e o design da change
// add-watch-export.

const (
	zkwMagic      = "ZKW1"
	zkwVersion    = 1
	zkwHeaderSize = 64
	zkwEntrySize  = 40
	zkwMaxHubs    = 30
	zkwFlagSong   = 1 << 0
)

// --- T9 ---

// t9Fold tira o acento das letras latinas usadas em português (e vizinhas).
// Tabela fixa: evita depender de golang.org/x/text para um conjunto pequeno.
var t9Fold = map[rune]rune{
	'á': 'a', 'à': 'a', 'â': 'a', 'ã': 'a', 'ä': 'a',
	'é': 'e', 'è': 'e', 'ê': 'e', 'ë': 'e',
	'í': 'i', 'ì': 'i', 'î': 'i', 'ï': 'i',
	'ó': 'o', 'ò': 'o', 'ô': 'o', 'õ': 'o', 'ö': 'o',
	'ú': 'u', 'ù': 'u', 'û': 'u', 'ü': 'u',
	'ç': 'c', 'ñ': 'n',
}

// t9Digit[l-'a'] é a tecla do teclado de telefone da letra l.
const t9Digit = "22233344455566677778889999"

// watchT9 converte um título na chave T9: palavras de dígitos separadas por um
// espaço. Letras viram a tecla, dígitos ficam, o resto separa palavras.
func watchT9(title string) string {
	var b strings.Builder
	pendingSep := false
	for _, r := range strings.ToLower(title) {
		if f, ok := t9Fold[r]; ok {
			r = f
		}
		var d byte
		switch {
		case r >= 'a' && r <= 'z':
			d = t9Digit[r-'a']
		case r >= '0' && r <= '9':
			d = byte(r)
		default:
			pendingSep = true
			continue
		}
		if pendingSep && b.Len() > 0 {
			b.WriteByte(' ')
		}
		pendingSep = false
		b.WriteByte(d)
	}
	return b.String()
}

// --- corpo ---

var (
	watchDrawRe  = regexp.MustCompile(`!\[[^\]]*\]\(zk:draw/[^)]*\)`)
	watchImageRe = regexp.MustCompile(`!\[[^\]]*\]\([^)]*\)`)
	watchWikiRe  = regexp.MustCompile(`\[\[[\^@]?([^\]|]*)(?:\|([^\]]*))?\]\]`)
)

// watchDiagramLangs são as cercas que o relógio não renderiza.
var watchDiagramLangs = map[string]bool{"plantuml": true, "mermaid": true, "abc": true}

// watchBody transforma o corpo em markdown básico para o relógio e diz se ele
// tem um bloco de cifra (```chords). Blocos cercados não sofrem as trocas
// inline; diagramas viram [diagrama].
func watchBody(body string) (string, bool) {
	lines := strings.Split(body, "\n")
	out := make([]string, 0, len(lines))
	song := false
	inFence, dropFence := false, false
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		isFence := strings.HasPrefix(trimmed, "```")
		if !inFence {
			if isFence {
				inFence = true
				lang := strings.ToLower(strings.TrimSpace(strings.TrimPrefix(trimmed, "```")))
				if i := strings.IndexAny(lang, " \t{"); i >= 0 {
					lang = lang[:i]
				}
				if lang == "chords" {
					song = true
				}
				dropFence = watchDiagramLangs[lang]
				if dropFence {
					out = append(out, "[diagrama]")
					continue
				}
				out = append(out, line)
				continue
			}
			out = append(out, watchInline(line))
			continue
		}
		// Dentro de uma cerca.
		if isFence && strings.TrimLeft(trimmed, "`") == "" {
			inFence = false
			if dropFence {
				dropFence = false
				continue
			}
		}
		if !dropFence {
			out = append(out, line)
		}
	}
	return strings.Join(out, "\n"), song
}

func watchInline(line string) string {
	line = watchDrawRe.ReplaceAllString(line, "[desenho]")
	line = watchImageRe.ReplaceAllString(line, "[imagem]")
	return watchWikiRe.ReplaceAllStringFunc(line, func(m string) string {
		sub := watchWikiRe.FindStringSubmatch(m)
		if strings.Contains(m, "|") {
			return sub[2]
		}
		return sub[1]
	})
}

// --- grafo ---

type watchNote struct {
	id, title, t9, body string
	song                bool
	updatedAt           int64 // ms
	out, in             []uint32
}

type watchGraph struct {
	notes []watchNote
	hubs  []uint32
}

// buildWatchGraph ordena os zettels vivos por updated_at desc (desempate por
// id), resolve links e backlinks entre eles e escolhe os hubs.
func buildWatchGraph(zettels []models.Zettel, links []models.Link) watchGraph {
	live := make([]models.Zettel, 0, len(zettels))
	for _, z := range zettels {
		if z.DeletedAt == nil {
			live = append(live, z)
		}
	}
	sort.SliceStable(live, func(i, j int) bool {
		if live[i].UpdatedAt != live[j].UpdatedAt {
			return live[i].UpdatedAt > live[j].UpdatedAt
		}
		return live[i].ID < live[j].ID
	})

	notes := make([]watchNote, len(live))
	idx := make(map[string]uint32, len(live))
	for i, z := range live {
		body, song := watchBody(z.Body)
		notes[i] = watchNote{id: z.ID, title: z.Title, t9: watchT9(z.Title), body: body, song: song, updatedAt: z.UpdatedAt}
		idx[z.ID] = uint32(i)
	}

	seen := map[[2]uint32]bool{}
	sources := make([]int, len(live)) // links de fonte: navegam, mas não fazem hub
	for _, l := range links {
		s, okS := idx[l.SourceID]
		t, okT := idx[l.TargetID]
		if !okS || !okT || s == t {
			continue
		}
		k := [2]uint32{s, t}
		if seen[k] {
			continue
		}
		seen[k] = true
		if l.Type == zettel.LinkSource {
			sources[s]++
			sources[t]++
		}
		notes[s].out = append(notes[s].out, t)
		notes[t].in = append(notes[t].in, s)
	}
	for i := range notes {
		sortU32(notes[i].out)
		sortU32(notes[i].in)
	}

	// Índice menor = updated_at mais recente, então desempatar por índice é
	// desempatar por updated_at desc.
	score := func(i uint32) int { return len(notes[i].out) + len(notes[i].in) - sources[i] }
	var cand []uint32
	for i := range notes {
		if score(uint32(i)) > 0 {
			cand = append(cand, uint32(i))
		}
	}
	sort.SliceStable(cand, func(a, b int) bool {
		if score(cand[a]) != score(cand[b]) {
			return score(cand[a]) > score(cand[b])
		}
		return cand[a] < cand[b]
	})
	if len(cand) > zkwMaxHubs {
		cand = cand[:zkwMaxHubs]
	}
	return watchGraph{notes: notes, hubs: cand}
}

func sortU32(s []uint32) { sort.Slice(s, func(i, j int) bool { return s[i] < s[j] }) }

// --- codificador ZKW v1 ---

// clipUTF8 corta s em no máximo n bytes sem partir um caractere.
func clipUTF8(s string, n int) string {
	if len(s) <= n {
		return s
	}
	for n > 0 && !utf8.RuneStart(s[n]) {
		n--
	}
	return s[:n]
}

// encodeZKW monta o pacote: cabeçalho | índice | strings | corpos | links | hubs.
// Offsets absolutos a partir do início do arquivo, little-endian.
func encodeZKW(g watchGraph, exportedAt time.Time) []byte {
	le := binary.LittleEndian
	n := len(g.notes)
	indexOff := zkwHeaderSize
	indexLen := n * zkwEntrySize

	type ref struct{ off, len uint32 }
	type entryRefs struct {
		id, title, t9, body ref
		links               uint32
		out, in             uint16
	}
	refs := make([]entryRefs, n)

	var strs, bodies, linkSec bytes.Buffer
	stringsOff := uint32(indexOff + indexLen)
	put := func(buf *bytes.Buffer, base uint32, s string) ref {
		r := ref{off: base + uint32(buf.Len()), len: uint32(len(s))}
		buf.WriteString(s)
		buf.WriteByte(0)
		return r
	}
	for i, nt := range g.notes {
		refs[i].id = put(&strs, stringsOff, clipUTF8(nt.id, 0xFFFF))
		refs[i].title = put(&strs, stringsOff, clipUTF8(nt.title, 0xFFFF))
		refs[i].t9 = put(&strs, stringsOff, clipUTF8(nt.t9, 0xFFFF))
	}
	bodiesOff := stringsOff + uint32(strs.Len())
	for i, nt := range g.notes {
		refs[i].body = put(&bodies, bodiesOff, nt.body)
	}
	linksOff := bodiesOff + uint32(bodies.Len())
	var u32 [4]byte
	for i, nt := range g.notes {
		out, in := nt.out, nt.in
		if len(out) > 0xFFFF {
			out = out[:0xFFFF]
		}
		if len(in) > 0xFFFF {
			in = in[:0xFFFF]
		}
		refs[i].links = linksOff + uint32(linkSec.Len())
		refs[i].out, refs[i].in = uint16(len(out)), uint16(len(in))
		for _, v := range append(append([]uint32{}, out...), in...) {
			le.PutUint32(u32[:], v)
			linkSec.Write(u32[:])
		}
	}
	hubsOff := linksOff + uint32(linkSec.Len())
	hubsLen := uint32(len(g.hubs) * 4)

	total := int(hubsOff + hubsLen)
	buf := make([]byte, total)

	h := buf[:zkwHeaderSize]
	copy(h[0:4], zkwMagic)
	le.PutUint16(h[4:], zkwVersion)
	le.PutUint16(h[6:], zkwHeaderSize)
	le.PutUint64(h[8:], uint64(exportedAt.UnixMilli()))
	le.PutUint32(h[16:], uint32(n))
	le.PutUint32(h[20:], uint32(len(g.hubs)))
	le.PutUint32(h[24:], stringsOff)
	le.PutUint32(h[28:], uint32(strs.Len()))
	le.PutUint32(h[32:], bodiesOff)
	le.PutUint32(h[36:], uint32(bodies.Len()))
	le.PutUint32(h[40:], linksOff)
	le.PutUint32(h[44:], uint32(linkSec.Len()))
	le.PutUint32(h[48:], hubsOff)
	le.PutUint32(h[52:], hubsLen)
	le.PutUint32(h[56:], uint32(indexOff))

	for i, nt := range g.notes {
		e := buf[indexOff+i*zkwEntrySize : indexOff+(i+1)*zkwEntrySize]
		r := refs[i]
		le.PutUint32(e[0:], r.id.off)
		le.PutUint16(e[4:], uint16(r.id.len))
		le.PutUint16(e[6:], uint16(r.title.len))
		le.PutUint32(e[8:], r.title.off)
		le.PutUint32(e[12:], r.t9.off)
		le.PutUint16(e[16:], uint16(r.t9.len))
		var flags uint16
		if nt.song {
			flags |= zkwFlagSong
		}
		le.PutUint16(e[18:], flags)
		le.PutUint32(e[20:], r.body.off)
		le.PutUint32(e[24:], r.body.len)
		le.PutUint32(e[28:], r.links)
		le.PutUint16(e[32:], r.out)
		le.PutUint16(e[34:], r.in)
		le.PutUint32(e[36:], uint32(nt.updatedAt/1000))
	}
	copy(buf[stringsOff:], strs.Bytes())
	copy(buf[bodiesOff:], bodies.Bytes())
	copy(buf[linksOff:], linkSec.Bytes())
	for i, v := range g.hubs {
		le.PutUint32(buf[int(hubsOff)+i*4:], v)
	}
	le.PutUint32(buf[60:], crc32.ChecksumIEEE(buf[zkwHeaderSize:]))
	return buf
}

// --- rota ---

var hex64 = regexp.MustCompile(`^[0-9a-f]{64}$`)

// GET /api/watch/export
// Pública, autenticada pela chave de backup em Authorization: Bearer (nunca
// pela query). ETag barato (contagem + maior updated_at) evita montar e baixar
// o pacote quando nada mudou.
func (h *Handler) WatchExport(w http.ResponseWriter, r *http.Request) {
	rawKey, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok || !hex64.MatchString(rawKey) {
		jsonError(w, http.StatusUnauthorized, "missing or invalid key")
		return
	}
	sum := sha256.Sum256([]byte(rawKey))
	user, err := h.userLookup.FindUserByBackupKeyHash(hex.EncodeToString(sum[:]))
	if err != nil || user == nil {
		jsonError(w, http.StatusUnauthorized, "invalid key")
		return
	}

	count, maxUpdated, err := h.repo.ExportStamp(user.ID)
	if err != nil {
		jsonError(w, http.StatusInternalServerError, err.Error())
		return
	}
	etag := fmt.Sprintf(`"zkw%d-%d-%d"`, zkwVersion, count, maxUpdated)
	w.Header().Set("ETag", etag)
	w.Header().Set("Cache-Control", "no-cache")
	if r.Header.Get("If-None-Match") == etag {
		w.WriteHeader(http.StatusNotModified)
		return
	}

	zettels, err := h.repo.List(user.ID, 0, "")
	if err != nil {
		jsonError(w, http.StatusInternalServerError, err.Error())
		return
	}
	links, err := h.repo.GetAllLinks(user.ID)
	if err != nil {
		jsonError(w, http.StatusInternalServerError, err.Error())
		return
	}
	data := encodeZKW(buildWatchGraph(zettels, links), time.Now())

	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Length", fmt.Sprint(len(data)))
	w.Write(data)
}
