package httpapi

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net/http"
	"unicode/utf8"

	"github.com/Beasr1/conduit/server/internal/httpapi/gen"
	"github.com/Beasr1/conduit/server/internal/runner"
	"github.com/Beasr1/conduit/server/internal/store"
	"github.com/Beasr1/conduit/server/internal/workflow"
)

// Tests (plan 18): QA's tests of a workflow, beside it, and suite runs of
// them on a revision, each test answered as /serve answers.

// maxTestInput is a test's input at most, as a sample input.
const maxTestInput = 64 << 10

func (a *api) ListTests(ctx context.Context, req gen.ListTestsRequestObject) (gen.ListTestsResponseObject, error) {
	if _, err := a.store.Workflow(ctx, req.ID); err != nil {
		return nil, err
	}
	tests, err := a.store.Tests(ctx, req.ID, req.Params.Archived)
	if err != nil {
		return nil, err
	}
	out := gen.ListTests200JSONResponse{Tests: make([]gen.Test, 0, len(tests))}
	for _, t := range tests {
		out.Tests = append(out.Tests, testOut(t))
	}
	return out, nil
}

func (a *api) CreateTest(ctx context.Context, req gen.CreateTestRequestObject) (gen.CreateTestResponseObject, error) {
	f, err := testIn(*req.Body)
	if err != nil {
		return nil, err
	}
	t, err := a.store.CreateTest(ctx, req.ID, f, provenance(ctx))
	if err != nil {
		return nil, testNameTaken(err)
	}
	return gen.CreateTest201JSONResponse(testOut(t)), nil
}

func (a *api) UpdateTest(ctx context.Context, req gen.UpdateTestRequestObject) (gen.UpdateTestResponseObject, error) {
	f, err := testIn(*req.Body)
	if err != nil {
		return nil, err
	}
	t, err := a.store.UpdateTest(ctx, req.ID, req.Test, f, provenance(ctx))
	if err != nil {
		return nil, noTest(testNameTaken(err))
	}
	return gen.UpdateTest200JSONResponse(testOut(t)), nil
}

func (a *api) ArchiveTest(ctx context.Context, req gen.ArchiveTestRequestObject) (gen.ArchiveTestResponseObject, error) {
	t, err := a.store.ArchiveTest(ctx, req.ID, req.Test, provenance(ctx))
	if err != nil {
		return nil, noTest(err)
	}
	return gen.ArchiveTest200JSONResponse(testOut(t)), nil
}

func (a *api) RestoreTest(ctx context.Context, req gen.RestoreTestRequestObject) (gen.RestoreTestResponseObject, error) {
	t, err := a.store.RestoreTest(ctx, req.ID, req.Test, provenance(ctx))
	if err != nil {
		return nil, noTest(err)
	}
	return gen.RestoreTest200JSONResponse(testOut(t)), nil
}

func (a *api) StartSuiteRun(ctx context.Context, req gen.StartSuiteRunRequestObject) (gen.StartSuiteRunResponseObject, error) {
	run, err := a.runner.StartSuite(ctx, req.ID, req.Body.Revision, req.Body.Test, provenance(ctx), a.testAnswer)
	switch {
	case errors.Is(err, store.ErrNoTests):
		return nil, &problem{status: http.StatusUnprocessableEntity, code: "no_tests", detail: "The workflow has no tests in use. Add one first."}
	case errors.Is(err, store.ErrNotFound):
		return nil, &problem{status: http.StatusNotFound, code: "not_found", detail: "There's no such workflow, revision or test."}
	case err != nil:
		return nil, refusal(ctx, err)
	}
	return gen.StartSuiteRun202JSONResponse(suiteRunOut(run)), nil
}

