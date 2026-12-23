// Package workflow owns the workflow definition: its types, generated from
// schema/workflow.yaml, and the structural checks run when one is saved. It
// imports nothing internal and does no I/O. It never sees JSONata: the engine
// compiles expressions and adds its problems to the ones found here.
package workflow

import (
	"fmt"
	"maps"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"
)

// MaxNodes caps a workflow's size; schema/workflow.yaml says the same.
const MaxNodes = 200

const maxTimeoutMS = 300_000

// maxName caps a node's name, in characters, as schema/workflow.yaml does.
const maxName = 200

// maxSample caps a sample's body and the sample input, so a definition with
// several stays under the API's 1 MiB request limit.
const maxSample = 64 << 10

// ids are plain identifiers so nodes.<id> works in JSONata without backticks.
var idPattern = regexp.MustCompile(`^[a-z][a-z0-9_]{0,63}$`)

// Problem is one thing wrong with a definition.
type Problem struct {
	Pointer string // JSON Pointer (RFC 6901) to the field
	Code    string // stable, for programs
	Detail  string // for people
}

// Problems is everything wrong with a definition, in document order. It's an
// error so it can be returned as one.
type Problems []Problem

func (ps Problems) Error() string {
	var b strings.Builder
	b.WriteString("invalid workflow")
	for i, p := range ps {
		if i == 0 {
			b.WriteString(": ")
		} else {
			b.WriteString("; ")
		}
		fmt.Fprintf(&b, "%s: %s", p.Pointer, p.Detail)
	}
	return b.String()
}

// Validate checks a definition's structure: ids, kinds, requests, edges,
// cycles, its response and the input it masks. It reports every problem at
// once.
func Validate(d *Definition) Problems {
	var v validator
	if len(d.Nodes) > MaxNodes {
		v.add("/nodes", "too_many_nodes", "a workflow has at most %d nodes; this one has %d", MaxNodes, len(d.Nodes))
	}

	index := make(map[string]int, len(d.Nodes))
	for i, n := range d.Nodes {
		p := fmt.Sprintf("/nodes/%d", i)
		switch {
		case n.ID == "":
			v.add(p+"/id", "required", "a node needs an id")
		case !idPattern.MatchString(n.ID):
			v.add(p+"/id", "invalid_id", "%q isn't a valid id: start with a lowercase letter, then use up to 63 lowercase letters, digits or underscores", n.ID)
		}
		if n.ID != "" {
			if j, taken := index[n.ID]; taken {
				v.add(p+"/id", "duplicate_id", "the id %q is already used by /nodes/%d", n.ID, j)
			} else {
				index[n.ID] = i
			}
		}
		switch {
		case n.Name != "" && strings.TrimSpace(n.Name) == "":
			v.add(p+"/name", "blank", "a name needs more than spaces; leave it out to show the id")
		case utf8.RuneCountInString(n.Name) > maxName:
			v.add(p+"/name", "too_long", "a name is at most %d characters; this one is %d", maxName, utf8.RuneCountInString(n.Name))
		}
		v.checkNode(p, n)
	}

	edges, cyclic := v.checkEdges(d.Edges, d.Nodes, index)
	if !cyclic { // a cycle's edges are its problem
		v.checkJoins(d, edges)
	}
	v.checkResponse(d, index)
	if len(d.SampleInput) > maxSample {
		v.add("/sample_input", "too_large", "a sample input is at most %d KiB; this one is %d KiB", maxSample>>10, kib(len(d.SampleInput)))
	}
	v.checkMasked("/masked_input", d.MaskedInput)
	return v.problems
}

// kib is n bytes in KiB, rounded up, so a cap overrun never reads as the cap.
func kib(n int) int { return (n + 1023) >> 10 }

type validator struct {
	problems Problems
}

func (v *validator) add(pointer, code, format string, args ...any) {
	v.problems = append(v.problems, Problem{Pointer: pointer, Code: code, Detail: fmt.Sprintf(format, args...)})
}

