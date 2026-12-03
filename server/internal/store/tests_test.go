package store_test

import (
	"encoding/json"
	"errors"
	"slices"
	"testing"

	"github.com/Beasr1/conduit/server/internal/store"
	"github.com/Beasr1/conduit/server/internal/store/storetest"
)

func fields(name string) store.TestFields {
	return store.TestFields{
		Name:   name,
		Input:  json.RawMessage(`{"customer_id":"1001"}`),
		Checks: []store.Check{{Path: "status", Is: "equals", Value: json.RawMessage(`200`)}},
	}
}

func addTest(t *testing.T, w store.Workflow, name string) store.Test {
	t.Helper()
	made, err := db.CreateTest(t.Context(), w.ID, fields(name), person)
	if err != nil {
		t.Fatal(err)
	}
	return made
}

func names(tests []store.Test) []string {
	var out []string
	for _, t := range tests {
		out = append(out, t.Name)
	}
	return out
}

// suiteRun runs w's whole suite on revision 1, each test ending as
// statuses says, by name, and returns how it ended.
func suiteRun(t *testing.T, w store.Workflow, statuses map[string]string) store.SuiteRun {
	t.Helper()
	ctx := t.Context()
	run, tests, err := db.StartSuiteRun(ctx, w.ID, 1, "", person)
	if err != nil {
		t.Fatal(err)
	}
	ended := "passed"
	for k, test := range tests {
		status := statuses[test.Name]
		if status != "passed" {
			ended = "failed"
		}
		if err := db.SaveTestResult(ctx, run.ID, k, store.TestResult{TestID: test.ID, Test: test.Fields(), Status: status}); err != nil {
			t.Fatal(err)
		}
	}
	if run, err = db.FinishSuiteRun(ctx, run.ID, ended); err != nil {
		t.Fatal(err)
	}
	return run
}

// A test is kept beside its workflow, in the order it was added, and a
// change that changes nothing leaves it as it was (plan 18).
func TestTests_AddedChangedAndListed(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	w := create(t)
	a := addTest(t, w, "known customer")
	b := addTest(t, w, "unknown customer")
	if a.WorkflowID != w.ID || a.Provenance != person || a.ArchivedAt != nil || !a.UpdatedAt.Equal(a.CreatedAt) ||
		string(a.Input) != `{"customer_id": "1001"}` || len(a.Checks) != 1 || a.Checks[0].Is != "equals" {
		t.Errorf("added %+v", a)
	}
	listed, err := db.Tests(ctx, w.ID, false)
	if err != nil || !slices.Equal(names(listed), []string{"known customer", "unknown customer"}) {
		t.Fatalf("Tests() = %v, %v", names(listed), err)
	}

	same, err := db.UpdateTest(ctx, w.ID, a.ID, store.TestFields{
		Name: a.Name, Input: json.RawMessage(`{ "customer_id" : "1001" }`), Checks: a.Checks,
	}, store.Provenance{Actor: "someone else"})
	if err != nil || !same.UpdatedAt.Equal(a.UpdatedAt) || same.Provenance != person {
		t.Errorf("UpdateTest(as it was) = %+v, %v; want it unchanged", same, err)
	}
	f := fields("known customer, gold")
	f.Checks = append(f.Checks, store.Check{Expr: `body.tier = "gold"`})
	changed, err := db.UpdateTest(ctx, w.ID, a.ID, f, person)
	if err != nil || changed.Name != f.Name || len(changed.Checks) != 2 || !changed.UpdatedAt.After(a.UpdatedAt) {
		t.Errorf("UpdateTest() = %+v, %v", changed, err)
	}

	if _, err := db.CreateTest(ctx, w.ID, fields(b.Name), person); !errors.Is(err, store.ErrConflict) || errors.Is(err, store.ErrArchivedName) {
		t.Errorf("CreateTest(a name taken) = %v; want ErrConflict", err)
	}
	if _, err := db.UpdateTest(ctx, w.ID, a.ID, fields(b.Name), person); !errors.Is(err, store.ErrConflict) {
		t.Errorf("UpdateTest(to a name taken) = %v; want ErrConflict", err)
	}
	if _, err := db.UpdateTest(ctx, create(t).ID, a.ID, f, person); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("UpdateTest(of another workflow) = %v; want ErrNotFound", err)
	}
	if _, err := db.CreateTest(ctx, "no-such-workflow", fields("x"), person); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("CreateTest(no workflow) = %v; want ErrNotFound", err)
	}
}

