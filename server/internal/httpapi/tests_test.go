package httpapi

import (
	"encoding/json"
	"net/http"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/Beasr1/conduit/server/internal/httpapi/gen"
)

const statusIs200 = `[{"path": "status", "is": "equals", "value": 200}]`

func testBody(name, input, checks string) string {
	return `{"name": "` + name + `", "input": ` + input + `, "checks": ` + checks + `}`
}

// addTest adds a test to a workflow through the API, its input a user id.
func addTest(t *testing.T, workflowID, name string) gen.Test {
	t.Helper()
	return addTestOf(t, workflowID, testBody(name, `{"user_id": "7"}`, statusIs200))
}

func addTestOf(t *testing.T, workflowID, body string) gen.Test {
	t.Helper()
	r := call(t, http.MethodPost, "/v1/workflows/"+workflowID+"/tests", body)
	if r.status != http.StatusCreated {
		t.Fatalf("add a test = %d %s", r.status, r.body)
	}
	return strict[gen.Test](t, r.body)
}

// runSuite runs a workflow's whole suite on revision 1 and returns the
// suite run once it has ended.
func runSuite(t *testing.T, workflowID string) gen.SuiteRun {
	t.Helper()
	r := call(t, http.MethodPost, "/v1/workflows/"+workflowID+"/suite-runs", `{"revision": 1}`)
	if r.status != http.StatusAccepted {
		t.Fatalf("start a suite run = %d %s", r.status, r.body)
	}
	run := strict[gen.SuiteRun](t, r.body)
	if run.Status != gen.SuiteRunStatusRunning || !run.Whole || run.Revision != 1 {
		t.Errorf("started = %+v", run)
	}
	deadline := time.Now().Add(10 * time.Second)
	for run.Status == gen.SuiteRunStatusRunning {
		if time.Now().After(deadline) {
			t.Fatalf("suite run still running: %+v", run)
		}
		time.Sleep(20 * time.Millisecond)
		r := call(t, http.MethodGet, "/v1/workflows/"+workflowID+"/suite-runs/"+run.ID, "")
		if r.status != http.StatusOK {
			t.Fatalf("get the suite run = %d %s", r.status, r.body)
		}
		run = strict[gen.SuiteRun](t, r.body)
	}
	return run
}

func sameJSON(t *testing.T, a, b []byte) bool {
	t.Helper()
	var x, y any
	if err := json.Unmarshal(a, &x); err != nil {
		t.Fatalf("decode %s: %v", a, err)
	}
	if err := json.Unmarshal(b, &y); err != nil {
		t.Fatalf("decode %s: %v", b, err)
	}
	return reflect.DeepEqual(x, y)
}

