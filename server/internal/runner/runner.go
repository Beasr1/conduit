// Package runner starts runs and sees them through. It checks a run's
// input, records the run and each node as it ends, streams the run's events
// to watchers, caps how many runs are in progress, and marks failed the runs
// a stopped process never finished.
//
// Editor runs go on in the background after the request that started them;
// served runs keep their caller waiting. A suite run of a workflow's tests
// goes on in the background too, running each test as /serve would and
// checking its answer (plan 18). Either way the engine's scheduler
// never waits on the database: each run has a writer goroutine that records
// its nodes, with room for every node's result.
package runner

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"slices"
	"sync"
	"time"

	"github.com/Beasr1/conduit/server/internal/engine"
	"github.com/Beasr1/conduit/server/internal/store"
	"github.com/Beasr1/conduit/server/internal/trace"
	"github.com/Beasr1/conduit/server/internal/transform"
	"github.com/Beasr1/conduit/server/internal/upstream"
	"github.com/Beasr1/conduit/server/internal/workflow"
)

// Options tune a Runner. Zero values mean the defaults.
type Options struct {
	MaxRuns       int           // runs in progress at once; default 32
	EditorTimeout time.Duration // default 5 minutes
	ServedTimeout time.Duration // default 30 s, under the server's 35 s WriteTimeout
}

// Runner starts and records runs. It's safe for concurrent use.
type Runner struct {
	store  *store.Store
	editor *engine.Engine
	served *engine.Engine
	log    *slog.Logger
	events *hub
	// slots holds a token for each run in progress: the cap.
	slots chan struct{}
	// running counts each workflow's runs in progress, which may be share at
	// most, a quarter of the slots, so one workflow's loop leaves the rest
	// to the others (plan 06).
	mu      sync.Mutex
	running map[string]int
	share   int
	// stopping is done once Stop is called: editor runs are cancelled, and
	// no run starts.
	stopping context.Context
	stop     context.CancelFunc
	// suites counts the suite runs in progress (plan 18), which Wait waits
	// for. Each is counted under mu, before Stop.
	suites sync.WaitGroup
}

// New returns a Runner whose runs call upstreams through client, and run
// the workflows their steps use itself (plan 07).
func New(s *store.Store, client *upstream.Client, log *slog.Logger, o Options) *Runner {
	stopping, stop := context.WithCancel(context.Background())
	slots := cmp.Or(o.MaxRuns, 32)
	r := &Runner{
		store:    s,
		log:      log,
		events:   newHub(),
		slots:    make(chan struct{}, slots),
		running:  map[string]int{},
		share:    max(1, slots/4),
		stopping: stopping,
		stop:     stop,
	}
	r.editor = engine.New(client, engine.Options{RunTimeout: cmp.Or(o.EditorTimeout, 5*time.Minute), Workflows: r})
	r.served = engine.New(client, engine.Options{RunTimeout: cmp.Or(o.ServedTimeout, 30*time.Second), Workflows: r})
	return r
}

var (
	// ErrBusy is the cap on runs in progress reached, or the server shutting
	// down. Try again shortly.
	ErrBusy = errors.New("too many runs in progress")
	// ErrWorkflowBusy is a workflow with a quarter of the slots, its share,
	// in progress: busy, for that workflow (plan 06).
	ErrWorkflowBusy = fmt.Errorf("the workflow has its share of the runs in progress: %w", ErrBusy)
	// ErrLoop is a call that has passed through Conduit trace.MaxHops times
	// already: a workflow calling itself, or workflows calling each other,
	// round and round (plan 06).
	ErrLoop = errors.New("the call has passed through Conduit too many times")
	// ErrNotPublished is a served workflow with no published revision.
	ErrNotPublished = errors.New("the workflow has no published revision")
	// ErrNotHere is a run in progress whose events this process doesn't
	// hold: it's only just starting.
	ErrNotHere = errors.New("the run's events aren't available yet")
	// ErrStopped cancels editor runs when the server shuts down.
	ErrStopped = errors.New("the server shut down before the run ended")
	// ErrCallerGone cancels a served run whose caller hung up.
	ErrCallerGone = errors.New("the caller hung up before the run ended")
)

