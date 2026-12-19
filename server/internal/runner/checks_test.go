package runner

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/Beasr1/conduit/server/internal/store"
)

func row(path, is, value string) store.Check {
	return store.Check{Path: path, Is: is, Value: json.RawMessage(value)}
}

// A check is a row or JSONata, and what's wrong with one is said where it
// is (plan 18).
func TestCheckProblems(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name  string
		check store.Check
		want  string // "pointer code", empty for none
	}{
		{"a row", row("body.tier", "equals", `"gold"`), ""},
		{"a header", row("headers.Content-Type", "contains", `"json"`), ""},
		{"a header with no name", row("headers.", "exists", ``), "/checks/0/path invalid_path"},
		{"a field in backticks", row("body.`first-name`", "exists", ``), ""},
		{"JSONata", store.Check{Expr: `status < 300`}, ""},
		{"no path", row("", "equals", `1`), "/checks/0/path invalid_path"},
		{"a path of nothing", row("answer.status", "equals", `1`), "/checks/0/path invalid_path"},
		{"a field of status", row("status.code", "equals", `1`), "/checks/0/path invalid_path"},
		{"a bad field", row("body.first-name", "equals", `1`), "/checks/0/path invalid_path"},
		{"no matcher", row("status", "", `1`), "/checks/0/is invalid_matcher"},
		{"an unknown matcher", row("status", "matches", `1`), "/checks/0/is invalid_matcher"},
		{"equals with no value", row("status", "equals", ``), "/checks/0/value invalid_value"},
		{"exists with a value", row("body", "exists", `true`), "/checks/0/value invalid_value"},
		{"a value that isn't JSON", row("body", "equals", `gold`), "/checks/0/value invalid_value"},
		{"below a string", row("ms", "below", `"fast"`), "/checks/0/value invalid_value"},
		{"bad JSONata", store.Check{Expr: `status <`}, "/checks/0/expr invalid_expression"},
		{"both", store.Check{Expr: `true`, Path: "status"}, "/checks/0 invalid_check"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			var got []string
			for _, p := range CheckProblems([]store.Check{tt.check}) {
				got = append(got, p.Pointer+" "+p.Code)
			}
			if g := strings.Join(got, " | "); g != tt.want {
				t.Errorf("CheckProblems(%+v) = %q; want %q", tt.check, g, tt.want)
			}
		})
	}
	if ps := CheckProblems(nil); len(ps) != 1 || ps[0].Pointer != "/checks" {
		t.Errorf("CheckProblems(none) = %v", ps)
	}
	many := make([]store.Check, maxChecks+1)
	for k := range many {
		many[k] = row("status", "exists", ``)
	}
	if ps := CheckProblems(many); len(ps) != 1 || ps[0].Pointer != "/checks" {
		t.Errorf("CheckProblems(%d) = %v", len(many), ps)
	}
}

// Each matcher holds as it says over the answer, and a row says what it
// found at its path.
func TestCheck_Evaluate(t *testing.T) {
	t.Parallel()
	doc, err := answerDoc(Answer{
		Status: 200,
		Header: http.Header{"Content-Type": {"application/json"}},
		Body:   json.RawMessage(`{"tier": "gold", "tags": ["vip"], "points": 1200, "note": "hello world", "items": [{"id": 1}], "none": null}`),
	}, 140)
	if err != nil {
		t.Fatal(err)
	}
	tests := []struct {
		check  store.Check
		passed bool
		found  string
	}{
		{row("status", "equals", `200`), true, `200`},
		{row("status", "equals", `201`), false, `200`},
		{row("headers.content-type", "contains", `"json"`), true, `"application/json"`},
		// A header is read by its name in any case, as HTTP names are.
		{row("headers.Content-Type", "contains", `"json"`), true, `"application/json"`},
		{row("body.tier", "equals", `"gold"`), true, `"gold"`},
		{row("body.tags", "equals", `["vip"]`), true, `["vip"]`},
		{row("body.items", "equals", `[{"id": 1}]`), true, `[{"id":1}]`},
		{row("body.none", "equals", `null`), true, `null`},
		{row("body.missing", "equals", `null`), false, ``},
		{row("body.note", "contains", `"world"`), true, `"hello world"`},
		{row("body.tags", "contains", `"vip"`), true, `["vip"]`},
		{row("body.items", "contains", `{"id": 1}`), true, `[{"id":1}]`},
		{row("body.tags", "contains", `"gold"`), false, `["vip"]`},
		{row("body.points", "contains", `12`), false, `1200`},
		{row("body.tier", "exists", ``), true, `"gold"`},
		{row("body.missing", "exists", ``), false, ``},
		{row("body.points", "above", `1000`), true, `1200`},
		{row("body.points", "below", `1000`), false, `1200`},
		{row("body.tier", "below", `1000`), false, `"gold"`},
		{row("ms", "below", `2000`), true, `140`},
		{store.Check{Expr: `status = 200 and body.tier = "gold"`}, true, ``},
		{store.Check{Expr: `body.missing`}, false, ``},
	}
	for _, tt := range tests {
		c, p := compileCheck(tt.check)
		if p != nil {
			t.Fatalf("compileCheck(%+v): %v", tt.check, p)
		}
		got := c.evaluate(t.Context(), doc)
		if got.Passed != tt.passed || string(got.Found) != tt.found || got.Detail != "" {
			t.Errorf("%+v = %+v, found %s; want passed %v, found %s", tt.check, got, got.Found, tt.passed, tt.found)
		}
	}
	// No body: it isn't there at all.
	doc, err = answerDoc(Answer{Status: 204}, 1)
	if err != nil {
		t.Fatal(err)
	}
	c, _ := compileCheck(row("body", "exists", ``))
	if got := c.evaluate(t.Context(), doc); got.Passed || got.Found != nil {
		t.Errorf("body exists, with none = %+v", got)
	}
}
