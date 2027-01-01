package mcp

import (
	"context"
	"fmt"
	"strings"

	"github.com/brunofullstack/zettelkasten/api/internal/types"
	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
)

// Tipos de zettel pelo MCP: só leitura dos tipos e atribuição a zettels. O
// agente nunca cria, edita nem apaga a definição de um tipo (seria possível
// tirar uma seção protegida); isso é do usuário, pelo app.

type levelOut struct {
	Key      string `json:"key"`
	Label    string `json:"label"`
	Emoji    string `json:"emoji,omitempty"`
	UserOnly bool   `json:"user_only"`
}

type typeOut struct {
	ID                string     `json:"id"`
	Name              string     `json:"name"`
	Slug              string     `json:"slug"`
	Icon              string     `json:"icon"`
	ProtectedSections []string   `json:"protected_sections"`
	Levels            []levelOut `json:"levels"`
}

type typesOut struct {
	Types []typeOut `json:"types"`
}

func toTypeOut(t types.Type) typeOut {
	o := typeOut{
		ID: t.ID, Name: t.Name, Slug: t.Slug, Icon: t.Icon,
		ProtectedSections: t.ProtectedSections, Levels: make([]levelOut, len(t.Levels)),
	}
	if o.ProtectedSections == nil {
		o.ProtectedSections = []string{}
	}
	for i, l := range t.Levels {
		o.Levels[i] = levelOut{Key: l.Key, Label: l.Label, Emoji: l.Emoji, UserOnly: l.UserOnly}
	}
	return o
}

func (t *tools) listTypes(_ context.Context, _ *sdk.CallToolRequest, _ struct{}) (*sdk.CallToolResult, typesOut, error) {
	repo := t.svc.Types()
	if repo == nil {
		return textResult("Tipos de zettel não estão disponíveis."), typesOut{Types: []typeOut{}}, nil
	}
	list, err := repo.List(t.userID)
	if err != nil {
		return nil, typesOut{}, domainErr(err, "")
	}
	out := typesOut{Types: make([]typeOut, len(list))}
	var b strings.Builder
	for i, tp := range list {
		out.Types[i] = toTypeOut(tp)
		fmt.Fprintf(&b, "- %s %s (slug %s)", tp.Icon, tp.Name, tp.Slug)
		if len(tp.ProtectedSections) > 0 {
			fmt.Fprintf(&b, "; seções só do usuário: %s", strings.Join(tp.ProtectedSections, ", "))
		}
		if len(tp.Levels) > 0 {
			parts := make([]string, len(tp.Levels))
			for j, l := range tp.Levels {
				parts[j] = strings.TrimSpace(l.Emoji+" "+l.Key) + reservedNote(l)
			}
			fmt.Fprintf(&b, "; níveis: %s", strings.Join(parts, " → "))
		}
		b.WriteString("\n")
	}
	if len(list) == 0 {
		return textResult("Nenhum tipo cadastrado. Só o usuário cria tipos, no app (Configurações → Tipos)."), out, nil
	}
	return textResult("%d tipo(s):\n%s", len(list), b.String()), out, nil
}

func reservedNote(l types.Level) string {
	if l.UserOnly {
		return " (só o usuário)"
	}
	return ""
}

type setTypeIn struct {
	ID    string `json:"id" jsonschema:"id do zettel"`
	Type  string `json:"type,omitempty" jsonschema:"slug ou id do tipo (ver list_types); vazio remove o tipo"`
	Level string `json:"level,omitempty" jsonschema:"chave do nível; vazio = limpa na troca de tipo, mantém no mesmo tipo"`
}

type setTypeOut struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	Type  string `json:"type,omitempty"`
	Level string `json:"level,omitempty"`
}

func (t *tools) setType(ctx context.Context, _ *sdk.CallToolRequest, in setTypeIn) (*sdk.CallToolResult, setTypeOut, error) {
	info, err := t.svc.SetType(agentCtx(ctx), t.userID, in.ID, in.Type, in.Level)
	if err != nil {
		return nil, setTypeOut{}, domainErr(err, in.ID)
	}
	z, err := t.svc.Get(t.userID, in.ID)
	if err != nil {
		return nil, setTypeOut{}, domainErr(err, in.ID)
	}
	out := setTypeOut{ID: z.ID, Title: z.Title}
	if info.Type == nil {
		return textResult("«%s» ficou sem tipo.", z.Title), out, nil
	}
	out.Type, out.Level = info.Type.Slug, info.Level
	return textResult("«%s» agora é %s.", z.Title, typeLabel(out.Type, out.Level)), out, nil
}