// InvalidError is a revision with problems, which can't run.
type InvalidError struct {
	Revision int
	Problems workflow.Problems
}

func (e *InvalidError) Error() string { return fmt.Sprintf("revision %d has problems", e.Revision) }

// InputError is input the definition's input_schema refuses.
type InputError struct {
	Problems []workflow.Problem // each pointing into the input
}

func (e *InputError) Error() string { return "the input doesn't match the input schema" }

// Outcome is how a run ended.
type Outcome struct {
	Run store.Run // as recorded
	// What it answered: once it succeeded, its answer, and once it failed,
	// its response's unhandled, if it has one. The status, 0 for none, and the body in
	// full, empty when it has none.
	Answer  int
	Output  json.RawMessage
	Failure *Failure // why it didn't
	// Problem is an answer that passed an error on with no error body to say
	// it: Conduit's problem details answer it, at Answer's status (plan 12).
	Problem *Failure
}

// Start runs a revision of a workflow in the background and returns the run
// as recorded: still running. Revision 0 means the latest. The run outlives
// the request that started it; Stop cancels it. An archived workflow is
// store.ErrArchived.
func (r *Runner) Start(ctx context.Context, workflowID string, revision int, input json.RawMessage) (store.Run, error) {
	ctx = traced(ctx)
	w, err := r.store.Workflow(ctx, workflowID)
	if err != nil {
		return store.Run{}, err
	}
	if w.ArchivedAt != nil {
		return store.Run{}, fmt.Errorf("run workflow %s: %w", w.ID, store.ErrArchived)
	}
	if revision == 0 {
		revision = w.LatestRevision
	}
	input = orNull(input)
	pr, err := r.prepare(ctx, w.ID, revision, input)
	if err != nil {
		return store.Run{}, err
	}
	run, err := r.begin(ctx, store.NewRun{WorkflowID: w.ID, Revision: revision, Trigger: "editor", Input: input}, pr)
	if err != nil {
		return store.Run{}, err
	}
	// Request values (the log's, say) stay; its cancellation doesn't.
	runCtx, cancel := context.WithCancelCause(pr.bind(context.WithoutCancel(ctx)))
	stopped := context.AfterFunc(r.stopping, func() { cancel(ErrStopped) })
	go func() {
		defer cancel(nil)
		defer stopped()
		r.execute(runCtx, r.editor, pr, run)
	}()
	return run, nil
}

// Serve runs the published revision of the workflow at slug for a caller
// with the key whose id is key, which the run records (plan 07), and
// returns once the run has ended and been recorded. A caller who hangs up
// cancels the run.
func (r *Runner) Serve(ctx context.Context, slug, key string, input json.RawMessage) (Outcome, error) {
	ctx = traced(ctx)
	w, err := r.store.WorkflowBySlug(ctx, slug)
	if err != nil {
		return Outcome{}, err
	}
	if w.PublishedRevision == nil {
		return Outcome{}, fmt.Errorf("workflow %q: %w", slug, ErrNotPublished)
	}
	input = orNull(input)
	pr, err := r.prepare(ctx, w.ID, *w.PublishedRevision, input)
	if err != nil {
		return Outcome{}, err
	}
	run, err := r.begin(ctx, store.NewRun{WorkflowID: w.ID, Revision: *w.PublishedRevision, Trigger: "served", Key: key, Input: input}, pr)
	if err != nil {
		return Outcome{}, err
	}
	// Cancelled with a cause that says why, rather than context.Canceled.
	runCtx, cancel := context.WithCancelCause(pr.bind(context.WithoutCancel(ctx)))
	defer cancel(nil)
	gone := context.AfterFunc(ctx, func() { cancel(ErrCallerGone) })
	defer gone()
	return r.execute(runCtx, r.served, pr, run), nil
}

