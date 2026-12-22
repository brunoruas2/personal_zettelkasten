package islands

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/brunofullstack/zettelkasten/api/internal/auth"
)

const (
	maxBodyBytes int64 = 4 << 20
	maxBatch           = 500
)

// Notify recebe os ids das ilhas gravadas de fato. Nil = não publica.
type Notify func(ctx context.Context, userID string, ids []string)

// Handler expõe as rotas das ilhas. Só JWT: o mapa é da interface, o agente não
// mexe nele.
type Handler struct {
	repo   *Repository
	notify Notify
	now    func() time.Time
}

func NewHandler(repo *Repository) *Handler {
	return &Handler{repo: repo, now: time.Now}
}

// WithNotify liga a publicação no barramento de eventos.
func (h *Handler) WithNotify(n Notify) *Handler {
	h.notify = n
	return h
}

// GET /api/map-islands?since=<ms>
func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	var since int64
	if s := r.URL.Query().Get("since"); s != "" {
		v, err := strconv.ParseInt(s, 10, 64)
		if err != nil || v < 0 {
			jsonError(w, http.StatusBadRequest, "invalid since")
			return
		}
		since = v
	}
	// Lido antes da consulta: escrita concorrente volta no próximo pull.
	serverTime := h.now().UnixMilli()
	out, err := h.repo.Since(auth.GetUserID(r), since)
	if err != nil {
		jsonError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"islands": out, "server_time": serverTime})
}

// PUT /api/map-islands — { islands: [...] }
func (h *Handler) Put(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Islands []Island `json:"islands"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxBodyBytes)
	if err := json.NewDecoder(r.Body).Decode(&b); err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			jsonError(w, http.StatusRequestEntityTooLarge, "body too large")
			return
		}
		jsonError(w, http.StatusBadRequest, "invalid json")
		return
	}
	if len(b.Islands) > maxBatch {
		jsonError(w, http.StatusRequestEntityTooLarge, "too many islands")
		return
	}
	userID := auth.GetUserID(r)
	ignored, err := h.repo.Upsert(userID, b.Islands, h.now().UnixMilli())
	if errors.Is(err, ErrInvalid) {
		jsonError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err != nil {
		jsonError(w, http.StatusInternalServerError, err.Error())
		return
	}
	lost := map[string]bool{}
	for _, i := range ignored {
		lost[i.ID] = true
	}
	ids := []string{}
	for _, i := range b.Islands {
		if !lost[i.ID] {
			ids = append(ids, i.ID)
		}
	}
	if h.notify != nil && len(ids) > 0 {
		h.notify(r.Context(), userID, ids)
	}
	writeJSON(w, http.StatusOK, map[string]any{"ignored": ignored})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v) //nolint:errcheck
}

func jsonError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}
