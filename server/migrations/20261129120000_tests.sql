-- QA's tests of a workflow (plan 18): kept beside it, not in a revision, so
-- the same tests run on any of its revisions. A suite run runs them on one
-- revision, each as a real run with the trigger test, and keeps each
-- test's result with a copy of the test as it ran. Nothing is deleted: a
-- test is archived, and suite runs are kept for good.

-- +goose Up
CREATE TABLE tests (
  id          uuid  PRIMARY KEY DEFAULT uuidv7(),
  workflow_id uuid  NOT NULL REFERENCES workflows,
  name        text  NOT NULL,
  input       jsonb NOT NULL,         -- the body a caller sends
  checks      jsonb NOT NULL,         -- [{path, is, value} or {expr}]
  provenance  jsonb NOT NULL,         -- who changed it last, and with what
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(), -- its last change, a restore too
  archived_at timestamptz,
  archived_by jsonb,
  UNIQUE (workflow_id, name),         -- an archived test keeps its name
  CONSTRAINT tests_archived CHECK ((archived_at IS NULL) = (archived_by IS NULL))
);

CREATE TABLE suite_runs (
  id          uuid  PRIMARY KEY DEFAULT uuidv7(),
  workflow_id uuid  NOT NULL,
  revision    int   NOT NULL,
  whole       bool  NOT NULL,         -- the whole suite; one test alone doesn't count for Publish
  total       int   NOT NULL,         -- how many tests it runs
  status      text  NOT NULL CHECK (status IN ('running', 'passed', 'failed', 'interrupted')),
  provenance  jsonb NOT NULL,         -- who ran it
  started_at  timestamptz NOT NULL DEFAULT now(),
  ended_at    timestamptz,
  FOREIGN KEY (workflow_id, revision) REFERENCES workflow_revisions
);

CREATE INDEX suite_runs_by_revision ON suite_runs (workflow_id, revision, id DESC);

CREATE TABLE test_results (
  suite_run_id uuid  NOT NULL REFERENCES suite_runs,
  position     int   NOT NULL,        -- its place in the suite run
  test_id      uuid  NOT NULL REFERENCES tests,
  test         jsonb NOT NULL,        -- the test as it ran: name, input, checks
  status       text  NOT NULL CHECK (status IN ('passed', 'failed', 'not_run')),
  run_id       uuid  REFERENCES runs, -- none when no run began
  outcome      jsonb NOT NULL,        -- answer, ms, checks, schema, detail: masked as its run is
  PRIMARY KEY (suite_run_id, position)
);

ALTER TABLE runs DROP CONSTRAINT runs_trigger_check;
ALTER TABLE runs ADD CONSTRAINT runs_trigger_check CHECK (trigger IN ('editor', 'served', 'workflow', 'test'));

-- +goose Down
DROP TABLE test_results;
DROP TABLE suite_runs;
DROP TABLE tests;
DELETE FROM runs WHERE trigger = 'test';
ALTER TABLE runs DROP CONSTRAINT runs_trigger_check;
ALTER TABLE runs ADD CONSTRAINT runs_trigger_check CHECK (trigger IN ('editor', 'served', 'workflow'));
