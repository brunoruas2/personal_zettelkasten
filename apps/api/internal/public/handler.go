package public

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"sync"
	"time"

	"github.com/brunofullstack/zettelkasten/api/internal/auth"
	"github.com/brunofullstack/zettelkasten/api/internal/zettel"
	"github.com/go-chi/chi/v5"
)

const (
	maxOps        = 50
	maxRequest    = 64 << 10
	ratePerMinute = 120
)

type Handler struct {
	repo *Repository
	svc  *zettel.Service

	mu     sync.Mutex
	window int64
	hits   map[string]int
}

func NewHandler(repo *Repository, svc *zettel.Service) *Handler {
	return &Handler{repo: repo, svc: svc, hits: map[string]int{}}
}

// view é tudo que o visitante enxerga: sem ids, tags ou dono.
type view struct {
	Title     string `json:"title"`
	Body      string `json:"body"`
	UpdatedAt int64  `json:"updated_at"`
	Rejected  int    `json:"rejected,omitempty"`
}

func reply(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, status int, msg string) {
	reply(w, status, map[string]string{"error": msg})
}

func (h *Handler) failErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, zettel.ErrNotFound):
		fail(w, http.StatusNotFound, "not found")
	case errors.Is(err, zettel.ErrConflict):
		fail(w, http.StatusConflict, "busy")
	default:
		fail(w, http.StatusInternalServerError, "internal error")
	}
}

// --- gestão (JWT) ---

// Status responde o token do zettel, ou "" se não está publicado.
func (h *Handler) Status(w http.ResponseWriter, r *http.Request) {
	token, err := h.repo.TokenFor(auth.GetUserID(r), chi.URLParam(r, "id"))
	if err != nil {
		h.failErr(w, err)
		return
	}
	reply(w, http.StatusOK, map[string]string{"token": token})
}

// Publish cria o link (idempotente) de um zettel do próprio usuário.
func (h *Handler) Publish(w http.ResponseWriter, r *http.Request) {
	userID, id := auth.GetUserID(r), chi.URLParam(r, "id")
	if _, err := h.svc.Get(userID, id); err != nil {
		h.failErr(w, err)
		return
	}
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		h.failErr(w, err)
		return
	}
	if err := h.repo.Insert(base64.RawURLEncoding.EncodeToString(raw), userID, id); err != nil {
		h.failErr(w, err)
		return
	}
	h.Status(w, r)
}

func (h *Handler) Revoke(w http.ResponseWriter, r *http.Request) {
	if err := h.repo.Delete(auth.GetUserID(r), chi.URLParam(r, "id")); err != nil {
		h.failErr(w, err)
		return
	}
	reply(w, http.StatusOK, map[string]string{"token": ""})
}

// --- público ---

// allow limita requisições por token. Só tokens válidos entram no mapa, que é
// zerado a cada minuto.
func (h *Handler) allow(token string) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	if now := time.Now().Unix() / 60; now != h.window {
		h.window, h.hits = now, map[string]int{}
	}
	h.hits[token]++
	return h.hits[token] <= ratePerMinute
}

// resolve responde o mesmo 404 para token desconhecido, revogado ou de zettel apagado.
func (h *Handler) resolve(w http.ResponseWriter, r *http.Request) (userID, zettelID string, ok bool) {
	token := chi.URLParam(r, "token")
	userID, zettelID, ok, err := h.repo.Resolve(token)
	if err != nil {
		h.failErr(w, err)
		return "", "", false
	}
	if !ok {
		fail(w, http.StatusNotFound, "not found")
		return "", "", false
	}
	if !h.allow(token) {
		w.Header().Set("Retry-After", "60")
		fail(w, http.StatusTooManyRequests, "too many requests")
		return "", "", false
	}
	return userID, zettelID, true
}

func (h *Handler) View(w http.ResponseWriter, r *http.Request) {
	userID, id, ok := h.resolve(w, r)
	if !ok {
		return
	}
	z, err := h.svc.Get(userID, id)
	if err != nil {
		h.failErr(w, err)
		return
	}
	reply(w, http.StatusOK, view{Title: z.Title, Body: z.Body, UpdatedAt: z.UpdatedAt})
}

func (h *Handler) Ops(w http.ResponseWriter, r *http.Request) {
	userID, id, ok := h.resolve(w, r)
	if !ok {
		return
	}
	var req struct {
		Ops []zettel.ItemOp `json:"ops"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxRequest)).Decode(&req); err != nil ||
		len(req.Ops) == 0 || len(req.Ops) > maxOps {
		fail(w, http.StatusBadRequest, "invalid ops")
		return
	}
	title, body, at, rejected, err := h.svc.ApplyItems(r.Context(), userID, id, req.Ops)
	if err != nil {
		h.failErr(w, err)
		return
	}
	reply(w, http.StatusOK, view{Title: title, Body: body, UpdatedAt: at, Rejected: rejected})
}
