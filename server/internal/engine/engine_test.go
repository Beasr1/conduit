package engine

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"runtime"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Beasr1/conduit/server/internal/transform"
	"github.com/Beasr1/conduit/server/internal/upstream"
	"github.com/Beasr1/conduit/server/internal/workflow"
)

// program compiles a definition written as JSON, with BASE standing for a
// test server's URL.
func program(t *testing.T, base, def string) *Program {
	t.Helper()
	var d workflow.Definition
	if err := json.Unmarshal([]byte(strings.ReplaceAll(def, "BASE", base)), &d); err != nil {
		t.Fatalf("decode definition: %v", err)
	}
	p, err := Compile(&d, nil)
	if err != nil {
		t.Fatalf("Compile: %v", err)
	}
	return p
}

// testEngine reaches httptest servers, which listen on loopback.
func testEngine(o Options) *Engine {
	return New(upstream.New(upstream.Options{AllowPrivateNetworks: true}), o)
}

// recorder collects events. Run calls it from one goroutine and returns
// after the last call, so it needs no lock.
type recorder struct{ events []Event }

func (r *recorder) record(e Event) { r.events = append(r.events, e) }

// list renders the events as "node kind" lines, optionally only some kinds.
func (r *recorder) list(kinds ...EventKind) string {
	var out []string
	for _, e := range r.events {
		if len(kinds) == 0 || slices.Contains(kinds, e.Kind) {
			out = append(out, e.Node+" "+string(e.Kind))
		}
	}
	return strings.Join(out, ", ")
}

func statuses(res *Result) string {
	var out []string
	for _, n := range res.Nodes {
		out = append(out, n.ID+" "+string(n.Status))
	}
	return strings.Join(out, ", ")
}

func execute(t *testing.T, e *Engine, p *Program, input string) (*Result, *recorder) {
	t.Helper()
	rec := &recorder{}
	res, err := e.Run(t.Context(), p, "run-1", json.RawMessage(input), rec.record)
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	return res, rec
}

const specExample = `{
  "nodes": [
    {"id": "user", "kind": "http",
     "request": {"method": "GET", "url": "BASE/v1/users/{{ input.user_id }}"}},
    {"id": "orders", "kind": "http",
     "request": {"method": "GET", "url": "BASE/v1/orders?user={{ nodes.user.body.id }}"}},
    {"id": "prefs", "kind": "http",
     "request": {"method": "GET", "url": "BASE/v1/prefs/{{ nodes.user.body.id }}"}},
    {"id": "crm", "kind": "http",
     "request": {"method": "POST", "url": "BASE/v1/contacts",
                 "body": "{ 'email': nodes.user.body.email, 'orders': $count(nodes.orders.body.items), 'channel': nodes.prefs.body.channel }"}}
  ],
  "edges": [
    {"from": "user", "to": "orders"},
    {"from": "user", "to": "prefs"},
    {"from": "orders", "to": "crm"},
    {"from": "prefs", "to": "crm"}
  ],
  "output": "{ 'crm_id': nodes.crm.body.id, 'user': nodes.user.body.id }"
}`

func TestRun_SpecExample(t *testing.T) {
	t.Parallel()
	// orders and prefs each wait for the other, so the run only succeeds if
	// they're in flight at the same time.
	var arrived sync.WaitGroup
	arrived.Add(2)
	together := func() bool {
		arrived.Done()
		done := make(chan struct{})
		go func() { arrived.Wait(); close(done) }()
		select {
		case <-done:
			return true
		case <-time.After(5 * time.Second):
			return false
		}
	}
	crmBody := make(chan string, 1)
	mux := http.NewServeMux()
	mux.HandleFunc("GET /v1/users/u-42", func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `{"id": 12345678901234567890, "email": "ada@example.com"}`)
	})
	mux.HandleFunc("GET /v1/orders", func(w http.ResponseWriter, r *http.Request) {
		if !together() || r.URL.Query().Get("user") != "12345678901234567890" {
			http.Error(w, "bad", http.StatusBadRequest)
			return
		}
		fmt.Fprint(w, `{"items": [{"sku": "a"}, {"sku": "b"}]}`)
	})
	mux.HandleFunc("GET /v1/prefs/12345678901234567890", func(w http.ResponseWriter, r *http.Request) {
		if !together() {
			http.Error(w, "bad", http.StatusBadRequest)
			return
		}
		fmt.Fprint(w, `{"channel": "email"}`)
	})
	mux.HandleFunc("POST /v1/contacts", func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		crmBody <- string(b)
		w.WriteHeader(http.StatusCreated)
		fmt.Fprint(w, `{"id": "c-1"}`)
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	p := program(t, srv.URL, specExample)
	if n := p.NodeCount(); n != 4 {
		t.Errorf("NodeCount() = %d, want 4", n)
	}
	res, rec := execute(t, testEngine(Options{}), p, `{"user_id": "u-42"}`)
	if res.Status != StatusSucceeded {
		t.Fatalf("run %s: %v (%s)", res.Status, res.Err, statuses(res))
	}
	if got, want := string(res.Output), `{"crm_id":"c-1","user":12345678901234567890}`; got != want {
		t.Errorf("output = %s, want %s", got, want)
	}
	if got, want := <-crmBody, `{"email":"ada@example.com","orders":2,"channel":"email"}`; got != want {
		t.Errorf("crm got %s, want %s", got, want)
	}
	if got, want := rec.list(), "user started, user succeeded, orders started, prefs started, "+
		"orders succeeded, prefs succeeded, crm started, crm succeeded"; got != want &&
		got != strings.Replace(want, "orders succeeded, prefs succeeded", "prefs succeeded, orders succeeded", 1) {
		t.Errorf("events:\n%s\nwant:\n%s", got, want)
	}
	for _, e := range rec.events {
		if e.Run != "run-1" || e.At.IsZero() {
			t.Errorf("event %+v lacks its run or time", e)
		}
	}
}

