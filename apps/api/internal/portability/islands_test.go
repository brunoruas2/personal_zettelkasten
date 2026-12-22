package portability_test

import (
	"bytes"
	"strings"
	"testing"

	"github.com/brunofullstack/zettelkasten/api/internal/islands"
)

func (e *env) seedIsland(t *testing.T) {
	t.Helper()
	isle := islands.Island{
		ID:        "i:t1",
		Data:      islands.Data{V: 1, X: 5, C: map[string][3]float64{"z1": {1, 2, 3}}},
		UpdatedAt: 700,
	}
	if _, err := e.iRepo.Upsert(e.userA, []islands.Island{isle}, 100); err != nil {
		t.Fatal(err)
	}
}

func TestIlhasVaoEVoltamNoJSONENoZip(t *testing.T) {
	for _, format := range []string{"json", "zip"} {
		e := newEnv(t, 1<<20)
		e.seedIsland(t)
		rec := e.do("GET", "/api/export/"+format, e.tokenA, nil)
		if rec.Code != 200 {
			t.Fatalf("%s: export %d", format, rec.Code)
		}
		if rec := e.do("POST", "/api/import/"+format, e.tokenB, bytes.NewReader(rec.Body.Bytes())); rec.Code != 200 {
			t.Fatalf("%s: import %d %s", format, rec.Code, rec.Body.String())
		}
		got, _ := e.iRepo.Since(e.userB, 0)
		if len(got) != 1 || got[0].UpdatedAt != 700 || got[0].Data.C["z1"] != [3]float64{1, 2, 3} {
			t.Fatalf("%s: %+v", format, got)
		}
	}
}

func TestExportSemIlhasOmiteOCampo(t *testing.T) {
	e := newEnv(t, 1<<20)
	if rec := e.do("GET", "/api/export/json", e.tokenA, nil); strings.Contains(rec.Body.String(), "map_islands") {
		t.Fatal("campo vazio não deve sair no backup")
	}
}

func TestSnapshotLevaSoAsIlhasDoDono(t *testing.T) {
	e := newEnv(t, 1<<20)
	e.seedIsland(t)
	other := islands.Island{ID: "i:t2", Data: islands.Data{V: 1}, UpdatedAt: 1}
	if _, err := e.iRepo.Upsert(e.userB, []islands.Island{other}, 100); err != nil {
		t.Fatal(err)
	}
	snap := openRaw(t, e.download(t))
	var id string
	if err := snap.QueryRow(`SELECT GROUP_CONCAT(id) FROM map_islands`).Scan(&id); err != nil || id != "i:t1" {
		t.Fatalf("ilhas = %q, %v", id, err)
	}
}
