package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/Beasr1/conduit/server/internal/workflow"
)

// Tests (plan 18): QA's tests of a workflow, kept beside it rather than in
// a revision, so the same tests run on any revision. A suite run runs them
// on one revision and keeps each result, with a copy of the test as it
// ran. A test is archived, never deleted, and a suite run is kept for good.

// ErrNoTests is a suite run of a workflow with no tests in use.
var ErrNoTests = errors.New("the workflow has no tests in use")

// TestFields is what a test is: a name, the input a caller sends, and the
// checks on the answer. A suite run keeps a copy of it as it ran.
type TestFields struct {
	Name   string          `json:"name"`
	Input  json.RawMessage `json:"input"`
	Checks []Check         `json:"checks"`
}

// Check is a check on a test's answer: a row, a path, a matcher and a
// value, or JSONata in Expr. The runner evaluates it.
type Check struct {
	Path  string          `json:"path,omitempty"`
	Is    string          `json:"is,omitempty"`
	Value json.RawMessage `json:"value,omitempty"`
	Expr  string          `json:"expr,omitempty"`
}

// Test is a test of a workflow, as it stands.
type Test struct {
	ID         string          `db:"id"`
	WorkflowID string          `db:"workflow_id"`
	Name       string          `db:"name"`
	Input      json.RawMessage `db:"input"`
	Checks     []Check         `db:"checks"`
	Provenance Provenance      `db:"provenance"` // who changed it last
	CreatedAt  time.Time       `db:"created_at"`
	UpdatedAt  time.Time       `db:"updated_at"` // its last change, a restore too
	ArchivedAt *time.Time      `db:"archived_at"`
	ArchivedBy *Provenance     `db:"archived_by"`
}

// Fields is what t is, as a suite run keeps it.
func (t Test) Fields() TestFields {
	return TestFields{Name: t.Name, Input: t.Input, Checks: t.Checks}
}

// SuiteRun is a run of a workflow's tests on one of its revisions.
type SuiteRun struct {
	ID         string     `db:"id"`
	WorkflowID string     `db:"workflow_id"`
	Revision   int        `db:"revision"`
	Whole      bool       `db:"whole"` // the whole suite, not one test alone
	Total      int        `db:"total"`
	Passed     int        `db:"passed"`
	Failed     int        `db:"failed"` // or not run
	Status     string     `db:"status"` // running, passed, failed or interrupted
	Provenance Provenance `db:"provenance"`
	StartedAt  time.Time  `db:"started_at"`
	EndedAt    *time.Time `db:"ended_at"`
	// Results is each test's, in the order they ran: only from SuiteRun.
	Results []TestResult `db:"-"`
}

// TestResult is how one test of a suite run went.
type TestResult struct {
	TestID  string      `db:"test_id"`
	Test    TestFields  `db:"test"`
	Status  string      `db:"status"` // passed, failed or not_run
	RunID   string      `db:"run_id"` // empty when no run began
	Outcome TestOutcome `db:"outcome"`
}

// TestOutcome is what a test got, masked as its run is (plan 17).
type TestOutcome struct {
	Answer *TestAnswer        `json:"answer,omitempty"`
	MS     int                `json:"ms,omitempty"`
	Checks []CheckResult      `json:"checks"`
	Schema []workflow.Problem `json:"schema,omitempty"` // how the body fails its answer's schema
	Detail string             `json:"detail,omitempty"` // why it didn't run
}

// TestAnswer is what a test's run answered, as /serve sends it.
type TestAnswer struct {
	Status  int               `json:"status"`
	Headers map[string]string `json:"headers"`
	Body    json.RawMessage   `json:"body,omitempty"`
}

// CheckResult is how one check went: whether it held, and what was at its
// path, if anything; or why it couldn't be evaluated.
type CheckResult struct {
	Passed bool            `json:"passed"`
	Found  json.RawMessage `json:"found,omitempty"`
	Detail string          `json:"detail,omitempty"`
}

