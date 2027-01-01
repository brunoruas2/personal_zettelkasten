package portability

import (
	"fmt"
	"reflect"
	"testing"

	"github.com/brunofullstack/zettelkasten/api/internal/models"
)

func TestWatchT9(t *testing.T) {
	cases := map[string]string{
		"Hábitos Atômicos": "4224867 28664267",
		"ESP32 - notas":    "37732 66827",
		"":                 "",
		"--!":              "",
		"  Ação  ":         "2226",
		"Çedilha ñ":        "2334542 6",
		"wxyz pqrs":        "9999 7777",
	}
	for in, want := range cases {
		if got := watchT9(in); got != want {
			t.Errorf("watchT9(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestWatchBody(t *testing.T) {
	cases := []struct {
		name, in, want string
		song           bool
	}{
		{"wiki com rótulo", "veja [[Hábitos|hábitos]]", "veja hábitos", false},
		{"wiki pai", "[[^Projetos DIY]] texto", "Projetos DIY texto", false},
		{"wiki fonte", "de [[@SICP 1.1|SICP 1.1.3]] e [[@SICP]]", "de SICP 1.1.3 e SICP", false},
		{"wiki simples", "ver [[ESP32]].", "ver ESP32.", false},
		{"imagem", "a ![x](zk:img/abc) b", "a [imagem] b", false},
		{"imagem externa", "![x](https://e.com/a.png)", "[imagem]", false},
		{"desenho", "![c](zk:draw/d1)", "[desenho]", false},
		{"markdown básico", "# Título\n**negrito** e - item", "# Título\n**negrito** e - item", false},
		{"diagrama", "antes\n```mermaid\ngraph TD\nA-->B\n```\ndepois", "antes\n[diagrama]\ndepois", false},
		{"plantuml e abc", "```plantuml\n@startuml\n```\n```abc\nX:1\n```", "[diagrama]\n[diagrama]", false},
		{"cifra intacta", "```chords\n[Am] letra [[nao mexe]]\n```", "```chords\n[Am] letra [[nao mexe]]\n```", true},
		{"código intacto", "```go\nx := \"[[a]]\" // ![i](zk:img/1)\n```", "```go\nx := \"[[a]]\" // ![i](zk:img/1)\n```", false},
		{"cerca sem fechar", "```mermaid\ngraph TD", "[diagrama]", false},
		{"cifra sem fechar", "```chords\nG D", "```chords\nG D", true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got, song := watchBody(c.in)
			if got != c.want || song != c.song {
				t.Errorf("watchBody(%q) = %q, %v; want %q, %v", c.in, got, song, c.want, c.song)
			}
		})
	}
}

func zt(id string, updated int64) models.Zettel {
	return models.Zettel{ID: id, Title: "t " + id, UpdatedAt: updated}
}

func TestBuildWatchGraphLinks(t *testing.T) {
	deleted := int64(9)
	dz := zt("del", 50)
	dz.DeletedAt = &deleted
	zs := []models.Zettel{zt("a", 10), zt("b", 30), zt("c", 20), dz}
	links := []models.Link{
		{SourceID: "a", TargetID: "b"},
		{SourceID: "a", TargetID: "b", Type: "parent-ref"}, // duplicata
		{SourceID: "a", TargetID: "a"},                     // autolink
		{SourceID: "a", TargetID: "del"},                   // destino apagado
		{SourceID: "c", TargetID: "b"},
		{SourceID: "a", TargetID: "fantasma"},
	}
	g := buildWatchGraph(zs, links)

	var ids []string
	for _, n := range g.notes {
		ids = append(ids, n.id)
	}
	if !reflect.DeepEqual(ids, []string{"b", "c", "a"}) {
		t.Fatalf("ordem %v", ids)
	}
	// b=0, c=1, a=2
	if !reflect.DeepEqual(g.notes[2].out, []uint32{0}) {
		t.Errorf("saída de a = %v", g.notes[2].out)
	}
	if !reflect.DeepEqual(g.notes[0].in, []uint32{1, 2}) {
		t.Errorf("backlinks de b = %v", g.notes[0].in)
	}
	if !reflect.DeepEqual(g.hubs, []uint32{0, 1, 2}) {
		t.Errorf("hubs = %v", g.hubs)
	}
}

func TestBuildWatchGraphHubs(t *testing.T) {
	// "centro" recebe link de todos; os demais empatam com 1 e desempatam por
	// updated_at desc.
	zs := []models.Zettel{zt("centro", 1)}
	var links []models.Link
	for i := 0; i < 40; i++ {
		id := fmt.Sprintf("n%02d", i)
		zs = append(zs, zt(id, int64(100+i)))
		links = append(links, models.Link{SourceID: id, TargetID: "centro"})
	}
	zs = append(zs, zt("solto", 999))
	g := buildWatchGraph(zs, links)
	if len(g.hubs) != zkwMaxHubs {
		t.Fatalf("hubs = %d", len(g.hubs))
	}
	if g.notes[g.hubs[0]].id != "centro" {
		t.Errorf("primeiro hub = %s", g.notes[g.hubs[0]].id)
	}
	if g.notes[g.hubs[1]].id != "n39" || g.notes[g.hubs[29]].id != "n11" {
		t.Errorf("desempate: %s .. %s", g.notes[g.hubs[1]].id, g.notes[g.hubs[29]].id)
	}
	for _, h := range g.hubs {
		if g.notes[h].id == "solto" {
			t.Error("zettel sem links virou hub")
		}
	}
}

func TestBuildWatchGraphNoLinks(t *testing.T) {
	g := buildWatchGraph([]models.Zettel{zt("a", 1), zt("b", 2)}, nil)
	if len(g.hubs) != 0 {
		t.Errorf("hubs = %v", g.hubs)
	}
}

func TestBuildWatchGraphSongFlag(t *testing.T) {
	song := zt("s", 1)
	song.Body = "```chords\nAm\n```"
	tagged := zt("t", 2)
	tagged.Tags = []string{"cifras"}
	tagged.Body = "sem bloco"
	g := buildWatchGraph([]models.Zettel{song, tagged}, nil)
	for _, n := range g.notes {
		if n.song != (n.id == "s") {
			t.Errorf("%s song=%v", n.id, n.song)
		}
	}
}