func (v *validator) checkNode(p string, n Node) {
	switch n.Kind {
	case "":
		v.add(p+"/kind", "required", "a node needs a kind: http, transform or merge")
	case NodeKindHTTP:
		switch {
		case n.Uses != nil && n.Request == nil:
			// An upstream not in the library: Resolve says so.
		case n.Request == nil:
			v.add(p+"/request", "required", "an http node needs a request")
		default:
			v.checkRequest(p+"/request", n.Request)
		}
		if n.Expr != "" {
			v.add(p+"/expr", "not_allowed", "an http node has a request, not an expr")
		}
		if n.Switch != nil {
			v.add(p+"/switch", "not_allowed", "an http node has a request, not a switch")
		}
	case NodeKindTransform:
		if n.Request != nil {
			v.add(p+"/request", "not_allowed", "a transform node has an expr, not a request")
		}
		switch {
		case n.Expr != "" && n.Switch != nil:
			v.add(p+"/switch", "not_allowed", "a transform node has an expr or a switch, not both")
		case n.Switch != nil:
			v.checkSwitch(p+"/switch", n.Switch)
		case n.Expr == "":
			v.add(p+"/expr", "required", "a transform node needs an expr, or a switch")
		}
	default:
		v.add(p+"/kind", "invalid_kind", "the kind %q isn't http or transform", n.Kind)
	}
	switch {
	case n.Sample == nil:
	case n.Kind == NodeKindHTTP:
		v.checkSample(p+"/sample", n.Sample, false)
	case n.Kind == NodeKindTransform:
		v.add(p+"/sample", "not_allowed", "a transform node's value comes from its expr, so it has no sample")
	}
	switch {
	case len(n.Outputs) == 0:
	case n.Kind == NodeKindHTTP:
		v.checkOutputs(p+"/outputs", n.Outputs)
	case n.Kind == NodeKindTransform:
		v.add(p+"/outputs", "not_allowed", "a transform node has one output, so it lists none")
	}
	// An Unhandled body is optional now that fail can say what the block does,
	// but one that's there needs JSONata.
	if u := n.Unhandled; u != nil && u.Body != "" && strings.TrimSpace(u.Body) == "" {
		v.add(p+"/unhandled/body", "required", "an Unhandled body needs JSONata: write it, or remove it")
	}
}

// checkSwitch checks a transform node's switch: it has a case, and each
// case a condition and a status. A status names a case's exit, so the
// switch gives it once.
func (v *validator) checkSwitch(p string, s *Switch) {
	if len(s.Cases) == 0 {
		v.add(p+"/cases", "required", "a switch needs a case")
	}
	given := make(map[int]bool, len(s.Cases))
	for k, c := range s.Cases {
		q := fmt.Sprintf("%s/cases/%d", p, k)
		if strings.TrimSpace(c.When) == "" {
			v.add(q+"/when", "required", "a case needs a condition")
		}
		v.checkCaseStatus(q+"/status", c.Status, given)
	}
}

// checkCaseStatus checks the status of a case against the ones the switch
// gives already.
func (v *validator) checkCaseStatus(p string, status int, given map[int]bool) {
	switch {
	case status == 0:
		v.add(p, "required", "a case needs a status")
	case status < 200 || status > 599:
		v.add(p, "invalid_status", "a case's status is 200 to 599; %d isn't", status)
	case given[status]:
		v.add(p, "duplicate_output", "the switch gives %d already: a status names one exit, so it's given once", status)
	}
	given[status] = true
}

// checkOutputs checks an http node's outputs besides 2xx: each a status
// outside 2xx, listed once.
func (v *validator) checkOutputs(p string, outputs []Output) {
	seen := make(map[int]int, len(outputs))
	for j, o := range outputs {
		q := fmt.Sprintf("%s/%d", p, j)
		switch k, dup := seen[o.Status]; {
		case o.Status == 0:
			v.add(q+"/status", "required", "an output needs a status")
		case o.Status < 300 || o.Status > 599:
			v.add(q+"/status", "invalid_status", "an output's status is 300 to 599, as 2xx is every http node's first output; %d isn't", o.Status)
		case dup:
			v.add(q+"/status", "duplicate_output", "%s/%d already has the status %d", p, k, o.Status)
		default:
			seen[o.Status] = j
		}
		if o.Sample != nil {
			v.checkSample(q+"/sample", o.Sample, true)
		}
	}
}

// checkSample checks a sample response: a node's own, which is its 2xx
// answer, or an output's, which takes the output's status.
func (v *validator) checkSample(p string, s *Sample, ofOutput bool) {
	switch {
	case s.Status == 0:
	case ofOutput:
		v.add(p+"/status", "not_allowed", "an output's sample takes the output's status, so it has none of its own")
	case s.Status < 200 || s.Status > 299:
		v.add(p+"/status", "invalid_status", "a node's sample is its 2xx answer, so its status is 200 to 299; %d isn't", s.Status)
	}
	for _, name := range slices.Sorted(maps.Keys(s.Headers)) {
		if !validHeaderName(name) {
			v.add(p+"/headers/"+PointerToken(name), "invalid_header_name", "%q isn't a valid header name", name)
		}
	}
	switch {
	case len(s.Body) == 0:
		v.add(p+"/body", "required", "a sample needs a body; null for none")
	case len(s.Body) > maxSample:
		v.add(p+"/body", "too_large", "a sample's body is at most %d KiB; this one is %d KiB", maxSample>>10, kib(len(s.Body)))
	}
}