// TestsNotPassedError is a publish refused for the workflow's tests: the
// revision's latest run of the whole suite didn't pass every test in use,
// as each stands now, or there's none.
type TestsNotPassedError struct {
	Revision int
	Ran      bool     // there's a run of the whole suite on the revision
	Running  bool     // and it's still going
	Failed   []string // the tests in use that didn't pass in it, by name
	Changed  []string // those added, changed or restored since it started
}

func (e *TestsNotPassedError) Error() string {
	switch {
	case !e.Ran:
		return fmt.Sprintf("the suite hasn't run on revision %d", e.Revision)
	case e.Running:
		return fmt.Sprintf("the suite is still running on revision %d", e.Revision)
	}
	return fmt.Sprintf("the suite didn't pass on revision %d: failed %s; changed since %s",
		e.Revision, strings.Join(e.Failed, ", "), strings.Join(e.Changed, ", "))
}

const (
	testColumns     = `id::text AS id, workflow_id::text AS workflow_id, name, input, checks, provenance, created_at, updated_at, archived_at, archived_by`
	suiteRunColumns = `id::text AS id, workflow_id::text AS workflow_id, revision, whole, total,
		(SELECT count(*) FROM test_results r WHERE r.suite_run_id = suite_runs.id AND r.status = 'passed') AS passed,
		(SELECT count(*) FROM test_results r WHERE r.suite_run_id = suite_runs.id AND r.status <> 'passed') AS failed,
		status, provenance, started_at, ended_at`
	testResultColumns = `test_id::text AS test_id, test, status, COALESCE(run_id::text, '') AS run_id, outcome`
)

// CreateTest adds a test to a workflow's suite. ErrConflict: another test
// of the workflow has its name, and ErrArchivedName: only an archived one
// does. ErrArchived: the workflow is archived; ErrNotFound: there's none.
func (s *Store) CreateTest(ctx context.Context, workflowID string, f TestFields, p Provenance) (Test, error) {
	var t Test
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if err := notArchived(ctx, tx, workflowID); err != nil {
			return err
		}
		if err := archivedTestName(ctx, tx, workflowID, "", f.Name); err != nil {
			return err
		}
		var err error
		t, err = one[Test](ctx, tx, `INSERT INTO tests (workflow_id, name, input, checks, provenance)
			VALUES ($1::uuid, $2, $3, $4, $5) RETURNING `+testColumns, workflowID, f.Name, f.Input, f.Checks, p)
		return err
	})
	if err != nil {
		return Test{}, fmt.Errorf("add a test to %s: %w", workflowID, translate(err))
	}
	return t, nil
}

// UpdateTest changes a test of a workflow to f. One equal to f stays as it
// is, so a suite run that counted for it still does. ErrArchived: the test
// or its workflow is archived; ErrConflict and ErrArchivedName as for
// CreateTest; ErrNotFound: the workflow has no such test.
func (s *Store) UpdateTest(ctx context.Context, workflowID, id string, f TestFields, p Provenance) (Test, error) {
	var t Test
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if err := notArchived(ctx, tx, workflowID); err != nil {
			return err
		}
		var err error
		if t, err = lockTest(ctx, tx, workflowID, id); err != nil {
			return err
		}
		if t.ArchivedAt != nil {
			return ErrArchived
		}
		if err := archivedTestName(ctx, tx, workflowID, id, f.Name); err != nil {
			return err
		}
		// jsonb compares by value, so key order and spacing aren't changes.
		rows, err := tx.Query(ctx, `UPDATE tests SET name = $2, input = $3, checks = $4, provenance = $5, updated_at = now()
			WHERE id = $1::uuid AND (name, input, checks) IS DISTINCT FROM ($2, $3::jsonb, $4::jsonb) RETURNING `+testColumns,
			id, f.Name, f.Input, f.Checks, p)
		if err != nil {
			return err
		}
		changed, err := pgx.CollectRows(rows, pgx.RowToStructByName[Test])
		if err != nil {
			return err
		}
		if len(changed) == 1 {
			t = changed[0]
		}
		return nil
	})
	if err != nil {
		return Test{}, fmt.Errorf("change test %s of %s: %w", id, workflowID, translate(err))
	}
	return t, nil
}