// echo answers every request with 200, an ETag, and what it received:
// {"if_match": ..., "path": ..., "query": ...}.
func echo(t *testing.T) *httptest.Server {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("ETag", `"v1"`)
		got := map[string]string{"path": r.URL.EscapedPath(), "query": r.URL.RawQuery, "if_match": r.Header.Get("If-Match")}
		if err := json.NewEncoder(w).Encode(got); err != nil {
			t.Errorf("echo: %v", err)
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestRun_SkipsCascade(t *testing.T) {
	t.Parallel()
	srv := echo(t)
	p := program(t, srv.URL, `{
	  "nodes": [
	    {"id": "a", "kind": "http", "request": {"method": "GET", "url": "BASE/a"}},
	    {"id": "b", "kind": "http", "request": {"method": "GET", "url": "BASE/b"}},
	    {"id": "c", "kind": "http", "request": {"method": "GET", "url": "BASE/c"}},
	    {"id": "d", "kind": "http", "request": {"method": "GET", "url": "BASE/d"}}
	  ],
	  "edges": [
	    {"from": "a", "to": "b", "when": "nodes.a.status = 404"},
	    {"from": "b", "to": "c"},
	    {"from": "a", "to": "d", "when": "nodes.a.status = 200"}
	  ]
	}`)
	res, rec := execute(t, testEngine(Options{}), p, `{}`)
	if res.Status != StatusSucceeded {
		t.Fatalf("run %s: %v", res.Status, res.Err)
	}
	if got, want := statuses(res), "a succeeded, b skipped, c skipped, d succeeded"; got != want {
		t.Errorf("nodes: %s, want %s", got, want)
	}
	if got := rec.list(EventSkipped); got != "b skipped, c skipped" {
		t.Errorf("skip events: %s", got)
	}
}

// An http step runs only when every line into it was taken (plan 04,
// strict joins); otherwise it's skipped, and so are the steps after it.
func TestRun_JoinsNeedEachStep(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, `"c"`) }))
	t.Cleanup(srv.Close)
	p := program(t, srv.URL, `{
	  "nodes": [
	    {"id": "a", "kind": "transform", "expr": "input.a"},
	    {"id": "b", "kind": "transform", "expr": "input.b"},
	    {"id": "c", "kind": "http", "request": {"method": "GET", "url": "BASE/c"}},
	    {"id": "d", "kind": "transform", "expr": "'d'"}
	  ],
	  "edges": [
	    {"from": "a", "to": "c", "when": "nodes.a.body = 1"},
	    {"from": "b", "to": "c", "when": "nodes.b.body = 1"},
	    {"from": "c", "to": "d"}
	  ]
	}`)
	for input, want := range map[string]string{
		`{"a": 1, "b": 1}`: "a succeeded, b succeeded, c succeeded, d succeeded",
		`{"a": 1, "b": 3}`: "a succeeded, b succeeded, c skipped, d skipped",
		`{"a": 2, "b": 1}`: "a succeeded, b succeeded, c skipped, d skipped",
	} {
		res, rec := execute(t, testEngine(Options{}), p, input)
		if res.Status != StatusSucceeded || statuses(res) != want {
			t.Errorf("%s: run %s (%s), err %v; want %s", input, res.Status, statuses(res), res.Err, want)
		}
		// A skip cascades.
		if skipped := rec.list(EventSkipped); strings.HasSuffix(want, "d skipped") && skipped != "c skipped, d skipped" {
			t.Errorf("%s: skip events %s", input, skipped)
		}
	}
}

func TestRun_SeesOnlyAncestors(t *testing.T) {
	t.Parallel()
	// With one node at a time, b finishes before c starts. c still mustn't
	// see it: what an expression sees can't depend on timing.
	p := program(t, "", `{
	  "nodes": [
	    {"id": "a", "kind": "transform", "expr": "'a'"},
	    {"id": "b", "kind": "transform", "expr": "'b'"},
	    {"id": "c", "kind": "transform", "expr": "{ 'a': nodes.a.body, 'b_seen': $exists(nodes.b) }"}
	  ],
	  "edges": [{"from": "a", "to": "c"}],
	  "output": "nodes.c.body"
	}`)
	res, rec := execute(t, testEngine(Options{Concurrency: 1}), p, `{}`)
	if got := rec.list(EventStarted); got != "a started, b started, c started" {
		t.Fatalf("start order: %s", got)
	}
	if got, want := string(res.Output), `{"a":"a","b_seen":false}`; got != want {
		t.Errorf("output = %s, want %s", got, want)
	}
}

func TestRun_ReadsStatusAndHeaders(t *testing.T) {
	t.Parallel()
	srv := echo(t)
	p := program(t, srv.URL, `{
	  "nodes": [
	    {"id": "a", "kind": "http", "request": {"method": "GET", "url": "BASE/a"}},
	    {"id": "b", "kind": "http", "request": {"method": "PUT", "url": "BASE/b",
	      "headers": {"If-Match": "{{ nodes.a.headers.etag }}"}}}
	  ],
	  "edges": [{"from": "a", "to": "b", "when": "nodes.a.status = 200"}],
	  "output": "nodes.b.body.if_match"
	}`)
	res, _ := execute(t, testEngine(Options{}), p, `{}`)
	if got := string(res.Output); got != `"\"v1\""` {
		t.Errorf("output = %s (%v), want the etag sent back", got, res.Err)
	}
}

// A status a step lists as an output is its answer: the step succeeds, and
// only the edges from that output can be taken, each when its condition
// holds. A status it doesn't list still fails it, and the run.
func TestRun_BranchesOnOutputs(t *testing.T) {
	t.Parallel()
	mux := http.NewServeMux()
	mux.HandleFunc("GET /users/6", func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "<p>gone</p>", http.StatusNotFound) // not JSON, so the body reads as null
	})
	mux.HandleFunc("GET /users/7", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNotFound)
		fmt.Fprint(w, `{"error": "gone"}`)
	})
	mux.HandleFunc("GET /users/8", func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `{"id": "8"}`)
	})
	mux.HandleFunc("GET /users/9", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusConflict)
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close) // after the parallel subtests, unlike a defer
	p := program(t, srv.URL, `{
	  "nodes": [
	    {"id": "user", "kind": "http", "request": {"method": "GET", "url": "BASE/users/{{ input.id }}"},
	     "outputs": [{"status": 404}]},
	    {"id": "create", "kind": "transform", "expr": "{ 'status': nodes.user.status, 'error': nodes.user.body.error }"},
	    {"id": "found", "kind": "transform", "expr": "nodes.user.body.id"}
	  ],
	  "edges": [
	    {"from": "user", "to": "create", "on": 404, "when": "$exists(nodes.user.body.error)"},
	    {"from": "user", "to": "found"}
	  ],
	  "output": "{ 'create': nodes.create.body, 'found': nodes.found.body }"
	}`)
	tests := []struct {
		id, status, nodes, output string
	}{
		{"7", "succeeded", "user succeeded, create succeeded, found skipped", `{"create":{"status":404,"error":"gone"}}`},
		{"6", "succeeded", "user succeeded, create skipped, found skipped", `{}`},
		{"8", "succeeded", "user succeeded, create skipped, found succeeded", `{"found":"8"}`},
		{"9", "failed", "user failed, create cancelled, found cancelled", ``},
	}
	for _, tt := range tests {
		t.Run(tt.id, func(t *testing.T) {
			t.Parallel()
			res, _ := execute(t, testEngine(Options{}), p, `{"id": "`+tt.id+`"}`)
			if string(res.Status) != tt.status || statuses(res) != tt.nodes || string(res.Output) != tt.output {
				t.Errorf("run %s (%s), output %s, err %v; want %s (%s), output %s",
					res.Status, statuses(res), res.Output, res.Err, tt.status, tt.nodes, tt.output)
			}
		})
	}
}

// A condition that fails to evaluate fails the step it leaves from.
func TestRun_FailsOnAFailingCondition(t *testing.T) {
	t.Parallel()
	p := program(t, "", `{
	  "nodes": [{"id": "a", "kind": "transform", "expr": "1"}, {"id": "b", "kind": "transform", "expr": "2"}],
	  "edges": [{"from": "a", "to": "b", "when": "$number('x')"}]
	}`)
	res, _ := execute(t, testEngine(Options{}), p, `{}`)
	if res.Status != StatusFailed || statuses(res) != "a failed, b cancelled" || !strings.Contains(fmt.Sprint(res.Err), "edge to b: when:") {
		t.Errorf("run %s (%s): %v", res.Status, statuses(res), res.Err)
	}
}