// Call runs revision c.Revision of workflow c.Workflow for a step of run
// c.Run that uses it (plan 07): as a run of its own, recorded, in the step
// run's trace one hop further, within the workflow's share, and as long as
// the step's run has left; and gives its answer, as /serve would. A run
// that gives no answer, or is refused, is an *engine.CallError the step
// fails with, beside what it answered, if anything.
func (r *Runner) Call(ctx context.Context, c engine.Call, input json.RawMessage) (engine.Answer, error) {
	t, _ := trace.From(traced(ctx))
	ctx = trace.With(ctx, t.Next())
	input = orNull(input)
	pr, err := r.prepare(ctx, c.Workflow, c.Revision, input)
	if err != nil {
		return engine.Answer{}, refused(c, err)
	}
	run, err := r.begin(ctx, store.NewRun{WorkflowID: c.Workflow, Revision: c.Revision, Trigger: "workflow", Parent: store.Parent{Run: c.Run, Node: c.Node}, Input: input}, pr)
	if err != nil {
		return engine.Answer{}, refused(c, err)
	}
	out := r.execute(pr.bind(ctx), r.editor, pr, run)
	// What it masked, its caller's run masks too (plan 17).
	if caller := maskerFrom(ctx); caller != nil {
		caller.adopt(pr.mask)
	}
	return answered(out)
}

// refused is the run of a workflow a step uses not starting, as the step's
// failure: the input it gives not matching the workflow's input schema is
// the step's workflow's fault; the rest, the workflow's.
func refused(c engine.Call, err error) error {
	var input *InputError
	var invalid *InvalidError
	switch {
	case errors.As(err, &input):
		return &engine.CallError{Code: engine.CodeWorkflow, Detail: fmt.Sprintf("the input it gives doesn't match the input schema of revision %d of the workflow", c.Revision)}
	case errors.As(err, &invalid):
		return &engine.CallError{Code: engine.CodeUpstream, Detail: fmt.Sprintf("revision %d of the workflow has problems, so it can't run", c.Revision)}
	default:
		return &engine.CallError{Code: engine.CodeUpstream, Detail: fmt.Sprintf("revision %d of the workflow didn't run: %v", c.Revision, err)}
	}
}

// answered is what a run of a workflow a step uses gives the step (plan
// 07): its answer, as /serve sends it, one that passes an error on with no
// error body to say it as that error; or, when it gave none, its failure,
// in the step's words, beside what its error body answered, if it has one.
func answered(out Outcome) (engine.Answer, error) {
	a := engine.Answer{Status: out.Answer, Body: out.Output}
	if out.Answer != 0 {
		a.Header = http.Header{"Content-Type": {"application/json"}}
	}
	switch f := out.Failure; {
	case f != nil:
		return a, &engine.CallError{Code: callCode(f.Code), Detail: fmt.Sprintf("the workflow's run %s failed: %s", out.Run.ID, f.Detail)}
	case out.Answer == 0:
		return a, &engine.CallError{Code: engine.CodeUpstream, Detail: fmt.Sprintf("the workflow's run %s gave no answer", out.Run.ID)}
	case out.Problem != nil:
		body, err := json.Marshal(engine.ErrorAnswer{Code: out.Problem.Code, Detail: out.Problem.Detail, Node: out.Problem.Node})
		if err != nil {
			return engine.Answer{}, err
		}
		a.Body = body
	}
	return a, nil
}

// callCode is a failure of a workflow a step uses in the step's words: a
// timeout, a cancellation and our bug are as they were; anything else is
// the workflow failing, as an upstream does.
func callCode(code string) string {
	switch code {
	case CodeTimeout, CodeCancelled, CodeInternal:
		return code
	}
	return CodeUpstream
}

// Recover marks failed every run still recorded as running, and
// interrupted every suite run: at startup, before serving, those are a
// stopped process's, which it never finished.
func (r *Runner) Recover(ctx context.Context) error {
	n, err := r.store.MarkInterrupted(ctx)
	if err != nil {
		return err
	}
	if n > 0 {
		r.log.WarnContext(ctx, "marked interrupted runs as failed", "runs", n)
	}
	if n, err = r.store.MarkSuitesInterrupted(ctx); err != nil {
		return err
	}
	if n > 0 {
		r.log.WarnContext(ctx, "marked suite runs interrupted", "suite_runs", n)
	}
	return nil
}

// Stop cancels editor runs and tests' runs, which then record themselves
// as cancelled, and refuses new runs and suite runs. It doesn't wait for
// them: Wait does. Served runs aren't cancelled; the HTTP server's
// shutdown waits for their requests.
func (r *Runner) Stop() {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.stop()
}