func (a *api) ListSuiteRuns(ctx context.Context, req gen.ListSuiteRunsRequestObject) (gen.ListSuiteRunsResponseObject, error) {
	if _, err := a.store.Workflow(ctx, req.ID); err != nil {
		return nil, err
	}
	limit := req.Params.Limit
	if limit == 0 {
		limit = 20
	}
	runs, err := a.store.SuiteRuns(ctx, req.ID, req.Params.Revision, limit)
	if err != nil {
		return nil, err
	}
	out := gen.ListSuiteRuns200JSONResponse{SuiteRuns: make([]gen.SuiteRunSummary, 0, len(runs))}
	for _, r := range runs {
		s := suiteRunOut(r)
		out.SuiteRuns = append(out.SuiteRuns, gen.SuiteRunSummary{
			ID: s.ID, WorkflowID: s.WorkflowID, Revision: s.Revision, Whole: s.Whole,
			Status: gen.SuiteRunSummaryStatus(s.Status), Total: s.Total, Passed: s.Passed, Failed: s.Failed,
			Provenance: s.Provenance, StartedAt: s.StartedAt, EndedAt: s.EndedAt,
		})
	}
	return out, nil
}

func (a *api) GetSuiteRun(ctx context.Context, req gen.GetSuiteRunRequestObject) (gen.GetSuiteRunResponseObject, error) {
	run, err := a.store.SuiteRun(ctx, req.ID, req.Run)
	if errors.Is(err, store.ErrNotFound) {
		return nil, &problem{status: http.StatusNotFound, code: "not_found", detail: "The workflow has no such suite run."}
	}
	if err != nil {
		return nil, err
	}
	return gen.GetSuiteRun200JSONResponse(suiteRunOut(run)), nil
}

// testAnswer is what /serve would have sent for a test's run, or for err,
// why it didn't begin: made as ServeWorkflow makes it, and written as its
// answer is written, so a test checks just what a caller would get.
func (a *api) testAnswer(ctx context.Context, out runner.Outcome, err error) runner.Answer {
	var resp gen.ServeWorkflowResponseObject
	if err != nil {
		err = refusal(ctx, err)
	} else {
		resp, err = servedOutcome(out)
	}
	var rec recorder
	if err == nil {
		err = resp.VisitServeWorkflowResponse(&rec)
	}
	if err != nil {
		var p *problem
		if !errors.As(err, &p) {
			a.log.ErrorContext(ctx, "answer a test", "run", out.Run.ID, "err", err)
			p = &problem{status: http.StatusInternalServerError, code: "internal_error", detail: "Something went wrong on our side."}
		}
		rec = recorder{}
		writeProblem(&rec, p)
	}
	return runner.Answer{Status: rec.status, Header: rec.header, Body: bytes.TrimSpace(rec.body.Bytes())}
}

// recorder keeps what an answer writes, for a test rather than a caller.
type recorder struct {
	header http.Header
	status int
	body   bytes.Buffer
}

func (r *recorder) Header() http.Header {
	if r.header == nil {
		r.header = http.Header{}
	}
	return r.header
}

func (r *recorder) WriteHeader(status int) { r.status = status }

func (r *recorder) Write(b []byte) (int, error) {
	if r.status == 0 {
		r.status = http.StatusOK
	}
	return r.body.Write(b)
}

// testIn is a test as it's sent, checked: a name of 1 to 200 characters,
// an input within maxTestInput, and checks that compile. Every problem is
// answered at once, 422.
func testIn(f gen.TestFields) (store.TestFields, error) {
	out := store.TestFields{Name: f.Name, Input: f.Input, Checks: make([]store.Check, 0, len(f.Checks))}
	if len(out.Input) == 0 {
		out.Input = []byte("null")
	}
	for _, c := range f.Checks {
		out.Checks = append(out.Checks, store.Check{Path: c.Path, Is: string(c.Is), Value: c.Value, Expr: c.Expr})
	}
	var ps []workflow.Problem
	if n := utf8.RuneCountInString(f.Name); n < 1 || n > 200 {
		ps = append(ps, workflow.Problem{Pointer: "/name", Code: "invalid_name", Detail: "a name is 1 to 200 characters"})
	}
	if len(out.Input) > maxTestInput {
		ps = append(ps, workflow.Problem{Pointer: "/input", Code: "too_large", Detail: fmt.Sprintf("an input is at most %d KiB", maxTestInput>>10)})
	}
	ps = append(ps, runner.CheckProblems(out.Checks)...)
	if len(ps) > 0 {
		return store.TestFields{}, &problem{
			status: http.StatusUnprocessableEntity, code: "invalid_request",
			detail: "The test has problems; nothing was saved.", errors: problemErrors(ps),
		}
	}
	return out, nil
}