// Retries come before outputs: a 503 that's still 503 on the last attempt
// goes to a 503 output.
func TestRun_RetriesBeforeAnOutput(t *testing.T) {
	t.Parallel()
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer srv.Close()
	p := program(t, srv.URL, `{
	  "nodes": [
	    {"id": "a", "kind": "http", "request": {"method": "GET", "url": "BASE/", "retry": {"attempts": 2}},
	     "outputs": [{"status": 503}]},
	    {"id": "fallback", "kind": "transform", "expr": "nodes.a.status"}
	  ],
	  "edges": [{"from": "a", "to": "fallback", "on": 503}],
	  "output": "nodes.fallback.body"
	}`)
	res, _ := execute(t, testEngine(Options{}), p, `{}`)
	if res.Status != StatusSucceeded || string(res.Output) != "503" || hits.Load() != 2 {
		t.Errorf("run %s, output %s after %d calls: %v; want 503 after 2", res.Status, res.Output, hits.Load(), res.Err)
	}
}

func TestRun_EscapesPlaceholdersInURLs(t *testing.T) {
	t.Parallel()
	srv := echo(t)
	p := program(t, srv.URL, `{
	  "nodes": [{"id": "a", "kind": "http", "request": {"method": "GET",
	    "url": "BASE/v1/users/{{ input.id }}/orders?filter={{ input.filter }}",
	    "query": {"tag": "{{ input.filter }}"}}}],
	  "output": "nodes.a.body"
	}`)
	tests := []struct {
		name, input, want string
	}{
		{"query values can't add parameters", `{"id": "7", "filter": "a&admin=1"}`, `{"if_match":"","path":"/v1/users/7/orders","query":"filter=a%26admin%3D1&tag=a%26admin%3D1"}`},
		{"spaces and delimiters are escaped", `{"id": "a b;c=d+e", "filter": "x y"}`, `{"if_match":"","path":"/v1/users/a%20b%3Bc%3Dd%2Be/orders","query":"filter=x+y&tag=x+y"}`},
		{"a dot inside a value is fine", `{"id": "v1.2..3", "filter": "../x"}`, `{"if_match":"","path":"/v1/users/v1.2..3/orders","query":"filter=..%2Fx&tag=..%2Fx"}`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			res, _ := execute(t, testEngine(Options{}), p, tt.input)
			if res.Status != StatusSucceeded {
				t.Fatalf("run %s: %v", res.Status, res.Err)
			}
			if got := string(res.Output); got != tt.want {
				t.Errorf("upstream saw %s\nwant %s", got, tt.want)
			}
		})
	}
	// Each of these would name a different resource once a server decodes
	// and normalises the path, so none is sent.
	for _, id := range []string{`""`, `"."`, `".."`, `"../admin"`, `"7/delete"`, `"..\\admin"`} {
		res, _ := execute(t, testEngine(Options{}), p, `{"id": `+id+`, "filter": "x"}`)
		if res.Status != StatusFailed || !strings.Contains(res.Err.Error(), "isn't one segment") {
			t.Errorf("id %s: run %s, %v; want it refused", id, res.Status, res.Err)
		}
	}
}

func TestRun_FailFastCancelsInFlightNodes(t *testing.T) {
	t.Parallel()
	slowCancelled := make(chan struct{})
	mux := http.NewServeMux()
	mux.HandleFunc("GET /fail", func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(20 * time.Millisecond) // let slow start first
		http.Error(w, "down", http.StatusInternalServerError)
	})
	mux.HandleFunc("GET /slow", func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-r.Context().Done():
			close(slowCancelled)
		case <-time.After(10 * time.Second):
		}
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()
	p := program(t, srv.URL, `{
	  "nodes": [
	    {"id": "fails", "kind": "http", "request": {"method": "GET", "url": "BASE/fail"}},
	    {"id": "slow", "kind": "http", "request": {"method": "GET", "url": "BASE/slow"}},
	    {"id": "after", "kind": "transform", "expr": "1"}
	  ],
	  "edges": [{"from": "fails", "to": "after"}]
	}`)
	start := time.Now()
	res, _ := execute(t, testEngine(Options{}), p, `{}`)
	if elapsed := time.Since(start); elapsed > 2*time.Second {
		t.Errorf("run took %v; the slow call wasn't cancelled", elapsed)
	}
	var ne *NodeError
	if res.Status != StatusFailed || !errors.As(res.Err, &ne) || ne.Node != "fails" || !strings.HasPrefix(res.Err.Error(), "node fails: ") {
		t.Errorf("run %s: %v; want failed by node fails", res.Status, res.Err)
	}
	if got, want := statuses(res), "fails failed, slow cancelled, after cancelled"; got != want {
		t.Errorf("nodes: %s, want %s", got, want)
	}
	var ue *upstream.Error
	if !errors.As(res.Nodes[0].Err, &ue) || ue.Status != http.StatusInternalServerError {
		t.Errorf("fails: %v, want an upstream 500", res.Nodes[0].Err)
	}
	if !errors.As(res.Err, &ue) {
		t.Errorf("the run's error %v doesn't unwrap to the node's", res.Err)
	}
	select {
	case <-slowCancelled:
	case <-time.After(time.Second):
		t.Error("the slow upstream never saw its request cancelled")
	}
}

func TestRun_RecoversPanickingNode(t *testing.T) {
	t.Parallel()
	// A nil client panics the moment an http node calls it.
	e := New(nil, Options{})
	p := program(t, "http://x.example", `{
	  "nodes": [{"id": "a", "kind": "http", "request": {"method": "GET", "url": "BASE/"}}]
	}`)
	res, _ := execute(t, e, p, `{}`)
	var pe *PanicError
	if res.Status != StatusFailed || !errors.As(res.Nodes[0].Err, &pe) || len(pe.Stack) == 0 {
		t.Errorf("run %s, node error %v; want a failure carrying the panic and its stack", res.Status, res.Nodes[0].Err)
	}
}

func TestRun_HonoursConcurrencyLimit(t *testing.T) {
	t.Parallel()
	var now, peak atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := now.Add(1)
		for {
			p := peak.Load()
			if n <= p || peak.CompareAndSwap(p, n) {
				break
			}
		}
		time.Sleep(20 * time.Millisecond)
		now.Add(-1)
		fmt.Fprint(w, `{}`)
	}))
	defer srv.Close()
	var nodes []string
	for i := range 12 {
		nodes = append(nodes, `{"id": "n`+string(rune('a'+i))+`", "kind": "http", "request": {"method": "GET", "url": "BASE/"}}`)
	}
	p := program(t, srv.URL, `{"nodes": [`+strings.Join(nodes, ",")+`]}`)
	res, _ := execute(t, testEngine(Options{Concurrency: 3}), p, `{}`)
	if res.Status != StatusSucceeded {
		t.Fatalf("run %s: %v", res.Status, res.Err)
	}
	if peak.Load() != 3 {
		t.Errorf("peak concurrency %d, want 3", peak.Load())
	}
}