// An archived test leaves the suite, keeping its name, and comes back
// changed, so a suite run before doesn't count for it.
func TestTests_ArchivedAndRestored(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	w := create(t)
	a := addTest(t, w, "known customer")
	archived, err := db.ArchiveTest(ctx, w.ID, a.ID, person)
	if err != nil || archived.ArchivedAt == nil || archived.ArchivedBy == nil || *archived.ArchivedBy != person {
		t.Fatalf("ArchiveTest() = %+v, %v", archived, err)
	}
	again, err := db.ArchiveTest(ctx, w.ID, a.ID, store.Provenance{Actor: "someone else"})
	if err != nil || !again.ArchivedAt.Equal(*archived.ArchivedAt) {
		t.Errorf("ArchiveTest(archived) = %+v, %v; want it as it was", again, err)
	}
	if in, err := db.Tests(ctx, w.ID, false); err != nil || len(in) != 0 {
		t.Errorf("Tests(in use) = %v, %v; want none", names(in), err)
	}
	if out, err := db.Tests(ctx, w.ID, true); err != nil || !slices.Equal(names(out), []string{a.Name}) {
		t.Errorf("Tests(archived) = %v, %v", names(out), err)
	}
	if _, err := db.UpdateTest(ctx, w.ID, a.ID, fields("other"), person); !errors.Is(err, store.ErrArchived) {
		t.Errorf("UpdateTest(archived) = %v; want ErrArchived", err)
	}
	if _, err := db.CreateTest(ctx, w.ID, fields(a.Name), person); !errors.Is(err, store.ErrArchivedName) {
		t.Errorf("CreateTest(an archived test's name) = %v; want ErrArchivedName", err)
	}
	if _, _, err := db.StartSuiteRun(ctx, w.ID, 1, a.ID, person); !errors.Is(err, store.ErrArchived) {
		t.Errorf("StartSuiteRun(an archived test) = %v; want ErrArchived", err)
	}

	restored, err := db.RestoreTest(ctx, w.ID, a.ID, person)
	if err != nil || restored.ArchivedAt != nil || restored.ArchivedBy != nil || !restored.UpdatedAt.After(a.UpdatedAt) {
		t.Errorf("RestoreTest() = %+v, %v", restored, err)
	}
	if again, err := db.RestoreTest(ctx, w.ID, a.ID, person); err != nil || !again.UpdatedAt.Equal(restored.UpdatedAt) {
		t.Errorf("RestoreTest(in use) = %+v, %v; want it as it was", again, err)
	}
}

// An archived workflow's tests are read-only, and it has no suite runs.
func TestTests_OfAnArchivedWorkflowStayAsTheyAre(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	w := create(t)
	a := addTest(t, w, "known customer")
	if _, err := db.ArchiveWorkflow(ctx, w.ID, person); err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		name string
		do   func() error
	}{
		{"CreateTest", func() error { _, err := db.CreateTest(ctx, w.ID, fields("new"), person); return err }},
		{"UpdateTest", func() error { _, err := db.UpdateTest(ctx, w.ID, a.ID, fields("new"), person); return err }},
		{"ArchiveTest", func() error { _, err := db.ArchiveTest(ctx, w.ID, a.ID, person); return err }},
		{"RestoreTest", func() error { _, err := db.RestoreTest(ctx, w.ID, a.ID, person); return err }},
		{"StartSuiteRun", func() error { _, _, err := db.StartSuiteRun(ctx, w.ID, 1, "", person); return err }},
	} {
		if err := c.do(); !errors.Is(err, store.ErrArchived) {
			t.Errorf("%s = %v; want ErrArchived", c.name, err)
		}
	}
}