func (v *validator) checkRequest(p string, r *HTTPRequest) {
	switch {
	case r.Method == "":
		v.add(p+"/method", "required", "a request needs a method")
	case !r.Method.Valid():
		v.add(p+"/method", "invalid_method", "the method %q isn't one of GET, HEAD, POST, PUT, PATCH or DELETE", r.Method)
	}
	if r.URL == "" {
		v.add(p+"/url", "required", "a request needs a url")
	} else if code, detail := checkURL(r.URL); code != "" {
		v.add(p+"/url", code, "%s", detail)
	}
	for _, name := range slices.Sorted(maps.Keys(r.Headers)) {
		if !validHeaderName(name) {
			v.add(p+"/headers/"+PointerToken(name), "invalid_header_name", "%q isn't a valid header name", name)
		}
	}
	if r.TimeoutMs < 0 || r.TimeoutMs > maxTimeoutMS {
		v.add(p+"/timeout_ms", "invalid_timeout", "timeout_ms is 1 to %d", maxTimeoutMS)
	}
	if r.Retry != nil && (r.Retry.Attempts < 2 || r.Retry.Attempts > 5) {
		v.add(p+"/retry/attempts", "invalid_retry", "attempts is 2 to 5, counting the first")
	}
}

// checkURL returns a problem code and detail, or "" when the url is fine.
// Placeholders may only follow the scheme, host and port, so run input can't
// choose where a request goes.
func checkURL(raw string) (code, detail string) {
	if i := strings.Index(raw, "{{"); i >= 0 {
		if _, rest, ok := strings.Cut(raw[:i], "://"); ok && !strings.ContainsAny(rest, "/?") {
			return "placeholder_in_host", "placeholders can only go in the path and query; the scheme, host and port are fixed when the workflow is saved"
		}
	}
	plain := withoutPlaceholders(raw)
	u, err := url.Parse(plain)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return "invalid_url", "the url must be absolute, http or https, with a host"
	}
	if u.User != nil {
		return "invalid_url", "credentials don't belong in a url, where logs and proxies keep them; send them in a header"
	}
	if strings.Contains(plain, "#") {
		return "invalid_url", "a url for an upstream can't have a fragment"
	}
	return "", ""
}

// withoutPlaceholders replaces each {{ … }} with x, so the url around them
// can be parsed. An unclosed placeholder is left alone; compiling the
// template reports it.
func withoutPlaceholders(s string) string {
	var b strings.Builder
	for {
		i := strings.Index(s, "{{")
		if i < 0 {
			break
		}
		j := strings.Index(s[i:], "}}")
		if j < 0 {
			break
		}
		b.WriteString(s[:i])
		b.WriteString("x")
		s = s[i+j+2:]
	}
	b.WriteString(s)
	return b.String()
}

// validHeaderName reports whether s is a token (RFC 9110 §5.6.2).
func validHeaderName(s string) bool {
	if s == "" {
		return false
	}
	for i := range len(s) {
		c := s[i]
		if c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || strings.IndexByte("!#$%&'*+-.^_`|~", c) >= 0 {
			continue
		}
		return false
	}
	return true
}

// PointerToken makes s one JSON Pointer reference token (RFC 6901 §3): ~
// becomes ~0 and / becomes ~1, in that order.
func PointerToken(s string) string {
	return strings.ReplaceAll(strings.ReplaceAll(s, "~", "~0"), "/", "~1")
}

// PointerTokens splits a JSON Pointer into its reference tokens, each
// unescaped (RFC 6901 §4): ~1 becomes /, then ~0 becomes ~. The pointer to
// the whole document, "", has none.
func PointerTokens(pointer string) []string {
	if !strings.HasPrefix(pointer, "/") {
		return nil
	}
	tokens := strings.Split(pointer[1:], "/")
	for i, t := range tokens {
		tokens[i] = strings.ReplaceAll(strings.ReplaceAll(t, "~1", "/"), "~0", "~")
	}
	return tokens
}

// OnUnhandled is the output a line from a node's Unhandled block leaves
// from, counted beside the others: a status, and 0 for 2xx and the one
// output of a transform with an expr.
const OnUnhandled = -1

// checkOn checks output on of node n, as a line, what it is, leaves from
// it: one an http node lists, or 2xx; one a transform's case gives, which
// a line from it names; or a transform's one output, which a line from it
// doesn't. Any node's Unhandled block is one. ok says on is one of n's.
func (v *validator) checkOn(p string, n Node, on int, what string) (ok bool) {
	switch {
	case on == OnUnhandled:
	case n.Kind == NodeKindHTTP && on != 0 && !slices.ContainsFunc(n.Outputs, func(o Output) bool { return o.Status == on }):
		v.add(p, "unknown_output", "%s has no %d output", n.ID, on)
		return false
	case n.Kind != NodeKindTransform:
	case n.Switch == nil && on != 0:
		v.add(p, "not_allowed", "a transform node has one output, so %s from it names none", what)
		return false
	case n.Switch == nil:
	case on == 0:
		v.add(p, "required", "%s from a transform with cases leaves one of them: name its status", what)
		return false
	case !slices.Contains(n.Switch.Statuses(), on):
		v.add(p, "unknown_output", "%s has no case giving %d", n.ID, on)
		return false
	}
	return true
}