func TestRun_StartsReadyNodesInDeclarationOrder(t *testing.T) {
	t.Parallel()
	p := program(t, "", `{
	  "nodes": [
	    {"id": "c", "kind": "transform", "expr": "1"},
	    {"id": "a", "kind": "transform", "expr": "1"},
	    {"id": "d", "kind": "transform", "expr": "1"},
	    {"id": "b", "kind": "transform", "expr": "1"}
	  ],
	  "edges": [{"from": "c", "to": "d"}]
	}`)
	for range 20 {
		_, rec := execute(t, testEngine(Options{Concurrency: 1}), p, `{}`)
		if got := rec.list(EventStarted); got != "c started, a started, d started, b started" {
			t.Fatalf("start order: %s", got)
		}
	}
}

func TestRun_TimesOut(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-r.Context().Done():
		case <-time.After(10 * time.Second):
		}
	}))
	defer srv.Close()
	p := program(t, srv.URL, `{
	  "nodes": [
	    {"id": "slow", "kind": "http", "request": {"method": "GET", "url": "BASE/"}},
	    {"id": "next", "kind": "transform", "expr": "1"}
	  ],
	  "edges": [{"from": "slow", "to": "next"}]
	}`)
	start := time.Now()
	res, _ := execute(t, testEngine(Options{RunTimeout: 100 * time.Millisecond}), p, `{}`)
	if elapsed := time.Since(start); elapsed > time.Second {
		t.Errorf("run took %v, want about 100ms", elapsed)
	}
	if res.Status != StatusFailed || !errors.Is(res.Err, ErrRunTimeout) {
		t.Errorf("run %s: %v; want failed by the timeout", res.Status, res.Err)
	}
	if got, want := statuses(res), "slow failed, next cancelled"; got != want {
		t.Errorf("nodes: %s, want %s", got, want)
	}
}

func TestRun_CallerCancels(t *testing.T) {
	t.Parallel()
	started := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(started)
		<-r.Context().Done()
	}))
	defer srv.Close()
	p := program(t, srv.URL, `{"nodes": [{"id": "a", "kind": "http", "request": {"method": "GET", "url": "BASE/"}}]}`)
	ctx, cancel := context.WithCancel(t.Context())
	go func() {
		<-started
		cancel()
	}()
	res, err := testEngine(Options{}).Run(ctx, p, "run-1", json.RawMessage(`{}`), nil)
	if err != nil {
		t.Fatal(err)
	}
	if res.Status != StatusCancelled || res.Nodes[0].Status != StatusCancelled {
		t.Errorf("run %s, node %s; want both cancelled", res.Status, res.Nodes[0].Status)
	}
}

func TestRun_RetriesWithIdempotencyKey(t *testing.T) {
	t.Parallel()
	keys := make(chan string, 5)
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		keys <- r.Header.Get("Idempotency-Key")
		if hits.Add(1) == 1 {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		fmt.Fprint(w, `{"id": "c-1"}`)
	}))
	defer srv.Close()
	p := program(t, srv.URL, `{
	  "nodes": [{"id": "crm", "kind": "http", "request": {"method": "POST", "url": "BASE/",
	    "body": "{}", "retry": {"attempts": 3, "idempotent": true}}}]
	}`)
	res, rec := execute(t, testEngine(Options{}), p, `{}`)
	if res.Status != StatusSucceeded || res.Nodes[0].Attempts != 2 {
		t.Fatalf("run %s after %d attempts: %v", res.Status, res.Nodes[0].Attempts, res.Err)
	}
	if got := <-keys + "," + <-keys; got != "run-1:crm,run-1:crm" || len(keys) > 0 {
		t.Errorf("Idempotency-Key per attempt: %q, want the same key twice", got)
	}
	if got := rec.list(); got != "crm started, crm retrying, crm succeeded" {
		t.Errorf("events: %s", got)
	}
}

// A run answers with the answer whose line it took: from a node joined to
// one answer, its result is the body; a node joined to several picks.
func TestRun_AnswersThroughTheLineTaken(t *testing.T) {
	t.Parallel()
	mux := http.NewServeMux()
	mux.HandleFunc("GET /users/7", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNotFound)
		fmt.Fprint(w, `{"error": "gone"}`)
	})
	mux.HandleFunc("GET /users/8", func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `{"id": "8"}`)
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	user := `{"id": "user", "kind": "http", "request": {"method": "GET", "url": "BASE/users/{{ input.id }}"}, "outputs": [{"status": 404}]}`
	// Each of user's outputs answers on its own: 2xx with what user got, and
	// 404, an error block, with the response's error body, which the runner
	// fills in (plan 12).
	direct := program(t, srv.URL, `{"nodes": [`+user+`],
	  "response": {"answers": [{"status": 200, "lines": [{"from": "user"}]}, {"status": 404, "lines": [{"from": "user", "on": 404}]}]}}`)
	// answered, a transform, takes either answer user gives, and respond
	// picks the status.
	picked := program(t, srv.URL, `{"nodes": [`+user+`, {"id": "answered", "kind": "transform", "expr": "nodes.user.status"},
	    {"id": "respond", "kind": "transform", "expr": "nodes.user.status = 404 ? { 'status': 404, 'body': { 'error': nodes.user.body.error } } : { 'status': 200, 'body': nodes.user.body }"}],
	  "edges": [{"from": "user", "to": "answered"}, {"from": "user", "to": "answered", "on": 404}, {"from": "answered", "to": "respond"}],
	  "response": {"answers": [{"status": 200, "lines": [{"from": "respond"}]}, {"status": 404, "lines": [{"from": "respond"}]}]}}`)
	// One transform per status, kept apart by user's outputs.
	apart := program(t, srv.URL, `{"nodes": [`+user+`,
	    {"id": "found", "kind": "transform", "expr": "{ 'id': nodes.user.body.id }"},
	    {"id": "gone", "kind": "transform", "expr": "{ 'error': 'no such user' }"}],
	  "edges": [{"from": "user", "to": "found"}, {"from": "user", "to": "gone", "on": 404}],
	  "response": {"answers": [{"status": 200, "lines": [{"from": "found"}]}, {"status": 404, "lines": [{"from": "gone"}]}]}}`)
	tests := []struct {
		name   string
		p      *Program
		id     string
		answer int
		output string
		errs   string // the node an error answer passes on
	}{
		{"direct 404", direct, "7", 404, "", "user"},
		{"direct 200", direct, "8", 200, `{"id": "8"}`, ""},
		{"picked 404", picked, "7", 404, `{"error":"gone"}`, ""},
		{"picked 200", picked, "8", 200, `{"id":"8"}`, ""},
		{"apart 404", apart, "7", 404, `{"error":"no such user"}`, ""},
		{"apart 200", apart, "8", 200, `{"id":"8"}`, ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			res, _ := execute(t, testEngine(Options{}), tt.p, `{"id": "`+tt.id+`"}`)
			if res.Status != StatusSucceeded || res.Answer != tt.answer || string(res.Output) != tt.output || res.ErrorFrom != tt.errs {
				t.Errorf("run %s answered %d %s from %q's error, err %v; want succeeded answering %d %s from %q's",
					res.Status, res.Answer, res.Output, res.ErrorFrom, res.Err, tt.answer, tt.output, tt.errs)
			}
		})
	}
}