// A test is added beside its workflow, changed, archived and restored, and
// every problem with one is answered at once (plan 18).
func TestTests_AddChangeArchiveRestore(t *testing.T) {
	t.Parallel()
	w := create(t, validDef).Workflow
	base := "/v1/workflows/" + w.ID + "/tests"
	made := addTest(t, w.ID, "known user")
	if made.Name != "known user" || string(made.Input) != `{"user_id":"7"}` || len(made.Checks) != 1 ||
		made.Checks[0].Is != gen.Equals || made.Provenance.Actor != "token" || !made.ArchivedAt.IsZero() {
		t.Errorf("added = %+v", made)
	}
	r := call(t, http.MethodGet, base, "")
	if list := strict[gen.TestList](t, r.body); r.status != http.StatusOK || len(list.Tests) != 1 || list.Tests[0].ID != made.ID {
		t.Errorf("GET tests = %d %s", r.status, r.body)
	}

	r = call(t, http.MethodPut, base+"/"+made.ID, testBody("known user, gold", `{"user_id": "7"}`,
		`[{"path": "body.tier", "is": "equals", "value": "gold"}, {"expr": "status < 300"}]`))
	if changed := strict[gen.Test](t, r.body); r.status != http.StatusOK || changed.Name != "known user, gold" || len(changed.Checks) != 2 {
		t.Errorf("PUT test = %d %s", r.status, r.body)
	}

	r = call(t, http.MethodPost, base, testBody("", `{}`, `[{"path": "answer", "is": "equals"}, {"path": "status", "is": "matches", "value": 1}]`))
	if p := problemOf(t, r); r.status != http.StatusUnprocessableEntity ||
		pointers(p) != "/name invalid_name, /checks/0/path invalid_path, /checks/1/is invalid_matcher" {
		t.Errorf("POST a test with problems = %d %s", r.status, r.body)
	}
	// A name is 1 to 200 characters, counted as characters, not bytes.
	if r := call(t, http.MethodPost, base, testBody(strings.Repeat("é", 201), `{}`, statusIs200)); r.status != http.StatusUnprocessableEntity ||
		pointers(problemOf(t, r)) != "/name invalid_name" {
		t.Errorf("POST a name of 201 characters = %d %s", r.status, r.body)
	}
	if r := call(t, http.MethodPost, base, testBody(strings.Repeat("é", 200), `{}`, statusIs200)); r.status != http.StatusCreated {
		t.Errorf("POST a name of 200 characters = %d %s", r.status, r.body)
	}
	if r := call(t, http.MethodPost, base, testBody("x", `{}`, `[]`)); r.status != http.StatusUnprocessableEntity ||
		pointers(problemOf(t, r)) != "/checks invalid_checks" {
		t.Errorf("POST a test with no checks = %d %s", r.status, r.body)
	}

	other := addTest(t, w.ID, "unknown user")
	if r := call(t, http.MethodPost, base, testBody(other.Name, `{}`, statusIs200)); r.status != http.StatusConflict || problemOf(t, r).Code != "conflict" {
		t.Errorf("POST a name taken = %d %s", r.status, r.body)
	}
	r = call(t, http.MethodPost, base+"/"+other.ID+"/archive", "")
	if archived := strict[gen.Test](t, r.body); r.status != http.StatusOK || archived.ArchivedAt.IsZero() || archived.ArchivedBy == nil {
		t.Errorf("archive = %d %s", r.status, r.body)
	}
	r = call(t, http.MethodGet, base+"?archived=true", "")
	if list := strict[gen.TestList](t, r.body); len(list.Tests) != 1 || list.Tests[0].ID != other.ID {
		t.Errorf("GET archived tests = %s", r.body)
	}
	if r := call(t, http.MethodPost, base, testBody(other.Name, `{}`, statusIs200)); r.status != http.StatusConflict || problemOf(t, r).Code != "archived_name" {
		t.Errorf("POST an archived test's name = %d %s", r.status, r.body)
	}
	if r := call(t, http.MethodPut, base+"/"+other.ID, testBody("new", `{}`, statusIs200)); r.status != http.StatusConflict || problemOf(t, r).Code != "archived" {
		t.Errorf("PUT an archived test = %d %s", r.status, r.body)
	}
	r = call(t, http.MethodPost, base+"/"+other.ID+"/restore", "")
	if restored := strict[gen.Test](t, r.body); r.status != http.StatusOK || !restored.ArchivedAt.IsZero() {
		t.Errorf("restore = %d %s", r.status, r.body)
	}
	if r := call(t, http.MethodPut, base+"/0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b", testBody("new", `{}`, statusIs200)); r.status != http.StatusNotFound {
		t.Errorf("PUT no such test = %d %s", r.status, r.body)
	}

	if r := call(t, http.MethodPost, "/v1/workflows/"+w.ID+"/archive", ""); r.status != http.StatusOK {
		t.Fatalf("archive the workflow = %d %s", r.status, r.body)
	}
	if r := call(t, http.MethodPost, base, testBody("new", `{}`, statusIs200)); r.status != http.StatusConflict || problemOf(t, r).Code != "archived" {
		t.Errorf("POST a test to an archived workflow = %d %s", r.status, r.body)
	}
}

