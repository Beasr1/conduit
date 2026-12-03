package runner

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/Beasr1/conduit/server/internal/store"
	"github.com/Beasr1/conduit/server/internal/trace"
)

// Suite runs (plan 18): a workflow's tests run on one of its revisions,
// one after another, each as /serve would run it: a real run, recorded
// with the trigger test and masked as every run is, whose answer, as its
// caller would get it, is checked.

// Answer is what a run answers its caller, as /serve sends it.
type Answer struct {
	Status int
	Header http.Header
	Body   json.RawMessage // empty: none
}

// Answerer is what /serve sends for a run's outcome, or, with err, for the
// run not beginning, as when its input doesn't match the input schema. The
// HTTP layer, which answers /serve, has one.
type Answerer func(ctx context.Context, out Outcome, err error) Answer

// StartSuite runs a workflow's tests on a revision in the background, by
// p, every test in use or the one testID names, and returns the suite run
// as recorded: running. Stop interrupts it, and Wait waits for it to be
// recorded. The store's errors are as for store.StartSuiteRun; ErrBusy:
// the server is shutting down.
func (r *Runner) StartSuite(ctx context.Context, workflowID string, revision int, testID string, p store.Provenance, answer Answerer) (store.SuiteRun, error) {
	// Under mu, which Stop takes, so once Stop returns no suite run starts.
	r.mu.Lock()
	if r.stopping.Err() != nil {
		r.mu.Unlock()
		return store.SuiteRun{}, ErrBusy
	}
	r.suites.Add(1)
	r.mu.Unlock()
	run, tests, err := r.store.StartSuiteRun(ctx, workflowID, revision, testID, p)
	if err != nil {
		r.suites.Done()
		return store.SuiteRun{}, err
	}
	go func() {
		defer r.suites.Done()
		r.suite(context.WithoutCancel(ctx), run, tests, answer)
	}()
	return run, nil
}

// suite runs each test of a suite run, recording each result as it ends,
// then how the suite run ended.
func (r *Runner) suite(ctx context.Context, run store.SuiteRun, tests []store.Test, answer Answerer) {
	status := "passed"
	for k, t := range tests {
		res := r.test(ctx, run, t, answer)
		if res.Status != "passed" {
			status = "failed"
		}
		wctx, cancel := context.WithTimeout(ctx, writeTimeout)
		err := r.store.SaveTestResult(wctx, run.ID, k, res)
		cancel()
		if err != nil {
			r.log.ErrorContext(ctx, "record a test's result", "suite_run", run.ID, "test", t.ID, "err", err)
		}
	}
	if r.stopping.Err() != nil {
		status = "interrupted"
	}
	wctx, cancel := context.WithTimeout(ctx, writeTimeout)
	defer cancel()
	if _, err := r.store.FinishSuiteRun(wctx, run.ID, status); err != nil {
		r.log.ErrorContext(ctx, "record a suite run's end", "suite_run", run.ID, "err", err)
	}
}

// test runs one test of a suite run, as /serve would run its input on the
// suite run's revision, and checks what it answered.
func (r *Runner) test(ctx context.Context, sr store.SuiteRun, t store.Test, answer Answerer) store.TestResult {
	res := store.TestResult{TestID: t.ID, Test: t.Fields(), Status: "not_run"}
	if r.stopping.Err() != nil {
		res.Outcome.Detail = "the server shut down before it ran"
		return res
	}
	start := time.Now()
	out, pr, err := r.testRun(ctx, sr.WorkflowID, sr.Revision, t.Input)
	ms := int(time.Since(start).Milliseconds())
	var invalid *InvalidError
	var input *InputError
	switch {
	case errors.As(err, &invalid):
		res.Outcome.Detail = fmt.Sprintf("revision %d has problems, so it can't run", invalid.Revision)
		return res
	case errors.Is(err, ErrWorkflowBusy):
		res.Outcome.Detail = "the workflow had a quarter of the server's runs in progress, the most one workflow may have"
		return res
	case errors.Is(err, ErrBusy):
		res.Outcome.Detail = "too many runs were in progress, or the server was shutting down"
		return res
	case err != nil && !errors.As(err, &input):
		r.log.ErrorContext(ctx, "run a test", "suite_run", sr.ID, "test", t.ID, "err", err)
		res.Outcome.Detail = "something went wrong on our side"
		return res
	}
	// A refused input has no run, and nothing marked met.
	m := newMasker(nil)
	if pr != nil {
		res.RunID, m = out.Run.ID, pr.mask
	}
	a := answer(ctx, out, err)
	res.Status = "passed"
	doc, docErr := answerDoc(a, ms)
	for _, c := range t.Checks {
		var cr store.CheckResult
		compiled, p := compileCheck(c)
		switch {
		case p != nil: // checked when saved, so only if the checks have changed since
			cr.Detail = p.Detail
		case docErr != nil:
			cr.Detail = docErr.Error()
		default:
			cr = compiled.evaluate(ctx, doc)
		}
		if !cr.Passed {
			res.Status = "failed"
		}
		cr.Found, cr.Detail = m.json(cr.Found), m.text(cr.Detail)
		res.Outcome.Checks = append(res.Outcome.Checks, cr)
	}
	if pr != nil {
		for _, p := range pr.p.CheckAnswer(a.Status, a.Body) {
			p.Detail = m.text(p.Detail)
			res.Outcome.Schema = append(res.Outcome.Schema, p)
			res.Status = "failed"
		}
	}
	headers := headersOf(a.Header)
	for name, v := range headers {
		headers[name] = m.text(v)
	}
	res.Outcome.Answer = &store.TestAnswer{Status: a.Status, Headers: headers, Body: m.json(a.Body)}
	res.Outcome.MS = ms
	return res
}

// testRun runs a revision of a workflow with input, as Serve runs the
// published one, in a trace of its own and recorded with the trigger test,
// and returns how it ended, and the run as prepared, once it was.
func (r *Runner) testRun(ctx context.Context, workflowID string, revision int, input json.RawMessage) (Outcome, *prepared, error) {
	ctx = trace.With(ctx, trace.New())
	input = orNull(input)
	pr, err := r.prepare(ctx, workflowID, revision, input)
	if err != nil {
		return Outcome{}, nil, err
	}
	run, err := r.begin(ctx, store.NewRun{WorkflowID: workflowID, Revision: revision, Trigger: "test", Input: input}, pr)
	if err != nil {
		return Outcome{}, nil, err
	}
	// Only its suite run waits on it, so Stop cancels it, as an editor run.
	runCtx, cancel := context.WithCancelCause(pr.bind(ctx))
	defer cancel(nil)
	stopped := context.AfterFunc(r.stopping, func() { cancel(ErrStopped) })
	defer stopped()
	return r.execute(runCtx, r.served, pr, run), pr, nil
}