// An error block is a status a node lists from 400 up (plan 12): joined
// straight to an answer, it passes the node's error on, for the response's
// error body to say. One under 400 answers with what the node got, as 2xx
// does.
func TestRun_AnErrorBlockIsFrom400Up(t *testing.T) {
	t.Parallel()
	mux := http.NewServeMux()
	for _, status := range []int{399, 400} {
		mux.HandleFunc(fmt.Sprintf("GET /%d", status), func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(status)
			fmt.Fprintf(w, `{"said": %d}`, status)
		})
	}
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	p := program(t, srv.URL, `{"nodes": [{"id": "a", "kind": "http", "request": {"method": "GET", "url": "BASE/{{ input.status }}"},
	    "outputs": [{"status": 399}, {"status": 400}]}],
	  "response": {"answers": [{"status": 200, "lines": [{"from": "a"}]}, {"status": 399, "lines": [{"from": "a", "on": 399}]}, {"status": 400, "lines": [{"from": "a", "on": 400}]}]}}`)
	for _, tt := range []struct {
		status, output, errs string
		answer               int
	}{
		{"399", `{"said": 399}`, "", 399},
		{"400", "", "a", 400},
	} {
		res, _ := execute(t, testEngine(Options{}), p, `{"status": "`+tt.status+`"}`)
		if res.Status != StatusSucceeded || res.Answer != tt.answer || string(res.Output) != tt.output || res.ErrorFrom != tt.errs {
			t.Errorf("%s: run %s answered %d %s from %q's error, err %v; want %d %s from %q's",
				tt.status, res.Status, res.Answer, res.Output, res.ErrorFrom, res.Err, tt.answer, tt.output, tt.errs)
		}
	}
}

// ErrorOf is the error an answer passes on, as the error body reads it: what
// went wrong, and, when the step got an answer, its status, its headers with
// names in lower case, and its body.
func TestErrorOf(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name, code, detail string
		n                  NodeResult
		want               string
	}{
		{
			"no answer", "upstream_timeout", "timed out",
			NodeResult{ID: "a"},
			`{"code":"upstream_timeout","detail":"timed out","node":"a"}`,
		},
		{
			"an answer", "upstream_failed", "a answered 404",
			NodeResult{ID: "a", HTTPStatus: 404, Header: http.Header{"X-Trace": {"t-1"}}, Body: json.RawMessage(`{"error": "gone"}`)},
			`{"code":"upstream_failed","detail":"a answered 404","node":"a","status":404,"headers":{"x-trace":"t-1"},"body":{"error":"gone"}}`,
		},
		{
			"an answer with no body", "upstream_failed", "a answered 404",
			NodeResult{ID: "a", HTTPStatus: 404},
			`{"code":"upstream_failed","detail":"a answered 404","node":"a","status":404,"headers":{},"body":null}`,
		},
	}
	for _, tt := range tests {
		if got, err := ErrorOf(tt.n, tt.code, tt.detail); err != nil || string(got) != tt.want {
			t.Errorf("%s: %s, %v; want %s", tt.name, got, err, tt.want)
		}
	}
}

// A transform's cases are its exits: the first case whose condition holds
// gives its status and body, which the steps after read as an http node's,
// and the run goes on down the lines from that case's exit, to a step or
// the answer of its status; a body left out is none. With none holding, it
// fails, and its Unhandled block takes that.
func TestRun_CasesAreExits(t *testing.T) {
	t.Parallel()
	p := program(t, "", `{"nodes": [{"id": "check", "kind": "transform", "switch": {
	    "cases": [
	      {"name": "bad_key", "when": "input.key >= 1 and input.key <= 2", "status": 400,
	       "body": "input.key = 1 ? { 'error': 'bad key' } : { 'error': 'worse key' }"},
	      {"when": "input.key = 3", "status": 204},
	      {"when": "input.key > 2", "status": 200, "body": "{ 'key': input.key }"}]}},
	    {"id": "after", "kind": "transform", "expr": "{ 'got': nodes.check.status, 'with': nodes.check.body }"},
	    {"id": "empty", "kind": "transform", "expr": "{ 'got': nodes.check.status, 'with': nodes.check.body }"}],
	  "edges": [{"from": "check", "to": "after", "on": 200}, {"from": "check", "to": "empty", "on": 204}],
	  "response": {"answers": [{"status": 200, "lines": [{"from": "after"}]}, {"status": 204, "lines": [{"from": "check", "on": 204}]}, {"status": 400, "lines": [{"from": "check", "on": 400}]}]}}`)
	for input, want := range map[string]string{
		`{"key": 1}`: `400 {"error":"bad key"} (check succeeded, after skipped, empty skipped)`,
		`{"key": 2}`: `400 {"error":"worse key"} (check succeeded, after skipped, empty skipped)`,
		`{"key": 3}`: `204  (check succeeded, after skipped, empty succeeded)`,
		`{"key": 9}`: `200 {"got":200,"with":{"key":9}} (check succeeded, after succeeded, empty skipped)`,
	} {
		res, _ := execute(t, testEngine(Options{}), p, input)
		if got := fmt.Sprintf("%d %s (%s)", res.Answer, string(res.Output), statuses(res)); res.Status != StatusSucceeded || got != want {
			t.Errorf("%s: run %s answered %s, err %v; want %s", input, res.Status, got, res.Err, want)
		}
	}
	// One case alone is an exit too, and its Unhandled takes none holding.
	one := program(t, "", `{"nodes": [{"id": "respond", "kind": "transform",
	    "switch": {"cases": [{"when": "input.id = 7", "status": 201, "body": "{ 'id': 7 }"}]}}],
	  "response": {"answers": [{"status": 201, "lines": [{"from": "respond", "on": 201}]}, {"status": 422, "lines": [{"from": "respond", "unhandled": true}]}]}}`)
	for input, want := range map[string]string{`{"id": 7}`: `201 {"id":7}`, `{"id": 8}`: `422 `} {
		res, _ := execute(t, testEngine(Options{}), one, input)
		if got := fmt.Sprintf("%d %s", res.Answer, string(res.Output)); res.Status != StatusSucceeded || got != want {
			t.Errorf("%s: run %s answered %s, err %v; want %s", input, res.Status, got, res.Err, want)
		}
	}
}

// A switch whose condition or body fails fails its node, saying which, and
// so does one none of whose cases holds.
func TestRun_SwitchFailures(t *testing.T) {
	t.Parallel()
	for when, want := range map[string]string{
		`"when": "$number('one')", "status": 400`:                 "node respond: case 1: when: ",
		`"when": "true", "status": 400, "body": "$number('one')"`: "node respond: case 1: body: ",
		`"when": "false", "status": 400`:                          "node respond: case 2: body: ",
		`"when": "false", "status": 401`:                          "node respond: no case holds",
	} {
		last := `{"when": "true", "status": 200, "body": "$number('two')"}`
		if strings.Contains(when, "401") {
			last = `{"when": "false", "status": 200}`
		}
		p := program(t, "", `{"nodes": [{"id": "respond", "kind": "transform", "switch": {
		    "cases": [{`+when+`}, `+last+`]}}]}`)
		res, _ := execute(t, testEngine(Options{}), p, `{}`)
		if res.Status != StatusFailed || res.Err == nil || !strings.HasPrefix(res.Err.Error(), want) {
			t.Errorf("%s: run %s, err %v; want failed with %q…", when, res.Status, res.Err, want)
		}
	}
}

