package zettel

import "context"

// ApplyItems aplica as ações de um visitante sobre o corpo atual. A gravação é
// condicional ao updated_at lido (e repete), para não atropelar um PUT ou outro
// visitante no meio do caminho.
func (s *Service) ApplyItems(ctx context.Context, userID, id string, ops []ItemOp) (title, body string, updatedAt int64, rejected int, err error) {
	s.itemsMu.Lock()
	defer s.itemsMu.Unlock()
	for attempt := 0; attempt < 10; attempt++ {
		z, err := s.Get(userID, id)
		if err != nil {
			return "", "", 0, 0, err
		}
		next, rej := ApplyItemOps(z.Body, ops)
		if next == z.Body {
			return z.Title, z.Body, z.UpdatedAt, rej, nil
		}
		at := s.nextUpdatedAt(z.UpdatedAt)
		ok, err := s.repo.UpdateBodyIf(userID, id, next, at, z.UpdatedAt)
		if err != nil {
			return "", "", 0, 0, err
		}
		if ok {
			s.syncRefs(userID, id, next)
			s.notify(ctx, userID, "upsert", id)
			return z.Title, next, at, rej, nil
		}
	}
	return "", "", 0, 0, conflict("zettel mudando o tempo todo; tente de novo")
}