// Wait returns once every suite run and run has ended and been recorded,
// or ctx is done. It holds every slot when it returns, so call it only
// after Stop.
func (r *Runner) Wait(ctx context.Context) error {
	suites := make(chan struct{})
	go func() {
		r.suites.Wait()
		close(suites)
	}()
	select {
	case <-suites:
	case <-ctx.Done():
		return fmt.Errorf("suite runs still in progress: %w", ctx.Err())
	}
	for range cap(r.slots) {
		select {
		case r.slots <- struct{}{}:
		case <-ctx.Done():
			return fmt.Errorf("runs still in progress: %w", ctx.Err())
		}
	}
	return nil
}

// Watch follows a run's events from the node event after number after. It
// fails at once if there's no such run (store.ErrNotFound), or if it's
// running but this process doesn't hold its events (ErrNotHere).
func (r *Runner) Watch(ctx context.Context, runID string, after int) (*Watch, error) {
	if _, _, _, ok := r.events.since(runID, after); !ok {
		if _, err := r.ended(ctx, runID); err != nil {
			return nil, err
		}
	}
	return &Watch{r: r, runID: runID, after: after}, nil
}

// Watch is one client's place in a run's events.
type Watch struct {
	r     *Runner
	runID string
	after int  // the last node event returned
	done  bool // the run's own event has been returned
}

