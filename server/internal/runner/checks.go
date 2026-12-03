package runner

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"

	"github.com/Beasr1/conduit/server/internal/store"
	"github.com/Beasr1/conduit/server/internal/transform"
	"github.com/Beasr1/conduit/server/internal/workflow"
)

// Checks (plan 18): each check on a test's answer, {status, headers, body,
// ms}, is a row, a path, a matcher and a value, or JSONata. A row becomes
// JSONata too, so every check is evaluated one way, through transform with
// its guardrails.

const maxChecks = 20

var matchers = []string{"equals", "contains", "exists", "below", "above"}

// check is a check compiled: whether it holds, and, for a row, its path,
// to say what was found there.
type check struct {
	holds *transform.Condition
	path  *transform.Expr // nil for JSONata
}

// CheckProblems reports what's wrong with a test's checks, each problem
// pointing below /checks.
func CheckProblems(checks []store.Check) []workflow.Problem {
	var ps []workflow.Problem
	if len(checks) < 1 || len(checks) > maxChecks {
		ps = append(ps, workflow.Problem{Pointer: "/checks", Code: "invalid_checks", Detail: fmt.Sprintf("a test has 1 to %d checks", maxChecks)})
	}
	for k, c := range checks {
		if _, p := compileCheck(c); p != nil {
			p.Pointer = fmt.Sprintf("/checks/%d%s", k, p.Pointer)
			ps = append(ps, *p)
		}
	}
	return ps
}

// compileCheck compiles c, or says what's wrong with it, pointing below c.
func compileCheck(c store.Check) (check, *workflow.Problem) {
	wrong := func(pointer, code, format string, a ...any) (check, *workflow.Problem) {
		return check{}, &workflow.Problem{Pointer: pointer, Code: code, Detail: fmt.Sprintf(format, a...)}
	}
	if c.Expr != "" {
		if c.Path != "" || c.Is != "" || len(c.Value) > 0 {
			return wrong("", "invalid_check", "a check is a row, a path, a matcher and a value, or JSONata, not both")
		}
		holds, err := transform.CompileCondition(c.Expr)
		if err != nil {
			return wrong("/expr", "invalid_expression", "%s", err)
		}
		return check{holds: holds}, nil
	}
	path, err := answerPath(c.Path)
	if err != nil {
		return wrong("/path", "invalid_path", "%s", err)
	}
	if !slices.Contains(matchers, c.Is) {
		return wrong("/is", "invalid_matcher", "the matcher is %s", strings.Join(matchers, ", "))
	}
	v := string(c.Value)
	switch number := isNumber(c.Value); {
	case c.Is == "exists" && len(c.Value) > 0:
		return wrong("/value", "invalid_value", "exists takes no value")
	case c.Is != "exists" && len(c.Value) == 0:
		return wrong("/value", "invalid_value", "%s needs a value", c.Is)
	case len(c.Value) > 0 && !json.Valid(c.Value):
		return wrong("/value", "invalid_value", "the value isn't JSON")
	case (c.Is == "below" || c.Is == "above") && !number:
		return wrong("/value", "invalid_value", "%s needs a number", c.Is)
	}
	// JSON is JSONata, so the value goes in as it is.
	var src string
	switch c.Is {
	case "equals":
		src = fmt.Sprintf("%s = %s", path, v)
	case "contains":
		src = fmt.Sprintf(`($type(%[1]s) = "string" and $type(%[2]s) = "string" and $contains(%[1]s, %[2]s)) or ($type(%[1]s) = "array" and %[2]s in %[1]s)`, path, v)
	case "exists":
		src = fmt.Sprintf("$exists(%s)", path)
	case "below":
		src = fmt.Sprintf(`$type(%[1]s) = "number" and %[1]s < %[2]s`, path, v)
	case "above":
		src = fmt.Sprintf(`$type(%[1]s) = "number" and %[1]s > %[2]s`, path, v)
	}
	holds, err := transform.CompileCondition(src)
	if err != nil {
		return wrong("/value", "invalid_value", "%s", err)
	}
	at, err := transform.Compile(path)
	if err != nil {
		return wrong("/path", "invalid_path", "%s", err)
	}
	return check{holds: holds, path: at}, nil
}

// answerPath is a check's path as JSONata over the answer: status, ms,
// headers, headers.<name>, body, or body.<field>.
func answerPath(p string) (string, error) {
	if p == "" {
		return "", errors.New("a row needs a path: status, headers.<name>, body, body.<field> or ms")
	}
	// A header's name is lower case, and often holds a dash, so it needs
	// no backticks here.
	if name, ok := strings.CutPrefix(p, "headers."); ok {
		if name == "" || strings.Contains(name, "`") {
			return "", errors.New("a header's name follows headers., with no backtick in it")
		}
		return "headers.`" + strings.ToLower(name) + "`", nil
	}
	names, err := workflow.FieldPath(p)
	if err != nil {
		return "", err
	}
	switch names[0] {
	case "body":
	case "status", "ms", "headers":
		if len(names) > 1 {
			return "", fmt.Errorf("%s has no fields", names[0])
		}
	default:
		return "", errors.New("a path starts with status, headers, body or ms")
	}
	return p, nil
}

func isNumber(v json.RawMessage) bool {
	d := json.NewDecoder(bytes.NewReader(v))
	d.UseNumber()
	var n any
	if err := d.Decode(&n); err != nil {
		return false
	}
	_, ok := n.(json.Number)
	return ok
}

// evaluate is how c went over doc, the answer: whether it holds, and what
// was at its path; or why it couldn't be evaluated, which fails it.
func (c check) evaluate(ctx context.Context, doc []byte) store.CheckResult {
	var r store.CheckResult
	if c.path != nil {
		v, err := c.path.Eval(ctx, doc)
		switch {
		case err == nil:
			r.Found = v
		case !errors.Is(err, transform.ErrNoValue):
			r.Detail = err.Error()
			return r
		}
	}
	holds, err := c.holds.Eval(ctx, doc)
	if err != nil {
		r.Detail = err.Error()
		return r
	}
	r.Passed = holds
	return r
}

// answerDoc is what a test's checks read: its answer, and how long it
// took, headers by name in lower case, and no body when it has none.
func answerDoc(a Answer, ms int) ([]byte, error) {
	return json.Marshal(struct {
		Status  int               `json:"status"`
		Headers map[string]string `json:"headers"`
		Body    json.RawMessage   `json:"body,omitempty"`
		MS      int               `json:"ms"`
	}{a.Status, headersOf(a.Header), a.Body, ms})
}

// headersOf is h by name in lower case, each name's first value.
func headersOf(h http.Header) map[string]string {
	out := make(map[string]string, len(h))
	for name, values := range h {
		if len(values) > 0 {
			out[strings.ToLower(name)] = values[0]
		}
	}
	return out
}
