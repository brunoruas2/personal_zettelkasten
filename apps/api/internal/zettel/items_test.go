package zettel

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
)

func TestApplyItemOpsSharedCases(t *testing.T) {
	raw, err := os.ReadFile("../../../../packages/core/src/services/publicItems.cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Name, Body, Want string
		Ops              []ItemOp
		Rejected         int
	}
	if err := json.Unmarshal(raw, &cases); err != nil {
		t.Fatal(err)
	}
	for _, c := range cases {
		got, rejected := ApplyItemOps(c.Body, c.Ops)
		if got != c.Want || rejected != c.Rejected {
			t.Errorf("%s: got %q (%d), want %q (%d)", c.Name, got, rejected, c.Want, c.Rejected)
		}
	}
}

func TestApplyItemOpsLimits(t *testing.T) {
	if _, r := ApplyItemOps("", []ItemOp{{Op: "add", Text: strings.Repeat("a", 201)}}); r != 1 {
		t.Errorf("item longo: rejected=%d", r)
	}
	full := strings.Repeat("x", PublicBodyMaxBytes)
	if got, r := ApplyItemOps(full, []ItemOp{{Op: "add", Text: "Leite"}}); got != full || r != 1 {
		t.Errorf("corpo cheio: rejected=%d", r)
	}
}