// Tests lists a workflow's tests in use, or, with archived, those
// archived, oldest first: the order a suite runs them in.
func (s *Store) Tests(ctx context.Context, workflowID string, archived bool) ([]Test, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+testColumns+` FROM tests
		WHERE workflow_id = $1::uuid AND (archived_at IS NOT NULL) = $2 ORDER BY id`, workflowID, archived)
	if err != nil {
		return nil, fmt.Errorf("list the tests of %s: %w", workflowID, translate(err))
	}
	tests, err := pgx.CollectRows(rows, pgx.RowToStructByName[Test])
	if err != nil {
		return nil, fmt.Errorf("list the tests of %s: %w", workflowID, translate(err))
	}
	return tests, nil
}

// ArchiveTest takes a test out of its workflow's suite, by p, keeping it
// and its results. One archived already stays as it is. ErrArchived: the
// workflow is archived.
func (s *Store) ArchiveTest(ctx context.Context, workflowID, id string, p Provenance) (Test, error) {
	return s.setTestArchived(ctx, workflowID, id, true, p)
}

// RestoreTest brings an archived test back into its workflow's suite, by
// p. It counts as changed, so the suite runs again before a revision
// publishes. One not archived stays as it is. ErrArchived: the workflow is
// archived.
func (s *Store) RestoreTest(ctx context.Context, workflowID, id string, p Provenance) (Test, error) {
	return s.setTestArchived(ctx, workflowID, id, false, p)
}

func (s *Store) setTestArchived(ctx context.Context, workflowID, id string, archive bool, p Provenance) (Test, error) {
	var t Test
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if err := notArchived(ctx, tx, workflowID); err != nil {
			return err
		}
		var err error
		if t, err = lockTest(ctx, tx, workflowID, id); err != nil {
			return err
		}
		switch {
		case archive && t.ArchivedAt == nil:
			t, err = one[Test](ctx, tx, `UPDATE tests SET archived_at = now(), archived_by = $2
				WHERE id = $1::uuid RETURNING `+testColumns, id, p)
		case !archive && t.ArchivedAt != nil:
			t, err = one[Test](ctx, tx, `UPDATE tests SET archived_at = NULL, archived_by = NULL, provenance = $2, updated_at = now()
				WHERE id = $1::uuid RETURNING `+testColumns, id, p)
		}
		return err
	})
	if err != nil {
		return Test{}, fmt.Errorf("archive or restore test %s of %s: %w", id, workflowID, translate(err))
	}
	return t, nil
}

// lockTest is a test of a workflow, locked until tx ends.
func lockTest(ctx context.Context, tx pgx.Tx, workflowID, id string) (Test, error) {
	return one[Test](ctx, tx, `SELECT `+testColumns+` FROM tests WHERE id = $1::uuid AND workflow_id = $2::uuid FOR UPDATE`, id, workflowID)
}