// Next returns the events after those already returned: at once if there
// are any, or else once there are, or when ctx is done. The run's own event
// comes last, and after it Next returns io.EOF.
func (w *Watch) Next(ctx context.Context) ([]Event, error) {
	if w.done {
		return nil, io.EOF
	}
	for {
		events, ended, changed, ok := w.r.events.since(w.runID, w.after)
		if n := len(events); n > 0 {
			w.after = events[n-1].Seq
		}
		if !ok || ended {
			run, err := w.r.ended(ctx, w.runID)
			if err != nil {
				return nil, err
			}
			w.done = true
			return append(events, Event{Run: &run}), nil
		}
		if len(events) > 0 {
			return events, nil
		}
		select {
		case <-changed:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
}

// ended is how a run ended, from the database: a run is recorded before its
// log hears it ended. A run there that's still running, with no log here,
// belongs to no process this one knows of.
func (r *Runner) ended(ctx context.Context, runID string) (store.Run, error) {
	run, err := r.store.Run(ctx, runID)
	if err != nil {
		return store.Run{}, err
	}
	if run.Status == "running" {
		return store.Run{}, ErrNotHere
	}
	return run, nil
}

// prepare compiles a revision and checks input against its input_schema.
// prepared is a run ready to begin: its program, and the constants it
// reads, as they were when it was prepared (plan 06), with what masks the
// secret ones, and the values marked to be masked it meets (plan 17).
type prepared struct {
	p      *engine.Program
	values map[string]string
	mask   *masker
	marks  marks
	// inputKept is how many marked values the run's input was kept masked
	// by, as it began.
	inputKept int
}

// bind is ctx with the run's constants, which every expression under it
// reads as $const.
func (pr *prepared) bind(ctx context.Context) context.Context {
	return transform.WithConstants(ctx, pr.values)
}

func (r *Runner) prepare(ctx context.Context, workflowID string, revision int, input json.RawMessage) (*prepared, error) {
	rev, err := r.store.Revision(ctx, workflowID, revision)
	if err != nil {
		return nil, err
	}
	var d workflow.Definition
	if err := json.Unmarshal(rev.Definition, &d); err != nil {
		return nil, fmt.Errorf("decode revision %d of %s: %w", revision, workflowID, err)
	}
	// Filled from the upstreams and workflows its nodes use, pinned, so as
	// they were when it was saved (plan 07).
	deps, err := r.store.Deps(ctx, &d)
	if err != nil {
		return nil, err
	}
	rd, ps := workflow.Resolve(&d, deps, workflowID)
	p, err := engine.Compile(rd, deps.Constants)
	var compiled workflow.Problems
	if errors.As(err, &compiled) || len(ps) > 0 {
		return nil, &InvalidError{Revision: revision, Problems: append(ps, compiled...)}
	}
	if err != nil {
		return nil, err
	}
	if !json.Valid(input) {
		return nil, &InputError{Problems: []workflow.Problem{{Code: "invalid_json", Detail: "the input isn't JSON"}}}
	}
	if ps := p.CheckInput(input); len(ps) > 0 {
		return nil, &InputError{Problems: ps}
	}
	cs, err := r.store.Constants(ctx)
	if err != nil {
		return nil, err
	}
	values := make(map[string]string, len(cs))
	for _, c := range cs {
		values[c.Name] = c.Value
	}
	newest, err := r.store.NewestUpstreams(ctx, upstreamsOf(&d))
	if err != nil {
		return nil, err
	}
	return &prepared{p: p, values: values, mask: newMasker(cs), marks: marksOf(&d, newest)}, nil
}

// traced is ctx with a trace: the caller's, or one the run starts.
func traced(ctx context.Context) context.Context {
	if _, ok := trace.From(ctx); ok {
		return ctx
	}
	return trace.With(ctx, trace.New())
}

// begin takes a slot, one of the workflow's share, and records the run as
// running, in its trace; unless the trace has gone round too often.
func (r *Runner) begin(ctx context.Context, n store.NewRun, pr *prepared) (store.Run, error) {
	t, _ := trace.From(ctx)
	if t.Hops >= trace.MaxHops {
		return store.Run{}, ErrLoop
	}
	if r.stopping.Err() != nil {
		return store.Run{}, ErrBusy
	}
	if !r.take(n.WorkflowID) {
		return store.Run{}, ErrWorkflowBusy
	}
	select {
	case r.slots <- struct{}{}:
	default:
		r.leave(n.WorkflowID)
		return store.Run{}, ErrBusy
	}
	// Kept masked; the run itself reads the input as it came.
	input := n.Input
	pr.marks.ofInput(pr.mask, input)
	pr.inputKept = pr.mask.count()
	n.TraceID, n.Input = t.ID, pr.mask.json(input)
	run, err := r.store.StartRun(ctx, n)
	if err != nil {
		<-r.slots
		r.leave(n.WorkflowID)
		return store.Run{}, err
	}
	run.Input = input
	r.events.open(run.ID)
	return run, nil
}

// take counts a run of the workflow in, unless it has its share already.
func (r *Runner) take(workflowID string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.running[workflowID] >= r.share {
		return false
	}
	r.running[workflowID]++
	return true
}

// leave counts a run of the workflow out.
func (r *Runner) leave(workflowID string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.running[workflowID]--
}

// writeTimeout bounds each write that records a run, including the wait
// for a connection.
const writeTimeout = 10 * time.Second

// unhandledTimeout bounds unhandled's body, which is evaluated after the run,
// whose own time may be up.
const unhandledTimeout = 5 * time.Second

// execute runs p and records it: each node as it ends, through the writer,
// then the run. It frees the run's slot once the run is recorded.
func (r *Runner) execute(ctx context.Context, e *engine.Engine, pr *prepared, run store.Run) Outcome {
	p, m := pr.p, pr.mask
	defer func() {
		<-r.slots
		r.leave(run.WorkflowID)
	}()
	// What a cancelled run did is still recorded.
	rec := context.WithoutCancel(ctx)

	ends := make(chan nodeEnd, p.NodeCount()) // one per node, so a send never waits
	written := make(chan struct{})
	kept := make(map[string]int) // by node, the marked values its record was kept masked by; the writer's until written closes
	go func() {
		defer close(written)
		for n := range ends {
			kept[n.result.ID] = r.saveNode(rec, run.ID, n, m)
		}
	}()
	// A run of a workflow a step uses hands this run what it masks.
	ctx = withMasker(ctx, m)

	// Only the scheduler goroutine, which calls the callback, touches these.
	started := make(map[string]time.Time)
	failures := make(map[string]*Failure)
	res, err := e.Run(ctx, p, run.ID, run.Input, func(ev engine.Event) {
		ne := NodeEvent{Node: ev.Node, Kind: ev.Kind, Attempt: ev.Attempt, At: ev.At}
		if ev.Kind == engine.EventStarted {
			started[ev.Node] = ev.At
		}
		if nr := ev.Result; nr != nil {
			pr.marks.ofNode(m, *nr)
			ne.HTTPStatus, ne.Took = nr.HTTPStatus, tookOf(nr.Took)
			if nr.Status == engine.StatusFailed {
				ne.Failure = r.failure(ctx, m, run.ID, ev.Node, nr.Err)
				ne.Failure.Caught = nr.Caught
				failures[ev.Node] = ne.Failure
			}
			end := nodeEnd{result: *nr, failure: ne.Failure, endedAt: ev.At}
			if t, ok := started[ev.Node]; ok {
				end.startedAt = &t
			}
			ends <- end
		}
		r.events.publish(run.ID, ne)
	})
	close(ends)
	<-written
	if err != nil { // Run refuses only input that isn't JSON, which prepare checked
		res = &engine.Result{Status: engine.StatusFailed, Err: err}
	}

	out := Outcome{Run: run, Answer: res.Answer, Output: res.Output}
	var output, errDoc json.RawMessage
	var truncated bool
	var ne *engine.NodeError
	switch {
	case res.Status == engine.StatusSucceeded && res.ErrorFrom != "":
		out.Output, out.Problem = r.passOn(rec, pr, run, res, failures[res.ErrorFrom])
		output, truncated = capped(out.Output)
	case res.Status == engine.StatusSucceeded:
		output, truncated = capped(res.Output)
	case res.Status == engine.StatusCancelled:
		out.Failure = &Failure{Code: CodeCancelled, Detail: res.Err.Error()}
	case errors.As(res.Err, &ne) && failures[ne.Node] != nil:
		f := *failures[ne.Node] // already logged, if it's our bug
		f.Node = ne.Node
		out.Failure = &f
	default: // the run's timeout, the output expression, or no answer
		out.Failure = r.failure(ctx, m, run.ID, "", res.Err)
	}
	if out.Failure != nil {
		errDoc, err = json.Marshal(out.Failure)
		if err != nil {
			r.log.ErrorContext(ctx, "encode a run's failure", "run", run.ID, "err", err)
		}
	}
	// A run that gave no answer gets its response's error body, if it has
	// one. Nobody waits on a cancelled run.
	if f := out.Failure; f != nil && f.Code != CodeCancelled {
		dctx, cancel := context.WithTimeout(rec, unhandledTimeout)
		body, ok, err := p.ErrorBody(dctx, run.Input, res.Nodes, errDoc)
		cancel()
		switch {
		case !ok:
		case err != nil:
			// Its author sees why on the run; its caller gets the failure's
			// own problem.
			f.Detail += "; the error body failed too: " + m.text(err.Error())
			if errDoc, err = json.Marshal(f); err != nil {
				r.log.ErrorContext(ctx, "encode a run's failure", "run", run.ID, "err", err)
			}
		default:
			out.Answer, out.Output = Status(f.Code), body
			output, truncated = capped(body)
		}
	}

	// What it answers, and keeps, with no secret in it, and what it keeps
	// with no marked value in it: a failure's words were masked as they
	// were made.
	output, out.Output = m.json(output), m.answer(out.Output)
	r.remask(rec, run.ID, pr, kept)

	wctx, cancel := context.WithTimeout(rec, writeTimeout)
	defer cancel()
	final, err := r.store.FinishRun(wctx, run.ID, string(res.Status), out.Answer, output, truncated, errDoc)
	if err != nil {
		// The row stays running until the next start marks it interrupted.
		r.log.ErrorContext(ctx, "record a run's end", "run", run.ID, "err", err)
		now := time.Now()
		final = run
		final.Status, final.Answered, final.Output, final.OutputTruncated = string(res.Status), out.Answer, output, truncated
		final.Error, final.EndedAt = errDoc, &now
	}
	out.Run = final
	r.events.end(run.ID)
	return out
}

// passOn says what an answer passing a node's error on answers: the error
// body over that error, or, with none, the problem details to answer with
// instead. The error is what the node's error block got, an upstream's
// status, or the failure its Unhandled block took, caught.
func (r *Runner) passOn(ctx context.Context, pr *prepared, run store.Run, res *engine.Result, caught *Failure) (json.RawMessage, *Failure) {
	i := slices.IndexFunc(res.Nodes, func(n engine.NodeResult) bool { return n.ID == res.ErrorFrom })
	n := res.Nodes[i]
	f := Failure{Code: CodeUpstream, Detail: fmt.Sprintf("%s answered %d", n.ID, n.HTTPStatus), Node: n.ID}
	if caught != nil {
		f.Code, f.Detail = caught.Code, caught.Detail
	}
	doc, err := engine.ErrorOf(n, f.Code, f.Detail)
	if err != nil {
		return nil, &f
	}
	ctx, cancel := context.WithTimeout(ctx, unhandledTimeout)
	defer cancel()
	body, ok, err := pr.p.ErrorBody(ctx, run.Input, res.Nodes, doc)
	switch {
	case !ok:
		return nil, &f
	case err != nil:
		// Its author sees why on the run's record; its caller gets the problem.
		said := pr.mask.text(err.Error())
		r.log.InfoContext(ctx, "an error body failed", "run", run.ID, "err", said)
		f.Detail += "; the error body failed too: " + said
		return nil, &f
	}
	return body, nil
}

// failure is err as a Failure. Our bug is logged with its stack, since the
// client only learns that something went wrong. node is empty for the
// output expression.
func (r *Runner) failure(ctx context.Context, m *masker, runID, node string, err error) *Failure {
	f := &Failure{Code: engine.Classify(err), Detail: m.text(err.Error())}
	if f.Code == CodeInternal {
		var pe *engine.PanicError
		if errors.As(err, &pe) {
			r.log.ErrorContext(ctx, "a run panicked", "run", runID, "node", node, "panic", m.text(fmt.Sprint(pe.Value)), "stack", string(pe.Stack))
		}
		f.Detail = internalDetail
	}
	return f
}

// saveNode records a node that ended, masked, and says by how many marked
// values. A failure is logged: the run goes on.
func (r *Runner) saveNode(ctx context.Context, runID string, n nodeEnd, m *masker) int {
	rec, err := nodeRecord(runID, n)
	by := m.count() // before masking: a value met meanwhile only masks more
	rec.Request, rec.Response, rec.Error = m.json(rec.Request), m.json(rec.Response), m.json(rec.Error)
	if err == nil {
		ctx, cancel := context.WithTimeout(ctx, writeTimeout)
		defer cancel()
		err = r.store.SaveNodeRun(ctx, rec)
	}
	if err != nil {
		r.log.ErrorContext(ctx, "record a node", "run", runID, "node", n.result.ID, "err", err)
	}
	return by
}

// remask masks again what the run kept before it met a marked value it has
// met since (plan 17): its input, kept as it began, before a step gave an
// ID from it to a parameter its upstream marks, say, and the records of
// nodes that ended first. A failure is logged: the run has ended.
func (r *Runner) remask(ctx context.Context, runID string, pr *prepared, kept map[string]int) {
	m, all := pr.mask, pr.mask.count()
	var stale []string
	for node, by := range kept {
		if by < all {
			stale = append(stale, node)
		}
	}
	if pr.inputKept == all && len(stale) == 0 {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, writeTimeout)
	defer cancel()
	err := func() error {
		var input json.RawMessage
		if pr.inputKept < all {
			run, err := r.store.Run(ctx, runID)
			if err != nil {
				return err
			}
			input = m.json(run.Input)
		}
		var nodes []store.NodeRun
		if len(stale) > 0 {
			ns, err := r.store.NodeRuns(ctx, runID)
			if err != nil {
				return err
			}
			for _, n := range ns {
				if slices.Contains(stale, n.NodeID) {
					n.Request, n.Response, n.Error = m.json(n.Request), m.json(n.Response), m.json(n.Error)
					nodes = append(nodes, n)
				}
			}
		}
		return r.store.RemaskRun(ctx, runID, input, nodes)
	}()
	if err != nil {
		r.log.ErrorContext(ctx, "mask a run's records again", "run", runID, "err", err)
	}
}

// orNull is absent JSON as JSON null.
func orNull(doc json.RawMessage) json.RawMessage {
	if len(doc) == 0 {
		return json.RawMessage("null")
	}
	return doc
}
