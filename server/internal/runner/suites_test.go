package runner

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/Beasr1/conduit/server/internal/store"
	"github.com/Beasr1/conduit/server/internal/upstream"
)

// answerAsServed stands in for the HTTP layer's Answerer: an answer as it
// is, and input the schema refuses as 400.
func answerAsServed(_ context.Context, out Outcome, err error) Answer {
	if err != nil {
		return Answer{Status: http.StatusBadRequest, Header: http.Header{"Content-Type": {"application/problem+json"}}, Body: json.RawMessage(`{"code":"invalid_input"}`)}
	}
	return Answer{Status: out.Answer, Header: http.Header{"Content-Type": {"application/json"}}, Body: out.Output}
}

const profileDef = `{
  "nodes": [
    {"id": "user", "kind": "http", "request": {"method": "GET", "url": "BASE/users/{{ input.user_id }}"},
     "outputs": [{"status": 404}]},
    {"id": "greet", "kind": "transform", "expr": "{'greeting': 'Hello, ' & nodes.user.body.name, 'id': nodes.user.body.id}"}
  ],
  "edges": [{"from": "user", "to": "greet"}],
  "response": {"answers": [
    {"status": 200, "lines": [{"from": "greet"}],
     "schema": {"type": "object", "required": ["id"], "properties": {"id": {"type": "string"}}}},
    {"status": 404, "lines": [{"from": "user", "on": 404}]}
  ]},
  "input_schema": {"type": "object", "required": ["user_id"], "properties": {"user_id": {"type": "string"}}},
  "masked_input": [{"field": "user_id", "mask": {"end": 4}}]
}`

// profileUpstream knows an Emirates ID, and user 2, whose id is a number.
func profileUpstream(t *testing.T) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/users/784199012345671":
			fmt.Fprint(w, `{"id": "784199012345671", "name": "Ada"}`)
		case "/users/2":
			fmt.Fprint(w, `{"id": 2, "name": "Bo"}`)
		default:
			http.Error(w, `{"error": "no such user"}`, http.StatusNotFound)
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

func testOf(t *testing.T, w store.Workflow, name, input string, checks ...store.Check) store.Test {
	t.Helper()
	made, err := db.CreateTest(t.Context(), w.ID, store.TestFields{Name: name, Input: json.RawMessage(input), Checks: checks}, store.Provenance{Actor: "token"})
	if err != nil {
		t.Fatal(err)
	}
	return made
}