// A picked answer's body can be left out, and its status is a whole number
// however the JSON writes it.
func TestRun_PicksAnAnswerWithoutABody(t *testing.T) {
	t.Parallel()
	p := program(t, "", `{"nodes": [{"id": "a", "kind": "transform", "expr": "{ 'status': input.code }"}],
	  "response": {"answers": [{"status": 200, "lines": [{"from": "a"}]}, {"status": 409, "lines": [{"from": "a"}]}]}}`)
	res, _ := execute(t, testEngine(Options{}), p, `{"code": 4.09e2}`)
	if res.Status != StatusSucceeded || res.Answer != 409 || res.Output != nil {
		t.Errorf("run %s answered %d %s, err %v; want succeeded answering 409 with no body", res.Status, res.Answer, res.Output, res.Err)
	}
}

// A revision saved with an output answers 200 with it, and one with neither
// an output nor a response answers nothing.
func TestRun_AnswersWithoutAResponse(t *testing.T) {
	t.Parallel()
	nodes := `"nodes": [{"id": "a", "kind": "transform", "expr": "{ 'id': 7 }"}]`
	for def, want := range map[string]string{
		`{` + nodes + `, "output": "nodes.a.body"}`: `200 {"id":7}`,
		`{` + nodes + `}`: `0 `,
		`{` + nodes + `, "response": {"answers": [{"status": 201, "lines": [{"from": "a"}]}]}}`: `201 {"id":7}`,
	} {
		res, _ := execute(t, testEngine(Options{}), program(t, "", def), `{}`)
		if got := fmt.Sprintf("%d %s", res.Answer, string(res.Output)); res.Status != StatusSucceeded || got != want {
			t.Errorf("%s: run %s answered %s, err %v; want %s", def, res.Status, got, res.Err, want)
		}
	}
}

// A run that takes no line into the response, or lines from two outputs,
// or whose transform picks no answer it's joined to, fails: the workflow's
// fault, not the caller's.
func TestRun_FailsWithoutAnAnswer(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `{"id": "8"}`)
	}))
	t.Cleanup(srv.Close)
	picks := func(expr string) string {
		return `{"nodes": [{"id": "a", "kind": "transform", "expr": "` + expr + `"}],
		  "response": {"answers": [{"status": 200, "lines": [{"from": "a"}]}, {"status": 404, "lines": [{"from": "a"}]}]}}`
	}
	const noStatus = "not an answer: a gave no whole number as its status"
	tests := []struct {
		name, def, want string
	}{
		{
			"its node answered another way", `{"nodes": [{"id": "user", "kind": "http", "request": {"method": "GET", "url": "BASE/"}, "outputs": [{"status": 404}]}],
		  "response": {"answers": [{"status": 404, "lines": [{"from": "user", "on": 404}]}]}}`,
			"no answer: no line into the response was taken",
		},
		{
			"its node was skipped", `{"nodes": [{"id": "a", "kind": "transform", "expr": "1"}, {"id": "b", "kind": "transform", "expr": "2"}],
		  "edges": [{"from": "a", "to": "b", "when": "false"}],
		  "response": {"answers": [{"status": 200, "lines": [{"from": "b"}]}]}}`,
			"no answer: no line into the response was taken",
		},
		{
			"it picked a status it isn't joined to", picks("{ 'status': 418, 'body': 1 }"),
			"not an answer: a gave the status 418, and it's joined to 200 or 404",
		},
		{"it picked no status", picks("{ 'body': 1 }"), noStatus},
		{"its status is null", picks("{ 'status': null }"), noStatus},
		{"its status isn't a number", picks("{ 'status': '404' }"), noStatus},
		{"its status isn't whole", picks("{ 'status': 404.5 }"), noStatus},
		{
			"it gave more than status and body", picks("{ 'status': 200, 'body': 1, 'headers': {}, 'x': 1 }"),
			`not an answer: a gave "headers", besides status and body`,
		},
		{"it gave no object", picks("[200]"), "not an answer: a gave no {status, body} object"},
		{"it gave null", picks("null"), "not an answer: a gave no {status, body} object"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			res, _ := execute(t, testEngine(Options{}), program(t, srv.URL, tt.def), `{}`)
			if res.Status != StatusFailed || res.Err == nil || res.Err.Error() != tt.want || res.Answer != 0 || res.Output != nil {
				t.Errorf("run %s answered %d %s, err %v; want failed with %q", res.Status, res.Answer, string(res.Output), res.Err, tt.want)
			}
		})
	}
}

// A run answers with the first answer, top to bottom, that one of its lines
// reached (plan 14), with that answer's first line reached. A transform
// that picks among answers reaches only the one it picked.
func TestRun_AnswersWithTheFirstAnswerReached(t *testing.T) {
	t.Parallel()
	both := func(first, second string) string {
		return `{"nodes": [{"id": "a", "kind": "transform", "expr": "1"}, {"id": "b", "kind": "transform", "expr": "2"}],
		  "response": {"answers": [` + first + `, ` + second + `]}}`
	}
	a200, b400 := `{"status": 200, "lines": [{"from": "a"}]}`, `{"status": 400, "lines": [{"from": "b"}]}`
	// b and c both fail into the 500, listed first, which answers from the
	// first of its lines reached, c's.
	failures := `{"nodes": [{"id": "a", "kind": "transform", "expr": "3"},
	    {"id": "b", "kind": "transform", "expr": "$number('b')"}, {"id": "c", "kind": "transform", "expr": "$number('c')"}],
	  "response": {"answers": [{"status": 500, "lines": [{"from": "c", "unhandled": true}, {"from": "b", "unhandled": true}]},
	    {"status": 200, "lines": [{"from": "a"}]}]}}`
	// t picks 404 of the 200 and 404 it's joined to; the 500 between them is
	// reached when u fails.
	picks := `{"nodes": [{"id": "t", "kind": "transform", "expr": "{ 'status': 404, 'body': 'gone' }"},
	    {"id": "u", "kind": "transform", "expr": "$number(input.n)"}],
	  "response": {"answers": [{"status": 200, "lines": [{"from": "t"}]}, {"status": 500, "lines": [{"from": "u", "unhandled": true}]},
	    {"status": 404, "lines": [{"from": "t"}]}]}}`
	tests := []struct {
		name, def, input string
		answer           int
		output, errs     string // errs: the node an error answer passes on
	}{
		{"200 listed first", both(a200, b400), `{}`, 200, "1", ""},
		{"400 listed first", both(b400, a200), `{}`, 400, "2", ""},
		{"failures first, from the first line reached", failures, `{}`, 500, "", "c"},
		{"a pick passes over the answers it didn't pick", picks, `{"n": 1}`, 404, `"gone"`, ""},
		{"an answer above the one picked wins", picks, `{"n": "x"}`, 500, "", "u"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			res, _ := execute(t, testEngine(Options{}), program(t, "", tt.def), tt.input)
			if res.Status != StatusSucceeded || res.Answer != tt.answer || string(res.Output) != tt.output || res.ErrorFrom != tt.errs {
				t.Errorf("run %s answered %d %s from %q's error, err %v; want %d %s from %q's",
					res.Status, res.Answer, res.Output, res.ErrorFrom, res.Err, tt.answer, tt.output, tt.errs)
			}
		})
	}
}