// Statuses is what the switch can give, a status per case: its exits.
func (s *Switch) Statuses() []int {
	out := make([]int, 0, len(s.Cases))
	for _, c := range s.Cases {
		out = append(out, c.Status)
	}
	return out
}

// Output is the output of its source the edge leaves from: on, or
// OnUnhandled.
func (e Edge) Output() int {
	if e.Unhandled {
		return OnUnhandled
	}
	return e.On
}

// Output is the output of from a line into an answer leaves from, as an
// edge's.
func (l AnswerLine) Output() int {
	if l.Unhandled {
		return OnUnhandled
	}
	return l.On
}

type edgeRef struct {
	index, from, to int
	on              int  // the output of from it leaves from: a status, 0 for 2xx, or OnUnhandled
	required        bool // into a transform, it has to be taken for the transform to run
}

// checkEdges checks each edge, and gives back those whose ends are nodes,
// once per output, and whether any of them is on a cycle.
func (v *validator) checkEdges(edges []Edge, nodes []Node, index map[string]int) (good []edgeRef, cyclic bool) {
	// Two nodes are joined at most once per output of the first.
	seen := make(map[[3]int]int, len(edges))
	for k, e := range edges {
		p := fmt.Sprintf("/edges/%d", k)
		from, okFrom := v.endpoint(p+"/from", e.From, index)
		to, okTo := v.endpoint(p+"/to", e.To, index)
		if !okFrom || !okTo {
			continue
		}
		if from == to {
			v.add(p, "self_edge", "a node can't be its own parent")
			continue
		}
		if e.Unhandled && e.On != 0 {
			v.add(p+"/unhandled", "not_allowed", "an edge leaves from one block: the %d output or Unhandled", e.On)
			continue
		}
		v.checkOn(p+"/on", nodes[from], e.Output(), "an edge")
		if e.Required && nodes[to].Kind == NodeKindHTTP {
			v.add(p+"/required", "not_allowed", "an http node needs every edge into it; required is for a transform's")
		}
		key := [3]int{from, to, e.Output()}
		if j, dup := seen[key]; dup {
			v.add(p, "duplicate_edge", "/edges/%d already connects %s to %s from the same output", j, e.From, e.To)
			continue
		}
		seen[key] = k
		good = append(good, edgeRef{index: k, from: from, to: to, on: e.Output(), required: e.Required})
	}

	// An edge is on a cycle when both ends are in the same strongly connected
	// component. Edges behind a cycle aren't blamed.
	out := make([][]int, len(nodes))
	for _, e := range good {
		out[e.from] = append(out[e.from], e.to)
	}
	comp := components(out)
	for _, e := range good {
		if comp[e.from] == comp[e.to] {
			v.add(fmt.Sprintf("/edges/%d", e.index), "cycle", "the edge %s → %s is part of a cycle", edges[e.index].From, edges[e.index].To)
			cyclic = true
		}
	}
	return good, cyclic
}

func (v *validator) endpoint(p, id string, index map[string]int) (int, bool) {
	if id == "" {
		v.add(p, "required", "an edge needs both ends")
		return 0, false
	}
	i, ok := index[id]
	if !ok {
		v.add(p, "unknown_node", "no node has the id %q", id)
	}
	return i, ok
}

// components labels each node with its strongly connected component, using
// Tarjan's algorithm: linear in nodes plus edges, so a dense graph can't make
// saving slow. Recursion depth is at most MaxNodes.
func components(out [][]int) []int {
	n := len(out)
	comp, order, low := make([]int, n), make([]int, n), make([]int, n)
	for i := range n {
		order[i] = -1
	}
	onStack := make([]bool, n)
	var stack []int
	next, label := 0, 0

	var visit func(u int)
	visit = func(u int) {
		order[u], low[u] = next, next
		next++
		stack = append(stack, u)
		onStack[u] = true
		for _, w := range out[u] {
			if order[w] < 0 {
				visit(w)
				low[u] = min(low[u], low[w])
			} else if onStack[w] {
				low[u] = min(low[u], order[w])
			}
		}
		if low[u] == order[u] {
			for {
				w := stack[len(stack)-1]
				stack = stack[:len(stack)-1]
				onStack[w] = false
				comp[w] = label
				if w == u {
					break
				}
			}
			label++
		}
	}
	for u := range n {
		if order[u] < 0 {
			visit(u)
		}
	}
	return comp
}
