package zettel

import (
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Espelho de packages/core/src/services/PublicItems.ts; os dois rodam os mesmos
// casos (publicItems.cases.json). Mudou um, mude o outro.

const (
	PublicItemMaxChars = 200
	PublicBodyMaxBytes = 64 * 1024
)

// ItemOp é uma ação do visitante de um zettel público: "set" grava o estado de
// um item (texto + ocorrência) e "add" acrescenta um.
type ItemOp struct {
	Op      string `json:"op"`
	Text    string `json:"text"`
	Nth     int    `json:"nth"`
	Checked bool   `json:"checked"`
}

type taskItem struct {
	line    int
	indent  string
	marker  string
	checked bool
	text    string
	nth     int
}

var (
	itemRE      = regexp.MustCompile(`^([ \t]*)([-*+]|\d+\.) \[([ xX])\] (.*)$`)
	itemFenceRE = regexp.MustCompile("^[ \t]*(```|~~~)")
	escapeRE    = regexp.MustCompile("\\\\([!-/:-@\\[-`{-~])")
	boxRE       = regexp.MustCompile(`\[[ xX]\]`)
	newlineRE   = regexp.MustCompile(`[\r\n]+`)
)

func itemLabel(text string) string { return escapeRE.ReplaceAllString(text, "$1") }

func parseTaskItems(body string) []taskItem {
	fence := ""
	seen := map[string]int{}
	var items []taskItem
	for i, raw := range strings.Split(body, "\n") {
		mark := ""
		if m := itemFenceRE.FindStringSubmatch(raw); m != nil {
			mark = m[1]
		}
		if fence != "" {
			if mark == fence {
				fence = ""
			}
			continue
		}
		if mark != "" {
			fence = mark
			continue
		}
		m := itemRE.FindStringSubmatch(strings.TrimSuffix(raw, "\r"))
		if m == nil {
			continue
		}
		text := strings.TrimSpace(m[4])
		if text == "" {
			continue
		}
		items = append(items, taskItem{line: i, indent: m[1], marker: m[2], checked: m[3] != " ", text: text, nth: seen[text]})
		seen[text]++
	}
	return items
}

func setBox(lines []string, line int, checked bool) {
	box := "[ ]"
	if checked {
		box = "[x]"
	}
	loc := boxRE.FindStringIndex(lines[line])
	lines[line] = lines[line][:loc[0]] + box + lines[line][loc[1]:]
}

func addItem(body, text string) string {
	items := parseTaskItems(body)
	lines := strings.Split(body, "\n")
	key := strings.ToLower(itemLabel(text))
	checkedAt := -1
	for _, it := range items {
		if strings.ToLower(itemLabel(it.text)) != key {
			continue
		}
		if !it.checked {
			return body
		}
		if checkedAt < 0 {
			checkedAt = it.line
		}
	}
	if checkedAt >= 0 {
		setBox(lines, checkedAt, false)
		return strings.Join(lines, "\n")
	}
	if len(items) == 0 {
		base := strings.TrimRightFunc(body, unicode.IsSpace)
		if base == "" {
			return "- [ ] " + text
		}
		return base + "\n\n- [ ] " + text
	}
	// Recuo do item menos aninhado: o novo não vira filho do último.
	top := items[0]
	for _, it := range items {
		if len(it.indent) < len(top.indent) {
			top = it
		}
	}
	marker := "-"
	if top.marker == "*" || top.marker == "+" {
		marker = top.marker
	}
	last := items[len(items)-1]
	at := last.line + 1
	for at < len(lines) && strings.TrimSpace(lines[at]) != "" &&
		len(lines[at])-len(strings.TrimLeft(lines[at], " \t")) > len(last.indent) {
		at++
	}
	out := append([]string{}, lines[:at]...)
	out = append(out, top.indent+marker+" [ ] "+text)
	return strings.Join(append(out, lines[at:]...), "\n")
}

// ApplyItemOps aplica as ações em ordem. rejected conta os "add" vazios, longos
// demais ou que estourariam o corpo; ação sobre item inexistente é ignorada.
func ApplyItemOps(body string, ops []ItemOp) (string, int) {
	out, rejected := body, 0
	for _, op := range ops {
		switch op.Op {
		case "set":
			for _, it := range parseTaskItems(out) {
				if it.text == op.Text && it.nth == op.Nth {
					if it.checked != op.Checked {
						lines := strings.Split(out, "\n")
						setBox(lines, it.line, op.Checked)
						out = strings.Join(lines, "\n")
					}
					break
				}
			}
		case "add":
			text := strings.TrimSpace(newlineRE.ReplaceAllString(op.Text, " "))
			if text == "" || utf8.RuneCountInString(text) > PublicItemMaxChars {
				rejected++
				continue
			}
			next := addItem(out, text)
			if next != out && len(next) > PublicBodyMaxBytes {
				rejected++
				continue
			}
			out = next
		default:
			rejected++
		}
	}
	return out, rejected
}