// A test's answer is just what /serve sends its caller, refusals included,
// and its checks look at it (plan 18).
func TestSuiteRuns_AnswerAsServeDoes(t *testing.T) {
	t.Parallel()
	def := strings.Replace(answersDef, `"response":`, `"input_schema": {"type": "object", "required": ["user_id"]}, "response":`, 1)
	w := published(t, usersUpstream(t).URL, def).Workflow
	addTestOf(t, w.ID, testBody("known user", `{"user_id": "7"}`, `[{"path": "status", "is": "equals", "value": 200}, {"path": "body.name", "is": "equals", "value": "Ada"}]`))
	addTestOf(t, w.ID, testBody("gone", `{"user_id": "gone"}`, `[{"path": "status", "is": "equals", "value": 404}]`))
	addTestOf(t, w.ID, testBody("no user id", `{}`, `[{"path": "status", "is": "equals", "value": 400}, {"path": "headers.content-type", "is": "equals", "value": "application/problem+json"}]`))
	addTestOf(t, w.ID, testBody("wrong", `{"user_id": "7"}`, `[{"path": "body.name", "is": "equals", "value": "Grace"}]`))

	run := runSuite(t, w.ID)
	if run.Status != gen.SuiteRunStatusFailed || run.Total != 4 || run.Passed != 3 || run.Failed != 1 || run.EndedAt.IsZero() || len(run.Results) != 4 {
		t.Fatalf("suite run = %+v", run)
	}
	key := keyFor(t, w.ID)
	for k, input := range []string{`{"user_id": "7"}`, `{"user_id": "gone"}`, `{}`} {
		res := run.Results[k]
		if res.Status != gen.TestResultStatusPassed {
			t.Errorf("%s = %+v", res.Test.Name, res)
		}
		served := serveWith(t, w.Slug, key, input)
		if res.Answer.Status != served.status || res.Answer.Headers["content-type"] != served.header.Get("Content-Type") ||
			!sameJSON(t, res.Answer.Body, served.body) {
			t.Errorf("%s answered %d %v %s; /serve %d %v %s", res.Test.Name,
				res.Answer.Status, res.Answer.Headers, res.Answer.Body, served.status, served.header, served.body)
		}
	}
	if res := run.Results[0]; res.RunID == "" || len(res.Checks) != 2 || string(res.Checks[1].Found) != `"Ada"` {
		t.Errorf("known user = %+v", res)
	} else if r := call(t, http.MethodGet, "/v1/runs/"+res.RunID, ""); strict[gen.Run](t, r.body).Trigger != gen.RunTriggerTest {
		t.Errorf("known user's run = %s; want trigger test", r.body)
	}
	if res := run.Results[2]; res.RunID != "" {
		t.Errorf("no user id ran %s; want no run", res.RunID)
	}
	if res := run.Results[3]; res.Status != gen.TestResultStatusFailed || res.Checks[0].Passed || string(res.Checks[0].Found) != `"Ada"` {
		t.Errorf("wrong = %+v; want it failed, found Ada", res)
	}

	r := call(t, http.MethodGet, "/v1/workflows/"+w.ID+"/suite-runs?revision=1", "")
	if list := strict[gen.SuiteRunList](t, r.body); r.status != http.StatusOK || len(list.SuiteRuns) != 1 || list.SuiteRuns[0].ID != run.ID {
		t.Errorf("GET suite runs = %d %s", r.status, r.body)
	}
	if r := call(t, http.MethodGet, "/v1/workflows/"+create(t, validDef).Workflow.ID+"/suite-runs/"+run.ID, ""); r.status != http.StatusNotFound {
		t.Errorf("GET another workflow's suite run = %d %s", r.status, r.body)
	}
	if r := call(t, http.MethodPost, "/v1/workflows/"+w.ID+"/suite-runs", `{"revision": 9}`); r.status != http.StatusNotFound {
		t.Errorf("start a suite run of no such revision = %d %s", r.status, r.body)
	}
	empty := create(t, validDef).Workflow
	if r := call(t, http.MethodPost, "/v1/workflows/"+empty.ID+"/suite-runs", `{"revision": 1}`); r.status != http.StatusUnprocessableEntity || problemOf(t, r).Code != "no_tests" {
		t.Errorf("start a suite run with no tests = %d %s", r.status, r.body)
	}
}

// Publish waits for the revision's suite to pass as it stands, and says
// which tests hold it up.
func TestPublish_RefusedUntilTheSuitePasses(t *testing.T) {
	t.Parallel()
	w := create(t, withUpstreams(t, strings.ReplaceAll(answersDef, "BASE", usersUpstream(t).URL))).Workflow
	publish := func() reply {
		return call(t, http.MethodPost, "/v1/workflows/"+w.ID+"/publish", `{"revision": 1}`)
	}
	refused := func(want string) {
		t.Helper()
		r := publish()
		p := problemOf(t, r)
		var got []string
		for _, e := range p.Errors {
			got = append(got, e.Code+" "+e.Detail)
		}
		if r.status != http.StatusUnprocessableEntity || p.Code != "tests_not_passed" || strings.Join(got, ", ") != want {
			t.Errorf("publish = %d %s; want tests_not_passed, %q", r.status, r.body, want)
		}
	}

	wrong := addTestOf(t, w.ID, testBody("known user", `{"user_id": "7"}`, `[{"path": "status", "is": "equals", "value": 201}]`))
	refused("")
	runSuite(t, w.ID)
	refused("test_failed known user")
	r := call(t, http.MethodPut, "/v1/workflows/"+w.ID+"/tests/"+wrong.ID, testBody("known user", `{"user_id": "7"}`, statusIs200))
	if r.status != http.StatusOK {
		t.Fatalf("fix the test = %d %s", r.status, r.body)
	}
	refused("test_changed known user")
	if run := runSuite(t, w.ID); run.Status != gen.SuiteRunStatusPassed {
		t.Fatalf("suite run = %+v", run)
	}
	if r := publish(); r.status != http.StatusOK {
		t.Errorf("publish once the suite passed = %d %s", r.status, r.body)
	}
}
