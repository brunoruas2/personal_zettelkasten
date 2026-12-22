package portability

import (
	"fmt"
	"time"

	"github.com/brunofullstack/zettelkasten/api/internal/islands"
)

// WithIslands liga as ilhas do Mapa ao export/import. Opcional, como WithTypes.
func (h *Handler) WithIslands(repo *islands.Repository) *Handler {
	h.islands = repo
	return h
}

func (h *Handler) islandsForExport(userID string) []islands.Island {
	if h.islands == nil {
		return nil
	}
	all, err := h.islands.Since(userID, 0)
	if err != nil {
		return nil
	}
	return all
}

// importIslands grava as ilhas com LWW. Uma inválida vai para `errors` sem
// barrar as demais; as que faltarem são geradas no aparelho.
func (h *Handler) importIslands(userID string, in []islands.Island) []string {
	if h.islands == nil {
		return nil
	}
	var errs []string
	now := time.Now().UnixMilli()
	for _, i := range in {
		if _, err := h.islands.Upsert(userID, []islands.Island{i}, now); err != nil {
			errs = append(errs, fmt.Sprintf("map island %q: %v", i.ID, err))
		}
	}
	return errs
}