// Unhandled answers a run that gave no answer: its body is JSONata over
// the run as it stood, with the failure as error.
func TestProgram_Unhandled(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Trace", "t-1")
		fmt.Fprint(w, `{"id": "8"}`)
	}))
	t.Cleanup(srv.Close)
	p := program(t, srv.URL, `{"nodes": [{"id": "user", "kind": "http", "request": {"method": "GET", "url": "BASE/"}},
	    {"id": "broken", "kind": "transform", "expr": "$number('one')"}],
	  "edges": [{"from": "user", "to": "broken"}],
	  "response": {"answers": [{"status": 200, "lines": [{"from": "broken"}]}],
	    "errors": {"body": "{ 'error': error.code, 'at': error.node, 'user': nodes.user.body.id, 'trace': nodes.user.headers.'x-trace', 'input': input.id }"}}}`)
	res, _ := execute(t, testEngine(Options{}), p, `{"id": 3}`)
	failure := json.RawMessage(`{"code": "workflow_error", "detail": "node broken: expr: …", "node": "broken"}`)
	body, ok, err := p.ErrorBody(t.Context(), json.RawMessage(`{"id": 3}`), res.Nodes, failure)
	if !ok || err != nil || string(body) != `{"error":"workflow_error","at":"broken","user":"8","trace":"t-1","input":3}` {
		t.Errorf("Unhandled() = %s, %v, %v", body, ok, err)
	}
	// Without unhandled there's nothing to evaluate; a broken one says so.
	if _, ok, err := program(t, "", `{"nodes": []}`).ErrorBody(t.Context(), nil, nil, failure); ok || err != nil {
		t.Errorf("no unhandled: ok %v, err %v", ok, err)
	}
	q := program(t, "", `{"nodes": [{"id": "a", "kind": "transform", "expr": "1"}],
	  "response": {"answers": [{"status": 200, "lines": [{"from": "a"}]}], "errors": {"body": "$number(error.code)"}}}`)
	if _, ok, err := q.ErrorBody(t.Context(), nil, nil, failure); !ok || err == nil || !strings.HasPrefix(err.Error(), "error body: ") {
		t.Errorf("a broken unhandled: ok %v, err %v", ok, err)
	}
}

func TestRun_OutputFailures(t *testing.T) {
	t.Parallel()
	tests := []struct {
		output string
		want   error
	}{
		{"nodes.a.body.missing", transform.ErrNoValue},
		{"function() { 1 }", transform.ErrNotJSON},
	}
	for _, tt := range tests {
		p := program(t, "", `{"nodes": [{"id": "a", "kind": "transform", "expr": "{}"}], "output": "`+tt.output+`"}`)
		res, _ := execute(t, testEngine(Options{}), p, `{}`)
		if res.Status != StatusFailed || !errors.Is(res.Err, tt.want) {
			t.Errorf("output %q: run %s, %v; want failed with %v", tt.output, res.Status, res.Err, tt.want)
		}
	}
}

func TestRun_CapsTheDataDocument(t *testing.T) {
	t.Parallel()
	big := `"` + strings.Repeat("x", 9<<20) + `"`
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, big)
	}))
	defer srv.Close()
	p := program(t, srv.URL, `{
	  "nodes": [
	    {"id": "a", "kind": "http", "request": {"method": "GET", "url": "BASE/a"}},
	    {"id": "b", "kind": "http", "request": {"method": "GET", "url": "BASE/b"}},
	    {"id": "c", "kind": "transform", "expr": "1"}
	  ],
	  "edges": [{"from": "a", "to": "c"}, {"from": "b", "to": "c"}]
	}`)
	res, _ := execute(t, testEngine(Options{}), p, `{}`)
	if res.Status != StatusFailed || !strings.Contains(res.Err.Error(), "over the 16 MiB cap") {
		t.Errorf("run %s: %v; want c refused for its document size", res.Status, res.Err)
	}
}

func TestRun_RejectsInputThatIsntJSON(t *testing.T) {
	t.Parallel()
	p := program(t, "", `{"nodes": [{"id": "a", "kind": "transform", "expr": "1"}]}`)
	if _, err := testEngine(Options{}).Run(t.Context(), p, "run-1", json.RawMessage(`{`), nil); err == nil {
		t.Error("Run accepted input that isn't JSON")
	}
}

// Not parallel: it counts the process's goroutines.
func TestRun_LeavesNoGoroutinesBehind(t *testing.T) {
	srv := echo(t)
	p := program(t, srv.URL, specExample)
	before := runtime.NumGoroutine()
	for range 5 {
		// The spec example's server isn't running here, so user gets a 404
		// and the run fails fast: both paths end their goroutines.
		execute(t, testEngine(Options{}), p, `{"user_id": "u-42"}`)
		execute(t, testEngine(Options{}), program(t, "", `{"nodes": [{"id": "a", "kind": "transform", "expr": "1"}]}`), `{}`)
	}
	srv.CloseClientConnections()
	deadline := time.Now().Add(2 * time.Second)
	for runtime.NumGoroutine() > before && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if after := runtime.NumGoroutine(); after > before {
		t.Errorf("goroutines: %d before, %d after", before, after)
	}
}

