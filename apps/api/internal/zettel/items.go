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
	// Seção que recebe os itens novos do visitante.
	publicInboxTitle = "Organizar depois"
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
	boundaryRE  = regexp.MustCompile(`^#{1,6}[ \t]`)
	inboxRE     = regexp.MustCompile(`(?i)^#{1,6}[ \t]+` + publicInboxTitle + `[ \t]*$`)
)

func itemLabel(text string) string { return escapeRE.ReplaceAllString(text, "$1") }

// fencedLines diz, por linha, se ela está dentro de (ou é) uma cerca de código.
func fencedLines(lines []string) []bool {
	fence := ""
	out := make([]bool, len(lines))
	for i, line := range lines {
		mark := ""
		if m := itemFenceRE.FindStringSubmatch(line); m != nil {
			mark = m[1]
		}
		if fence != "" {
			if mark == fence {
				fence = ""
			}
			out[i] = true
			continue
		}
		fence = mark
		out[i] = mark != ""
	}
	return out
}

func parseTaskItems(body string) []taskItem {
	seen := map[string]int{}
	var items []taskItem
	lines := strings.Split(body, "\n")
	fenced := fencedLines(lines)
	for i, raw := range lines {
		if fenced[i] {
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
	fenced := fencedLines(lines)
	head := -1
	for i, l := range lines {
		if !fenced[i] && inboxRE.MatchString(strings.TrimSuffix(l, "\r")) {
			head = i
			break
		}
	}
	if head < 0 {
		base := strings.TrimRightFunc(body, unicode.IsSpace)
		section := "## " + publicInboxTitle + "\n\n- [ ] " + text
		if base == "" {
			return section
		}
		return base + "\n\n" + section
	}
	end := head + 1
	for end < len(lines) && (fenced[end] || !boundaryRE.MatchString(lines[end])) {
		end++
	}
	var own []taskItem
	for _, it := range items {
		if it.line > head && it.line < end {
			own = append(own, it)
		}
	}
	insert := func(at int, added ...string) string {
		out := append([]string{}, lines[:at]...)
		out = append(out, added...)
		return strings.Join(append(out, lines[at:]...), "\n")
	}
	if len(own) == 0 {
		if head+1 < len(lines) && strings.TrimSpace(lines[head+1]) == "" {
			return insert(head+2, "- [ ] "+text)
		}
		return insert(head+1, "", "- [ ] "+text)
	}
	// Recuo do item menos aninhado: o novo não vira filho do último.
	top := own[0]
	for _, it := range own {
		if len(it.indent) < len(top.indent) {
			top = it
		}
	}
	marker := "-"
	if top.marker == "*" || top.marker == "+" {
		marker = top.marker
	}
	last := own[len(own)-1]
	at := last.line + 1
	for at < len(lines) && strings.TrimSpace(lines[at]) != "" &&
		len(lines[at])-len(strings.TrimLeft(lines[at], " \t")) > len(last.indent) {
		at++
	}
	return insert(at, top.indent+marker+" [ ] "+text)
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