func testNameTaken(err error) error {
	switch {
	case errors.Is(err, store.ErrArchivedName):
		return &problem{status: http.StatusConflict, code: "archived_name", detail: "An archived test of this workflow has that name. Restore it, or pick another."}
	case errors.Is(err, store.ErrConflict):
		return &problem{status: http.StatusConflict, code: "conflict", detail: "Another test of this workflow has that name."}
	}
	return err
}

func noTest(err error) error {
	if errors.Is(err, store.ErrNotFound) {
		return &problem{status: http.StatusNotFound, code: "not_found", detail: "The workflow has no such test."}
	}
	return err
}

// testsNotPassed answers a publish refused for the workflow's tests, each
// test that holds it up named in errors.
func testsNotPassed(e *store.TestsNotPassedError) error {
	p := &problem{status: http.StatusUnprocessableEntity, code: "tests_not_passed", errors: []gen.ProblemError{}}
	switch {
	case !e.Ran:
		p.detail = fmt.Sprintf("The suite hasn't run on revision %d. Run it, and publish once it passes.", e.Revision)
	case e.Running:
		p.detail = fmt.Sprintf("The suite is still running on revision %d. Publish once it has passed.", e.Revision)
	default:
		p.detail = fmt.Sprintf("The suite's latest run on revision %d didn't pass every test as it stands now. Run it again, and publish once it passes.", e.Revision)
	}
	for _, name := range e.Failed {
		p.errors = append(p.errors, gen.ProblemError{Code: "test_failed", Detail: name})
	}
	for _, name := range e.Changed {
		p.errors = append(p.errors, gen.ProblemError{Code: "test_changed", Detail: name})
	}
	return p
}

// testOut, like workflowOut, sends times in UTC.
func testOut(t store.Test) gen.Test {
	out := gen.Test{
		ID: t.ID, Name: t.Name, Input: t.Input, Checks: checksOut(t.Checks),
		Provenance: provenanceOut(t.Provenance), CreatedAt: t.CreatedAt.UTC(), UpdatedAt: t.UpdatedAt.UTC(),
	}
	if t.ArchivedAt != nil {
		out.ArchivedAt = t.ArchivedAt.UTC()
	}
	if t.ArchivedBy != nil {
		by := provenanceOut(*t.ArchivedBy)
		out.ArchivedBy = &by
	}
	return out
}

func checksOut(cs []store.Check) []gen.Check {
	out := make([]gen.Check, 0, len(cs))
	for _, c := range cs {
		out = append(out, gen.Check{Path: c.Path, Is: gen.CheckIs(c.Is), Value: c.Value, Expr: c.Expr})
	}
	return out
}

func suiteRunOut(r store.SuiteRun) gen.SuiteRun {
	out := gen.SuiteRun{
		ID: r.ID, WorkflowID: r.WorkflowID, Revision: r.Revision, Whole: r.Whole,
		Status: gen.SuiteRunStatus(r.Status), Total: r.Total, Passed: r.Passed, Failed: r.Failed,
		Provenance: provenanceOut(r.Provenance), StartedAt: r.StartedAt.UTC(),
		Results: make([]gen.TestResult, 0, len(r.Results)),
	}
	if r.EndedAt != nil {
		out.EndedAt = r.EndedAt.UTC()
	}
	for _, res := range r.Results {
		o := res.Outcome
		g := gen.TestResult{
			TestID: res.TestID, Status: gen.TestResultStatus(res.Status), RunID: res.RunID,
			Test: gen.TestFields{Name: res.Test.Name, Input: res.Test.Input, Checks: checksOut(res.Test.Checks)},
			Ms:   o.MS, Detail: o.Detail, Checks: make([]gen.CheckResult, 0, len(o.Checks)),
		}
		if o.Answer != nil {
			g.Answer = gen.TestAnswer{Status: o.Answer.Status, Headers: o.Answer.Headers, Body: o.Answer.Body}
		}
		for _, c := range o.Checks {
			g.Checks = append(g.Checks, gen.CheckResult{Passed: c.Passed, Found: c.Found, Detail: c.Detail})
		}
		if len(o.Schema) > 0 {
			g.Schema = problemErrors(o.Schema)
		}
		out.Results = append(out.Results, g)
	}
	return out
}