// archivedTestName is ErrArchivedName if an archived test of the workflow
// other than id has name.
func archivedTestName(ctx context.Context, tx pgx.Tx, workflowID, id, name string) error {
	var taken bool
	err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM tests WHERE workflow_id = $1::uuid AND name = $2
		AND archived_at IS NOT NULL AND id::text <> $3)`, workflowID, name, id).Scan(&taken)
	if err == nil && taken {
		return ErrArchivedName
	}
	return err
}

// StartSuiteRun records a run of a workflow's tests on a revision, by p,
// as running, and returns it with the tests it runs, in their order: every
// test in use, or, with testID, that one alone. ErrNoTests: there's none in
// use. ErrArchived: the workflow, or the test named, is archived;
// ErrNotFound: there's no such workflow, revision or test.
func (s *Store) StartSuiteRun(ctx context.Context, workflowID string, revision int, testID string, p Provenance) (SuiteRun, []Test, error) {
	var run SuiteRun
	var tests []Test
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if err := notArchived(ctx, tx, workflowID); err != nil {
			return err
		}
		var saved bool
		if err := tx.QueryRow(ctx, `SELECT true FROM workflow_revisions WHERE workflow_id = $1::uuid AND revision = $2`,
			workflowID, revision).Scan(&saved); err != nil {
			return err
		}
		var err error
		if testID != "" {
			t, err := one[Test](ctx, tx, `SELECT `+testColumns+` FROM tests WHERE id = $1::uuid AND workflow_id = $2::uuid`, testID, workflowID)
			if err != nil {
				return err
			}
			if t.ArchivedAt != nil {
				return ErrArchived
			}
			tests = []Test{t}
		} else {
			rows, err := tx.Query(ctx, `SELECT `+testColumns+` FROM tests
				WHERE workflow_id = $1::uuid AND archived_at IS NULL ORDER BY id`, workflowID)
			if err != nil {
				return err
			}
			if tests, err = pgx.CollectRows(rows, pgx.RowToStructByName[Test]); err != nil {
				return err
			}
		}
		if len(tests) == 0 {
			return ErrNoTests
		}
		run, err = one[SuiteRun](ctx, tx, `INSERT INTO suite_runs (workflow_id, revision, whole, total, status, provenance)
			VALUES ($1::uuid, $2, $3, $4, 'running', $5) RETURNING `+suiteRunColumns,
			workflowID, revision, testID == "", len(tests), p)
		return err
	})
	if err != nil {
		return SuiteRun{}, nil, fmt.Errorf("start a suite run of %s revision %d: %w", workflowID, revision, translate(err))
	}
	return run, tests, nil
}

// SaveTestResult records how the test at position, from 0, of a suite run
// went.
func (s *Store) SaveTestResult(ctx context.Context, suiteRunID string, position int, r TestResult) error {
	_, err := s.pool.Exec(ctx, `INSERT INTO test_results (suite_run_id, position, test_id, test, status, run_id, outcome)
		VALUES ($1::uuid, $2, $3::uuid, $4, $5, NULLIF($6, '')::uuid, $7)`,
		suiteRunID, position, r.TestID, r.Test, r.Status, r.RunID, r.Outcome)
	if err != nil {
		return fmt.Errorf("save test %d of suite run %s: %w", position, suiteRunID, translate(err))
	}
	return nil
}

// FinishSuiteRun records how a suite run ended: passed, failed or
// interrupted.
func (s *Store) FinishSuiteRun(ctx context.Context, id, status string) (SuiteRun, error) {
	run, err := one[SuiteRun](ctx, s.pool, `UPDATE suite_runs SET status = $2, ended_at = now()
		WHERE id = $1::uuid AND status = 'running' RETURNING `+suiteRunColumns, id, status)
	if err != nil {
		return SuiteRun{}, fmt.Errorf("finish suite run %s: %w", id, translate(err))
	}
	return run, nil
}

// SuiteRun is a suite run of a workflow, with each result so far.
// ErrNotFound: the workflow has no such suite run.
func (s *Store) SuiteRun(ctx context.Context, workflowID, id string) (SuiteRun, error) {
	run, err := one[SuiteRun](ctx, s.pool, `SELECT `+suiteRunColumns+` FROM suite_runs
		WHERE id = $1::uuid AND workflow_id = $2::uuid`, id, workflowID)
	if err != nil {
		return SuiteRun{}, fmt.Errorf("get suite run %s: %w", id, translate(err))
	}
	rows, err := s.pool.Query(ctx, `SELECT `+testResultColumns+` FROM test_results
		WHERE suite_run_id = $1::uuid ORDER BY position`, id)
	if err != nil {
		return SuiteRun{}, fmt.Errorf("get the results of suite run %s: %w", id, translate(err))
	}
	if run.Results, err = pgx.CollectRows(rows, pgx.RowToStructByName[TestResult]); err != nil {
		return SuiteRun{}, fmt.Errorf("get the results of suite run %s: %w", id, translate(err))
	}
	return run, nil
}

// SuiteRuns lists a workflow's latest suite runs, newest first, at most
// limit, without their results: those of one revision, or with revision 0,
// of all.
func (s *Store) SuiteRuns(ctx context.Context, workflowID string, revision, limit int) ([]SuiteRun, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+suiteRunColumns+` FROM suite_runs
		WHERE workflow_id = $1::uuid AND ($2 = 0 OR revision = $2) ORDER BY id DESC LIMIT $3`, workflowID, revision, limit)
	if err != nil {
		return nil, fmt.Errorf("list the suite runs of %s: %w", workflowID, translate(err))
	}
	runs, err := pgx.CollectRows(rows, pgx.RowToStructByName[SuiteRun])
	if err != nil {
		return nil, fmt.Errorf("list the suite runs of %s: %w", workflowID, translate(err))
	}
	return runs, nil
}

// MarkSuitesInterrupted marks every suite run still running as interrupted,
// and says how many there were: at startup, those a stopped process never
// finished, as MarkInterrupted does runs.
func (s *Store) MarkSuitesInterrupted(ctx context.Context) (int64, error) {
	tag, err := s.pool.Exec(ctx, `UPDATE suite_runs SET status = 'interrupted', ended_at = now() WHERE status = 'running'`)
	if err != nil {
		return 0, fmt.Errorf("mark interrupted suite runs: %w", translate(err))
	}
	return tag.RowsAffected(), nil
}

// testsPassed is a *TestsNotPassedError unless the workflow has no tests in
// use, or the revision's latest run of the whole suite passed each of them
// as it stands: none added, changed or restored since the run started.
func testsPassed(ctx context.Context, tx pgx.Tx, workflowID string, revision int) error {
	var latest struct {
		ID        string
		Status    string
		StartedAt time.Time
	}
	err := tx.QueryRow(ctx, `SELECT id::text, status, started_at FROM suite_runs
		WHERE workflow_id = $1::uuid AND revision = $2 AND whole ORDER BY id DESC LIMIT 1`, workflowID, revision).
		Scan(&latest.ID, &latest.Status, &latest.StartedAt)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	rows, err := tx.Query(ctx, `SELECT t.name, COALESCE(r.status, ''), t.updated_at > $3 OR r.test_id IS NULL
		FROM tests t LEFT JOIN test_results r ON r.suite_run_id = NULLIF($2, '')::uuid AND r.test_id = t.id
		WHERE t.workflow_id = $1::uuid AND t.archived_at IS NULL ORDER BY t.id`, workflowID, latest.ID, latest.StartedAt)
	if err != nil {
		return err
	}
	defer rows.Close()
	e := &TestsNotPassedError{Revision: revision, Ran: latest.ID != "", Running: latest.Status == "running"}
	inUse := 0
	for rows.Next() {
		var name, status string
		var changed bool
		if err := rows.Scan(&name, &status, &changed); err != nil {
			return err
		}
		inUse++
		switch {
		case changed:
			e.Changed = append(e.Changed, name)
		case status != "passed":
			e.Failed = append(e.Failed, name)
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	// With no run, every test is one with no result, so counts as changed.
	if inUse == 0 || (!e.Running && len(e.Failed)+len(e.Changed) == 0) {
		return nil
	}
	if !e.Ran || e.Running {
		e.Failed, e.Changed = nil, nil // no run that ended to speak of
	}
	return e
}