// A suite run runs the tests in use, in their order, keeps each result
// with a copy of the test as it ran, and counts them as they end.
func TestSuiteRuns_KeepEachResult(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	w := create(t)
	if _, _, err := db.StartSuiteRun(ctx, w.ID, 1, "", person); !errors.Is(err, store.ErrNoTests) {
		t.Errorf("StartSuiteRun(no tests) = %v; want ErrNoTests", err)
	}
	a := addTest(t, w, "known customer")
	b := addTest(t, w, "unknown customer")
	gone := addTest(t, w, "archived")
	if _, err := db.ArchiveTest(ctx, w.ID, gone.ID, person); err != nil {
		t.Fatal(err)
	}
	if _, _, err := db.StartSuiteRun(ctx, w.ID, 9, "", person); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("StartSuiteRun(no such revision) = %v; want ErrNotFound", err)
	}

	run, tests, err := db.StartSuiteRun(ctx, w.ID, 1, "", person)
	if err != nil || run.Status != "running" || !run.Whole || run.Total != 2 || run.Passed+run.Failed != 0 ||
		run.Provenance != person || run.EndedAt != nil || !slices.Equal(names(tests), []string{a.Name, b.Name}) {
		t.Fatalf("StartSuiteRun() = %+v, %v, %v", run, names(tests), err)
	}
	r, err := db.StartRun(ctx, store.NewRun{WorkflowID: w.ID, Revision: 1, Trigger: "test", TraceID: traceID, Input: a.Input})
	if err != nil {
		t.Fatal(err)
	}
	passed := store.TestResult{TestID: a.ID, Test: a.Fields(), Status: "passed", RunID: r.ID, Outcome: store.TestOutcome{
		Answer: &store.TestAnswer{Status: 200, Headers: map[string]string{"content-type": "application/json"}, Body: json.RawMessage(`{"tier":"gold"}`)},
		MS:     42, Checks: []store.CheckResult{{Passed: true, Found: json.RawMessage(`200`)}},
	}}
	if err := db.SaveTestResult(ctx, run.ID, 0, passed); err != nil {
		t.Fatal(err)
	}
	// The test changes after it ran; the result keeps it as it ran.
	if _, err := db.UpdateTest(ctx, w.ID, a.ID, fields("renamed"), person); err != nil {
		t.Fatal(err)
	}
	notRun := store.TestResult{TestID: b.ID, Test: b.Fields(), Status: "not_run", Outcome: store.TestOutcome{Detail: "busy"}}
	if err := db.SaveTestResult(ctx, run.ID, 1, notRun); err != nil {
		t.Fatal(err)
	}
	ended, err := db.FinishSuiteRun(ctx, run.ID, "failed")
	if err != nil || ended.Status != "failed" || ended.Passed != 1 || ended.Failed != 1 || ended.EndedAt == nil {
		t.Errorf("FinishSuiteRun() = %+v, %v", ended, err)
	}
	if _, err := db.FinishSuiteRun(ctx, run.ID, "passed"); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("FinishSuiteRun(ended) = %v; want ErrNotFound", err)
	}

	got, err := db.SuiteRun(ctx, w.ID, run.ID)
	if err != nil || len(got.Results) != 2 {
		t.Fatalf("SuiteRun() = %+v, %v", got, err)
	}
	if g := got.Results[0]; g.Test.Name != "known customer" || g.RunID != r.ID || g.Status != "passed" ||
		g.Outcome.Answer == nil || g.Outcome.Answer.Status != 200 || g.Outcome.MS != 42 || string(g.Outcome.Checks[0].Found) != "200" {
		t.Errorf("first result = %+v", g)
	}
	if g := got.Results[1]; g.RunID != "" || g.Status != "not_run" || g.Outcome.Detail != "busy" || g.Outcome.Answer != nil {
		t.Errorf("second result = %+v", g)
	}
	if _, err := db.SuiteRun(ctx, create(t).ID, run.ID); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("SuiteRun(of another workflow) = %v; want ErrNotFound", err)
	}

	alone, tests, err := db.StartSuiteRun(ctx, w.ID, 1, b.ID, person)
	if err != nil || alone.Whole || alone.Total != 1 || !slices.Equal(names(tests), []string{b.Name}) {
		t.Errorf("StartSuiteRun(one test) = %+v, %v, %v", alone, names(tests), err)
	}
	listed, err := db.SuiteRuns(ctx, w.ID, 1, 10)
	if err != nil || len(listed) != 2 || listed[0].ID != alone.ID || listed[1].ID != run.ID || listed[1].Results != nil {
		t.Errorf("SuiteRuns() = %+v, %v; want newest first, without results", listed, err)
	}
	if listed, err := db.SuiteRuns(ctx, w.ID, 2, 10); err != nil || len(listed) != 0 {
		t.Errorf("SuiteRuns(revision 2) = %+v, %v; want none", listed, err)
	}
	if listed, err := db.SuiteRuns(ctx, w.ID, 0, 1); err != nil || len(listed) != 1 {
		t.Errorf("SuiteRuns(limit 1) = %+v, %v", listed, err)
	}
}