func TestCompile_ReportsExpressionProblemsWithTheRest(t *testing.T) {
	t.Parallel()
	var d workflow.Definition
	if err := json.Unmarshal([]byte(`{
	  "nodes": [
	    {"id": "a", "kind": "http", "request": {"method": "GET", "url": "https://x.example/{{ input. }}",
	      "headers": {"X-Key": "{{ $( }}"}, "query": {"q/1": "{{ ) }}"}, "body": "{"}},
	    {"id": "B", "kind": "transform", "expr": "nodes.a.", "unhandled": {"body": "("}}
	  ],
	  "edges": [{"from": "a", "to": "B", "when": "=="}],
	  "output": "]"
	}`), &d); err != nil {
		t.Fatal(err)
	}
	_, err := Compile(&d, nil)
	var ps workflow.Problems
	if !errors.As(err, &ps) {
		t.Fatalf("Compile error = %v, want workflow.Problems", err)
	}
	var got []string
	for _, p := range ps {
		got = append(got, p.Pointer+" "+p.Code)
	}
	want := []string{
		"/nodes/1/id invalid_id",
		"/nodes/0/request/url invalid_expression",
		"/nodes/0/request/headers/X-Key invalid_expression",
		"/nodes/0/request/query/q~11 invalid_expression",
		"/nodes/0/request/body invalid_expression",
		"/nodes/1/expr invalid_expression",
		"/nodes/1/unhandled/body invalid_expression",
		"/edges/0/when invalid_expression",
		"/output invalid_expression",
	}
	if strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Errorf("problems:\n%s\nwant:\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
}

func TestCompile_ChecksJSONSchemas(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name, schemas, want string // want: "pointer code", or "" for no problems
	}{
		{"valid", `"input_schema": {"type": "object", "required": ["user_id"], "properties": {"user_id": {"type": "string"}}}`, ""},
		{"a ref inside the schema", `"input_schema": {"$defs": {"id": {"type": "string"}}, "properties": {"user_id": {"$ref": "#/$defs/id"}}}`, ""},
		{"not a schema", `"input_schema": {"type": 5}`, "/input_schema invalid_schema"},
		{"output too", `"output_schema": {"minimum": "zero"}`, "/output_schema invalid_schema"},
		{"an answer's too", `"response": {"answers": [{"status": 200, "lines": [{"from": "a"}], "schema": {"type": "object"}}, {"status": 404, "lines": [{"from": "a"}], "schema": {"type": 5}}]}`, "/response/answers/1/schema invalid_schema"},
		// The library's default loader reads local files; none may load.
		{"a ref to a local file", `"input_schema": {"$ref": "file:///etc/passwd"}`, "/input_schema invalid_schema"},
		{"a ref to a remote schema", `"input_schema": {"$ref": "https://example.com/schema.json"}`, "/input_schema invalid_schema"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			var d workflow.Definition
			if err := json.Unmarshal([]byte(`{"nodes": [{"id": "a", "kind": "transform", "expr": "1"}], `+tt.schemas+`}`), &d); err != nil {
				t.Fatal(err)
			}
			_, err := Compile(&d, nil)
			var got []string
			var ps workflow.Problems
			if errors.As(err, &ps) {
				for _, p := range ps {
					got = append(got, p.Pointer+" "+p.Code)
					if strings.Contains(p.Detail, "/Users/") || strings.Contains(p.Detail, "root:") {
						t.Errorf("detail leaks the server's files: %s", p.Detail)
					}
				}
			} else if err != nil {
				t.Fatal(err)
			}
			if strings.Join(got, ", ") != tt.want {
				t.Errorf("problems = %q, want %q", strings.Join(got, ", "), tt.want)
			}
		})
	}
}

func TestRun_EventsThatEndANodeCarryItsResult(t *testing.T) {
	t.Parallel()
	srv := echo(t)
	p := program(t, srv.URL, `{
	  "nodes": [
	    {"id": "a", "kind": "http", "request": {"method": "POST", "url": "BASE/v1/{{ input.id }}",
	      "headers": {"X-Trace": "t-{{ input.id }}"}, "body": "{ 'id': input.id }"}},
	    {"id": "b", "kind": "transform", "expr": "nodes.a.status"},
	    {"id": "c", "kind": "transform", "expr": "1"}
	  ],
	  "edges": [{"from": "a", "to": "b"}, {"from": "a", "to": "c", "when": "false"}]
	}`)
	_, rec := execute(t, testEngine(Options{}), p, `{"id": "7"}`)
	ends := map[string]*NodeResult{}
	for _, e := range rec.events {
		switch e.Kind {
		case EventStarted, EventRetrying:
			if e.Result != nil {
				t.Errorf("%s %s carries a result", e.Node, e.Kind)
			}
		default:
			if e.Result == nil || e.Result.ID != e.Node || string(e.Result.Status) != string(e.Kind) {
				t.Errorf("%s %s: result %+v", e.Node, e.Kind, e.Result)
			}
			ends[e.Node] = e.Result
		}
	}
	a := ends["a"]
	if a == nil || a.Request == nil {
		t.Fatalf("a's result lacks the request it sent: %+v", a)
	}
	if a.Request.Method != "POST" || a.Request.URL != srv.URL+"/v1/7" || a.Request.Header.Get("X-Trace") != "t-7" || string(a.Request.Body) != `{"id":"7"}` {
		t.Errorf("sent request = %+v, body %s", a.Request, a.Request.Body)
	}
	if b := ends["b"]; b == nil || string(b.Body) != "200" || b.Request != nil {
		t.Errorf("transform b = %+v", b)
	}
	if c := ends["c"]; c == nil || c.Status != StatusSkipped {
		t.Errorf("skipped c = %+v", c)
	}
}

func TestProgram_CheckInput(t *testing.T) {
	t.Parallel()
	p := program(t, "", `{
	  "nodes": [{"id": "a", "kind": "transform", "expr": "1"}],
	  "input_schema": {"type": "object", "required": ["user_id"],
	    "properties": {"user_id": {"type": "string"}, "limit": {"type": "integer", "maximum": 10}}}
	}`)
	tests := []struct {
		input, want string // each problem as "pointer code: detail", sorted
	}{
		{`{"user_id": "u-1"}`, ""},
		{`{"user_id": "u-1", "limit": 99}`, "/limit invalid_input: maximum: got 99, want 10"},
		{`{"user_id": 7, "limit": 1.5}`, "/limit invalid_input: got number, want integer | /user_id invalid_input: got number, want string"},
		{`{}`, " invalid_input: missing property 'user_id'"},
		{`[`, " invalid_json: the input isn't JSON"},
	}
	for _, tt := range tests {
		var got []string
		for _, p := range p.CheckInput(json.RawMessage(tt.input)) {
			got = append(got, p.Pointer+" "+p.Code+": "+p.Detail)
		}
		slices.Sort(got)
		if g := strings.Join(got, " | "); g != tt.want {
			t.Errorf("CheckInput(%s) = %q, want %q", tt.input, g, tt.want)
		}
	}
	if ps := program(t, "", `{"nodes": []}`).CheckInput(json.RawMessage(`"anything"`)); ps != nil {
		t.Errorf("without an input_schema: %v", ps)
	}
}

// A test checks the body against the schema its answer promises (plan 18).
func TestProgram_CheckAnswer(t *testing.T) {
	t.Parallel()
	p := program(t, "", `{
	  "nodes": [{"id": "a", "kind": "transform", "expr": "1"}],
	  "response": {"answers": [
	    {"status": 200, "lines": [{"from": "a"}],
	     "schema": {"type": "object", "required": ["tier"], "properties": {"tier": {"type": "string"}}}},
	    {"status": 404, "lines": [{"from": "a"}]}
	  ]}
	}`)
	tests := []struct {
		status int
		body   string
		want   string // each problem as "pointer code: detail", sorted
	}{
		{200, `{"tier": "gold"}`, ""},
		{200, `{"tier": 7}`, "/tier invalid_body: got number, want string"},
		{200, ``, " invalid_body: got null, want object"},
		{200, `[`, " invalid_json: the body isn't JSON"},
		{404, `"anything"`, ""}, // no schema
		{502, `"anything"`, ""}, // no such answer
	}
	for _, tt := range tests {
		var got []string
		for _, p := range p.CheckAnswer(tt.status, json.RawMessage(tt.body)) {
			got = append(got, p.Pointer+" "+p.Code+": "+p.Detail)
		}
		slices.Sort(got)
		if g := strings.Join(got, " | "); g != tt.want {
			t.Errorf("CheckAnswer(%d, %s) = %q, want %q", tt.status, tt.body, g, tt.want)
		}
	}
	if ps := program(t, "", `{"nodes": []}`).CheckAnswer(200, json.RawMessage(`1`)); ps != nil {
		t.Errorf("without a response: %v", ps)
	}
}