// suiteEnded is a suite run once it has ended.
func suiteEnded(t *testing.T, w store.Workflow, id string) store.SuiteRun {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for {
		run, err := db.SuiteRun(t.Context(), w.ID, id)
		if err != nil {
			t.Fatal(err)
		}
		if run.Status != "running" {
			return run
		}
		if time.Now().After(deadline) {
			t.Fatalf("suite run %s still running: %+v", id, run)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

// Each test runs as /serve would run it, a real run with the trigger test,
// and its checks look at the answer its caller would get, with what each
// found kept masked as the run is (plan 18).
func TestSuite_RunsEachTestAndChecksItsAnswer(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	r := newRunner(t, Options{})
	w := saveWorkflow(t, profileUpstream(t).URL, profileDef)
	testOf(t, w, "known user", `{"user_id": "784199012345671"}`,
		row("status", "equals", `200`), row("body.greeting", "equals", `"Hello, Ada"`),
		row("body.id", "equals", `"784199012345671"`), row("headers.content-type", "contains", `"json"`),
		row("ms", "below", `10000`))
	testOf(t, w, "unknown user", `{"user_id": "1"}`, row("status", "equals", `404`))
	testOf(t, w, "expects too much", `{"user_id": "784199012345671"}`, row("status", "equals", `201`))
	testOf(t, w, "no user id", `{}`, row("status", "equals", `400`))
	testOf(t, w, "id as a number", `{"user_id": "2"}`, row("status", "equals", `200`))

	started, err := r.StartSuite(ctx, w.ID, 1, "", store.Provenance{Actor: "token"}, answerAsServed)
	if err != nil || started.Status != "running" || started.Total != 5 {
		t.Fatalf("StartSuite() = %+v, %v", started, err)
	}
	run := suiteEnded(t, w, started.ID)
	if run.Status != "failed" || run.Passed != 3 || run.Failed != 2 || len(run.Results) != 5 {
		t.Fatalf("suite run = %+v", run)
	}
	known, unknown, tooMuch, noID, number := run.Results[0], run.Results[1], run.Results[2], run.Results[3], run.Results[4]

	if known.Status != "passed" || known.RunID == "" || known.Outcome.Answer.Status != 200 || len(known.Outcome.Checks) != 5 {
		t.Errorf("known user = %+v", known)
	}
	// The ID is kept masked wherever the result keeps it; its run read it
	// as it came.
	if f := string(known.Outcome.Checks[2].Found); f != `"***********5671"` {
		t.Errorf("found id = %s; want it masked", f)
	}
	if b := string(known.Outcome.Answer.Body); strings.Contains(b, "784199012345671") || !strings.Contains(b, "Hello, Ada") {
		t.Errorf("kept answer = %s; want the id masked", b)
	}
	if known.Outcome.Answer.Headers["content-type"] != "application/json" {
		t.Errorf("kept answer = %+v", known.Outcome.Answer)
	}
	rec, err := db.Run(ctx, known.RunID)
	if err != nil || rec.Trigger != "test" || rec.Revision != 1 || strings.Contains(string(rec.Input), "784199012345671") {
		t.Errorf("known user's run = %+v, %v; want a test run, its input masked", rec, err)
	}

	if unknown.Status != "passed" || unknown.Outcome.Answer.Status != 404 {
		t.Errorf("unknown user = %+v", unknown)
	}
	if tooMuch.Status != "failed" || tooMuch.Outcome.Checks[0].Passed || string(tooMuch.Outcome.Checks[0].Found) != "200" {
		t.Errorf("expects too much = %+v; want it failed, found 200", tooMuch)
	}
	if noID.Status != "passed" || noID.RunID != "" || noID.Outcome.Answer.Status != 400 {
		t.Errorf("no user id = %+v; want 400 and no run", noID)
	}
	if number.Status != "failed" || !number.Outcome.Checks[0].Passed || len(number.Outcome.Schema) != 1 || number.Outcome.Schema[0].Pointer != "/id" {
		t.Errorf("id as a number = %+v; want it failing its answer's schema at /id", number)
	}
}

// One test runs alone, as when writing it, and a revision with problems
// runs none of its tests.
func TestSuite_OneTestAndARevisionWithProblems(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	r := newRunner(t, Options{})
	w := saveWorkflow(t, profileUpstream(t).URL, profileDef)
	testOf(t, w, "unknown user", `{"user_id": "1"}`, row("status", "equals", `404`))
	alone := testOf(t, w, "known user", `{"user_id": "784199012345671"}`, row("status", "equals", `200`))
	started, err := r.StartSuite(ctx, w.ID, 1, alone.ID, store.Provenance{Actor: "token"}, answerAsServed)
	if err != nil {
		t.Fatal(err)
	}
	if run := suiteEnded(t, w, started.ID); run.Whole || run.Status != "passed" || len(run.Results) != 1 || run.Results[0].TestID != alone.ID {
		t.Errorf("one test = %+v", run)
	}

	broken, _, err := db.CreateWorkflow(ctx, slug(t), "broken", json.RawMessage(`{"nodes": [{"id": "a", "kind": "transform", "expr": "("}]}`), store.Provenance{Actor: "token"})
	if err != nil {
		t.Fatal(err)
	}
	testOf(t, broken, "anything", `{}`, row("status", "equals", `200`))
	started, err = r.StartSuite(ctx, broken.ID, 1, "", store.Provenance{Actor: "token"}, answerAsServed)
	if err != nil {
		t.Fatal(err)
	}
	run := suiteEnded(t, broken, started.ID)
	if res := run.Results[0]; run.Status != "failed" || res.Status != "not_run" || res.RunID != "" || !strings.Contains(res.Outcome.Detail, "has problems") {
		t.Errorf("a revision with problems = %+v", run)
	}

	none := saveWorkflow(t, "", `{"nodes": []}`)
	if _, err := r.StartSuite(ctx, none.ID, 1, "", store.Provenance{Actor: "token"}, answerAsServed); !errors.Is(err, store.ErrNoTests) {
		t.Errorf("StartSuite(no tests) = %v; want store.ErrNoTests", err)
	}
}

// A check saved past the API's checks, or one that fails as it's
// evaluated, fails its test, saying why.
func TestSuite_ChecksThatCantBeEvaluated(t *testing.T) {
	t.Parallel()
	r := newRunner(t, Options{})
	w := saveWorkflow(t, profileUpstream(t).URL, profileDef)
	testOf(t, w, "bad checks", `{"user_id": "1"}`,
		row("nothing", "equals", `1`), store.Check{Expr: `$number("abc")`}, row("status", "equals", `404`))
	started, err := r.StartSuite(t.Context(), w.ID, 1, "", store.Provenance{Actor: "token"}, answerAsServed)
	if err != nil {
		t.Fatal(err)
	}
	res := suiteEnded(t, w, started.ID).Results[0]
	if c := res.Outcome.Checks; res.Status != "failed" || len(c) != 3 ||
		c[0].Passed || !strings.Contains(c[0].Detail, "starts with") || c[1].Passed || c[1].Detail == "" || !c[2].Passed {
		t.Errorf("bad checks = %+v", res)
	}
}

// A workflow with its share of the runs in progress runs none of its tests
// until one ends (plan 06).
func TestSuite_WorkflowBusy(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	release := make(chan struct{})
	reached := make(chan struct{}, 1)
	slow := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		reached <- struct{}{}
		select {
		case <-release:
		case <-r.Context().Done():
		}
	}))
	t.Cleanup(slow.Close)
	r := newRunner(t, Options{MaxRuns: 4}) // a share of 1
	w := saveWorkflow(t, slow.URL, `{"nodes": [{"id": "wait", "kind": "http", "request": {"method": "GET", "url": "BASE/"}}],
	  "response": {"answers": [{"status": 200, "lines": [{"from": "wait"}]}]}}`)
	testOf(t, w, "anything", `{}`, row("status", "equals", `200`))
	if _, err := r.Start(ctx, w.ID, 1, nil); err != nil {
		t.Fatal(err)
	}
	<-reached
	started, err := r.StartSuite(ctx, w.ID, 1, "", store.Provenance{Actor: "token"}, answerAsServed)
	if err != nil {
		t.Fatal(err)
	}
	res := suiteEnded(t, w, started.ID).Results[0]
	close(release)
	if res.Status != "not_run" || !strings.Contains(res.Outcome.Detail, "quarter") {
		t.Errorf("a test of a busy workflow = %+v", res)
	}
}