// Not parallel: it marks every suite run still running in the database.
func TestMarkSuitesInterrupted(t *testing.T) {
	ctx := t.Context()
	w := create(t)
	addTest(t, w, "known customer")
	run, _, err := db.StartSuiteRun(ctx, w.ID, 1, "", person)
	if err != nil {
		t.Fatal(err)
	}
	if n, err := db.MarkSuitesInterrupted(ctx); err != nil || n < 1 {
		t.Fatalf("MarkSuitesInterrupted() = %d, %v", n, err)
	}
	got, err := db.SuiteRun(ctx, w.ID, run.ID)
	if err != nil || got.Status != "interrupted" || got.EndedAt == nil {
		t.Errorf("interrupted suite run = %+v, %v", got, err)
	}
	if n, err := db.MarkSuitesInterrupted(ctx); err != nil || n != 0 {
		t.Errorf("second MarkSuitesInterrupted() = %d, %v; want 0", n, err)
	}
}

// Publish needs the revision's latest run of the whole suite to have
// passed every test in use, as each stands now. A workflow with none
// publishes as before.
func TestPublish_NeedsTheSuitePassed(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	publish := func(w store.Workflow) error {
		_, err := db.Publish(ctx, w.ID, 1, person, storetest.NoCheck)
		return err
	}
	refused := func(w store.Workflow) *store.TestsNotPassedError {
		t.Helper()
		var e *store.TestsNotPassedError
		if err := publish(w); !errors.As(err, &e) {
			t.Fatalf("Publish() = %v; want a TestsNotPassedError", err)
		}
		return e
	}

	if err := publish(create(t)); err != nil {
		t.Errorf("Publish(no tests) = %v", err)
	}

	w := create(t)
	a := addTest(t, w, "known customer")
	b := addTest(t, w, "unknown customer")
	if e := refused(w); e.Ran || e.Revision != 1 {
		t.Errorf("never ran: %+v", e)
	}

	run, _, err := db.StartSuiteRun(ctx, w.ID, 1, "", person)
	if err != nil {
		t.Fatal(err)
	}
	if e := refused(w); !e.Ran || !e.Running {
		t.Errorf("running: %+v", e)
	}
	if _, err := db.FinishSuiteRun(ctx, run.ID, "interrupted"); err != nil {
		t.Fatal(err)
	}
	// Interrupted before it ran either, so neither counts.
	if e := refused(w); !e.Ran || e.Running || !slices.Equal(e.Changed, []string{a.Name, b.Name}) {
		t.Errorf("interrupted: %+v", e)
	}

	suiteRun(t, w, map[string]string{a.Name: "passed", b.Name: "failed"})
	if e := refused(w); !slices.Equal(e.Failed, []string{b.Name}) || len(e.Changed) != 0 {
		t.Errorf("one failed: %+v", e)
	}

	suiteRun(t, w, map[string]string{a.Name: "passed", b.Name: "passed"})
	// One test alone doesn't count, passed or not.
	alone, tests, err := db.StartSuiteRun(ctx, w.ID, 1, b.ID, person)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.SaveTestResult(ctx, alone.ID, 0, store.TestResult{TestID: b.ID, Test: tests[0].Fields(), Status: "failed"}); err != nil {
		t.Fatal(err)
	}
	if _, err := db.FinishSuiteRun(ctx, alone.ID, "failed"); err != nil {
		t.Fatal(err)
	}
	if err := publish(w); err != nil {
		t.Fatalf("Publish(the suite passed) = %v", err)
	}

	c := addTest(t, w, "new customer")
	if _, err := db.UpdateTest(ctx, w.ID, a.ID, fields("known customer, changed"), person); err != nil {
		t.Fatal(err)
	}
	if e := refused(w); !slices.Equal(e.Changed, []string{"known customer, changed", c.Name}) || len(e.Failed) != 0 {
		t.Errorf("changed since: %+v", e)
	}
	// Archived, they're no longer the suite's.
	for _, gone := range []store.Test{a, c} {
		if _, err := db.ArchiveTest(ctx, w.ID, gone.ID, person); err != nil {
			t.Fatal(err)
		}
	}
	if err := publish(w); err != nil {
		t.Errorf("Publish(the changed tests archived) = %v", err)
	}
	if _, err := db.RestoreTest(ctx, w.ID, a.ID, person); err != nil {
		t.Fatal(err)
	}
	if e := refused(w); !slices.Equal(e.Changed, []string{"known customer, changed"}) {
		t.Errorf("restored since: %+v", e)
	}
}