// Stop cancels the test running and runs no more; the suite run is
// interrupted, and Wait waits for it to be recorded.
func TestSuite_InterruptedByStop(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	release := make(chan struct{})
	reached := make(chan struct{}, 1)
	slow := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		reached <- struct{}{}
		select {
		case <-release:
		case <-r.Context().Done():
		}
	}))
	t.Cleanup(func() { close(release); slow.Close() })
	// Stopped and waited for here, so not newRunner's.
	r := New(db, upstream.New(upstream.Options{AllowPrivateNetworks: true}), slog.New(slog.DiscardHandler), Options{})
	w := saveWorkflow(t, slow.URL, `{"nodes": [{"id": "wait", "kind": "http", "request": {"method": "GET", "url": "BASE/"}}],
	  "response": {"answers": [{"status": 200, "lines": [{"from": "wait"}]}]}}`)
	testOf(t, w, "first", `{}`, row("status", "equals", `200`))
	testOf(t, w, "second", `{}`, row("status", "equals", `200`))
	started, err := r.StartSuite(ctx, w.ID, 1, "", store.Provenance{Actor: "token"}, answerAsServed)
	if err != nil {
		t.Fatal(err)
	}
	<-reached
	r.Stop()
	wctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	if err := r.Wait(wctx); err != nil {
		t.Fatal(err)
	}
	run, err := db.SuiteRun(ctx, w.ID, started.ID)
	if err != nil || run.Status != "interrupted" || len(run.Results) != 2 || run.Results[1].Status != "not_run" {
		t.Errorf("suite run = %+v, %v; want it interrupted, the second test not run", run, err)
	}
	if _, err := r.StartSuite(ctx, w.ID, 1, "", store.Provenance{Actor: "token"}, answerAsServed); !errors.Is(err, ErrBusy) {
		t.Errorf("StartSuite() after Stop = %v; want ErrBusy", err)
	}
}
