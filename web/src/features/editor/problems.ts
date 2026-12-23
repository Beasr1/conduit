import { ID_RULE, ID_TAKEN } from "@/features/editor/edits";
import { ATTEMPTS_RULE, TIMEOUT_RULE } from "@/features/editor/fields";
import { outputOf } from "@/features/editor/flow";
import type { components } from "@/gen/schema";
import { tokens } from "@/lib/problems";

type Definition = components["schemas"]["Definition"];
type Edge = components["schemas"]["Edge"];
type ProblemError = components["schemas"]["ProblemError"];

// What the server found wrong with a draft, and the draft it looked at.
export interface Check {
  of: Definition;
  problems: ProblemError[];
}

// The parts of a step a problem can be about. The editor has no field for a
// step's kind, or for its request as a whole. Its Unhandled is what's chosen
// for its failures (plan 12), and its body.
export type StepField =
  | "id"
  | "name"
  | "kind"
  | "request"
  | "expr"
  | "method"
  | "url"
  | "headers"
  | "query"
  | "body"
  | "timeout"
  | "attempts"
  | "idempotent"
  | "sample"
  | "outputs"
  | "switch"
  | "case_when"
  | "case_status"
  | "case_body"
  | "unhandled"
  | "unhandled_body"
  // A step that uses an upstream (plan 07): the upstream it pins, and a
  // parameter's value, by name.
  | "uses"
  | "with";

// The fields an HTTP step's Request tab holds: the call and its body.
export const REQUEST_FIELDS: ReadonlySet<StepField | undefined> = new Set([
  "method",
  "url",
  "headers",
  "query",
  "body",
  "timeout",
  "attempts",
  "idempotent",
]);

// The fields a step that uses an upstream or a workflow keeps as its own
// (plan 07).
const OWN_FIELDS: ReadonlySet<StepField> = new Set([
  "id",
  "name",
  "with",
  "unhandled",
  "unhandled_body",
]);

// ofUsed says whether a problem in a step that uses an upstream or a
// workflow is about what it uses: which one, or a field of it, changed
// where that's opened, so the step's line shows it.
export function ofUsed(field: StepField | undefined): boolean {
  return field !== undefined && !OWN_FIELDS.has(field);
}

// The parts of the response a problem can be about: its line (from, and on
// for the block it leaves from, Unhandled's among them),
// its answers as a whole, one answer's status or schema, its error body, and
// the output and output schema of a revision saved with them.
export type ResponseField =
  | "from"
  | "on"
  | "answers"
  | "status"
  | "schema"
  | "errors"
  | "output"
  | "output_schema";

// Place is where a problem is: in a step or a connection, by its place in
// the definition; in the response card or the workflow's settings; or in the
// workflow as a whole. A header's or query parameter's problem names it, and
// one in a response besides 2xx, or its sample, has the response's place in
// the step's outputs, and one in a case its place in the switch's. One in an
// answer has the answer's place in the response's, and one in a line into it
// the line's place in its lines too.
export type Place =
  | {
      on: "step";
      index: number;
      field?: StepField;
      name?: string;
      output?: number;
      case?: number;
    }
  | { on: "connection"; index: number; field?: "when" | "on" | "required" }
  | { on: "response"; field: ResponseField; answer?: number; line?: number }
  | {
      on: "settings";
      field: "input_schema" | "sample_input" | "masked_input";
      index?: number;
    }
  | { on: "workflow" };

// A problem as the editor shows it: where it is in the draft as it is now,
// the server's code for it, and what's wrong, in the screen's words.
export interface Found {
  place: Place;
  code: string;
  message: string;
}

// placeOfProblem is where a problem is: the place its pointer names, but
// for an HTTP step's 2xx that no answer follows, which has no place of its
// own in the definition, so the server says it of the step (plan 12): that
// goes on the 2xx block.
export function placeOfProblem(p: ProblemError): Place {
  const place = placeOf(p.pointer);
  return p.code === "no_answer" && place.on === "step" && !place.field
    ? { ...place, field: "sample" }
    : place;
}

// placeOf is the place a problem's JSON Pointer names.
export function placeOf(pointer: string): Place {
  const [top, i, ...rest] = tokens(pointer);
  if (top === "nodes" && isIndex(i)) return stepPlace(Number(i), rest);
  // The block a line leaves from is its on, or its Unhandled.
  if (top === "edges" && isIndex(i))
    return rest[0] === "when" || rest[0] === "required"
      ? { on: "connection", index: Number(i), field: rest[0] }
      : rest[0] === "on" || rest[0] === "unhandled"
        ? { on: "connection", index: Number(i), field: "on" }
        : { on: "connection", index: Number(i) };
  if (top === "output" || top === "output_schema")
    return { on: "response", field: top };
  if (top === "response" && i === "errors")
    return { on: "response", field: "errors" };
  if (top === "response" && i === "answers") {
    const [k, part, j, end] = rest;
    if (!isIndex(k)) return { on: "response", field: "answers" };
    // An answer's lines (plan 14): none is the answer's own problem, and one
    // line's is its place among them.
    if (part === "lines")
      return isIndex(j)
        ? {
            on: "response",
            field: end === "on" || end === "unhandled" ? "on" : "from",
            answer: Number(k),
            line: Number(j),
          }
        : { on: "response", field: "from", answer: Number(k) };
    const field = part === "schema" ? part : "status";
    return { on: "response", field, answer: Number(k) };
  }
  if (top === "input_schema" || top === "sample_input")
    return { on: "settings", field: top };
  // A masked input field's has its place in the list (plan 17).
  if (top === "masked_input")
    return isIndex(i)
      ? { on: "settings", field: top, index: Number(i) }
      : { on: "settings", field: top };
  return { on: "workflow" };
}

// An array index as RFC 6901 writes one: digits, with no leading zero.
function isIndex(token: string | undefined): token is string {
  return token !== undefined && /^(0|[1-9][0-9]*)$/.test(token);
}

const requestParts = new Map<string, StepField>([
  ["method", "method"],
  ["url", "url"],
  ["body", "body"],
  ["timeout_ms", "timeout"],
]);

// switchPlace is the place a pointer below a step's switch names: a case's
// condition, status or body, or the switch.
// The tokens after "switch" are sub, k and part: "cases", "1", "when".
function switchPlace(
  index: number,
  sub: string | undefined,
  k: string | undefined,
  part: string | undefined,
): Place {
  const step = { on: "step", index } as const;
  if (sub !== "cases" || !isIndex(k)) return { ...step, field: "switch" };
  const field =
    part === "when"
      ? "case_when"
      : part === "body"
        ? "case_body"
        : "case_status";
  return { ...step, field, case: Number(k) };
}

function stepPlace(index: number, [part, sub, name, end]: string[]): Place {
  const step = { on: "step", index } as const;
  if (
    part === "id" ||
    part === "name" ||
    part === "kind" ||
    part === "expr" ||
    part === "sample" ||
    part === "uses"
  )
    return { ...step, field: part };
  if (part === "with")
    return sub === undefined
      ? { ...step, field: "with" }
      : { ...step, field: "with", name: sub };
  if (part === "outputs")
    return !isIndex(sub)
      ? { ...step, field: "outputs" }
      : {
          ...step,
          field: name === "sample" ? "sample" : "outputs",
          output: Number(sub),
        };
  if (part === "switch") return switchPlace(index, sub, name, end);
  if (part === "unhandled")
    return { ...step, field: sub === "body" ? "unhandled_body" : "unhandled" };
  if (part !== "request") return step;
  if (sub === "headers" || sub === "query")
    return name === undefined
      ? { ...step, field: sub }
      : { ...step, field: sub, name };
  if (sub === "retry")
    return {
      ...step,
      field: name === "idempotent" ? "idempotent" : "attempts",
    };
  return { ...step, field: requestParts.get(sub ?? "") ?? "request" };
}

// requestTabOf is the tab of a step's Request a field is on (plan 13).
export function requestTabOf(field: StepField | undefined): string {
  switch (field) {
    case "headers":
    case "query":
    case "body":
      return field;
    case "timeout":
    case "attempts":
    case "idempotent":
      return "retry";
  }
  return "url";
}

// stepPartOf is the part of an HTTP step's panel a problem in it is on, as
// the editor's store names parts: a response's, by its block, or adding
// one, or else the request.
export function stepPartOf(place: Place, draft: Definition): string {
  if (place.on !== "step") return "request";
  if (place.output !== undefined) {
    const status = draft.nodes[place.index]?.outputs?.[place.output]?.status;
    return status === undefined ? "add" : String(status);
  }
  if (place.field === "sample") return "2xx";
  if (place.field === "outputs") return "add";
  if (place.field === "unhandled" || place.field === "unhandled_body")
    return "unhandled";
  if (place.field === "with" || place.field === "uses") return "with";
  if (place.case !== undefined) return `case:${place.case}`;
  return "request";
}

// follow finds a place, found in one draft, in another. A step is followed
// by its id and a connection by the steps it joins, so a problem stays on
// its step when an earlier one is deleted. A problem is about what was at
// its place when the server looked, so once that has changed, or the step
// was renamed or deleted, or the connection removed, it has no place: the
// next check says whether it's still wrong. A problem with the workflow as
// a whole stays until then.
export function follow(
  place: Place,
  from: Definition,
  to: Definition,
): Place | undefined {
  if (from === to) return place;
  const now = find(place, from, to);
  if (now === undefined || place.on === "workflow") return now;
  const was = partOf(from, place);
  const is = partOf(to, now);
  return was === is || JSON.stringify(was) === JSON.stringify(is)
    ? now
    : undefined;
}

function find(
  place: Place,
  from: Definition,
  to: Definition,
): Place | undefined {
  switch (place.on) {
    case "step": {
      const id = from.nodes[place.index]?.id;
      if (id === undefined) return undefined;
      if (to.nodes[place.index]?.id === id) return place;
      const [now, ...more] = to.nodes.flatMap((n, j) =>
        n.id === id ? [j] : [],
      );
      return now !== undefined && more.length === 0
        ? { ...place, index: now }
        : undefined;
    }
    case "connection": {
      const was = from.edges?.[place.index];
      if (!was) return undefined;
      const same = (e: Edge | undefined) =>
        e?.from === was.from && e?.to === was.to && e?.on === was.on;
      if (same(to.edges?.[place.index])) return place;
      const now = (to.edges ?? []).findIndex(same);
      return now < 0 ? undefined : { ...place, index: now };
    }
    default:
      return place;
  }
}

// partOf is what a place holds in a draft: the text, number or object a
// problem there is about.
function partOf(d: Definition, place: Place): unknown {
  switch (place.on) {
    case "step": {
      const n = d.nodes[place.index];
      const r = n?.request;
      switch (place.field) {
        case undefined:
          return n;
        case "id":
        case "name":
        case "kind":
        case "expr":
          return n?.[place.field];
        case "sample":
          return place.output === undefined
            ? n?.sample
            : n?.outputs?.[place.output]?.sample;
        case "outputs":
          return place.output === undefined
            ? n?.outputs
            : n?.outputs?.[place.output];
        case "request":
          return r;
        case "method":
        case "url":
        case "body":
          return r?.[place.field];
        case "timeout":
          return r?.timeout_ms;
        case "attempts":
        case "idempotent":
          return r?.retry;
        case "headers":
        case "query": {
          const map = r?.[place.field];
          return place.name === undefined ? map : map?.[place.name];
        }
        case "switch":
          return n?.switch;
        case "case_when":
        case "case_status":
        case "case_body": {
          const c = n?.switch?.cases?.[place.case ?? -1];
          return place.field === "case_when"
            ? c?.when
            : place.field === "case_status"
              ? c?.status
              : c?.body;
        }
        case "unhandled":
          return n?.unhandled;
        case "unhandled_body":
          return n?.unhandled?.body;
      }
      return undefined;
    }
    case "connection": {
      const e = d.edges?.[place.index];
      return place.field === undefined ? e : e?.[place.field];
    }
    case "response": {
      const r = d.response;
      const answer = r?.answers?.[place.answer ?? -1];
      switch (place.field) {
        case "output":
        case "output_schema":
          return d[place.field];
        case "answers":
          return r?.answers;
        case "from":
        case "on":
          return place.line === undefined
            ? answer?.lines
            : answer?.lines?.[place.line]?.[place.field];
        case "status":
        case "schema":
          return answer?.[place.field];
        case "errors":
          return r?.errors;
      }
      return undefined;
    }
    case "settings":
      return place.index === undefined
        ? d[place.field]
        : d.masked_input?.[place.index];
    default:
      return d;
  }
}

// The most steps a workflow may have (schema/workflow.yaml).
const MAX_STEPS = 200;

// calls says whether step i uses a workflow (plan 07).
const calls = (of: Definition, i: number) =>
  of.nodes[i]?.uses?.workflow !== undefined;

// say is what a problem means, in the screen's words: a step and a
// connection rather than a node and an edge, and what to do about it. Where
// the server's detail is the specific part, such as an expression's syntax
// error or which rule a URL broke, it's shown as sent.
export function say(problem: ProblemError, of: Definition): string {
  const place = placeOfProblem(problem);
  switch (problem.code) {
    case "no_answer":
      return "No answer follows: join it to an answer, or to a step that leads to one.";
    case "no_answers":
      return "Add an answer, and join the step that gives it.";
    case "unknown_upstream":
      return "The library has no such upstream at that version: pick another, or delete the step.";
    case "unknown_workflow":
      return "There's no such workflow at that revision: pick another, or delete the step.";
    case "uses_itself":
      return "A workflow can't use itself, or a workflow that uses it: pick another, or delete the step.";
    case "own_request":
      return "Save it as an upstream: Publish takes only steps that use one.";
    case "unknown_parameter":
      if (place.on !== "step" || place.field !== "with")
        return sentence(problem.detail);
      return calls(of, place.index)
        ? `The workflow takes no input field ${place.name ?? ""}: remove this value.`
        : `The upstream has no parameter ${place.name ?? ""}: remove this value.`;
    case "unhandled_undecided":
      return "Join its Unhandled to a step or an answer, or let it fail the run.";
    case "unhandled_both":
      return "Its Unhandled has a line and fails the run: keep one.";
    case "required":
      if (
        place.on === "step" &&
        place.field === "with" &&
        calls(of, place.index)
      )
        return "Give the input field a value.";
      return required(place) ?? sentence(problem.detail);
    case "invalid_id":
      return ID_RULE;
    case "duplicate_id":
      return ID_TAKEN;
    case "invalid_kind": {
      const kind = place.on === "step" ? of.nodes[place.index]?.kind : "";
      return `The editor doesn't know steps of the kind “${kind}”.`;
    }
    case "not_allowed": {
      if (tokens(problem.pointer).at(-1) === "unhandled")
        return "A line leaves from one block: one of the step's responses, or its Unhandled.";
      if (place.on === "response") return responseNotAllowed(place.field);
      if (place.on === "connection")
        return place.field === "required"
          ? "An HTTP step needs every connection into it, so none is marked required: that's for a transform step's."
          : "A transform step has no responses for a connection to leave from.";
      if (place.on === "step" && place.field === "switch")
        return of.nodes[place.index]?.kind === "http"
          ? "An HTTP step sends a request, and has no cases."
          : "A transform step has an expression or cases, not both.";
      if (place.on === "step" && place.field === "expr")
        return "An HTTP step sends a request, and has no expression.";
      if (place.on === "step" && place.field === "sample")
        return place.output === undefined
          ? "A transform step's value comes from its expression, so it has no sample."
          : "A response's sample takes the response's status.";
      if (place.on === "step" && place.field === "outputs")
        return "A transform step gives one value, so it has no other responses.";
      return "A transform step has an expression, and sends no request.";
    }
    case "invalid_status":
      if (
        place.on === "response" ||
        (place.on === "step" &&
          place.field !== "outputs" &&
          place.field !== "sample")
      )
        return "A status from 200 to 599.";
      return place.on === "step" && place.field === "outputs"
        ? "A status from 300 to 599: 2xx is every HTTP step's."
        : "A status from 200 to 299: this is the 2xx response.";
    case "duplicate_output":
      return place.on === "step" && place.field === "case_status"
        ? "Another case of this step exits with this status: give this one its own, or join their conditions with or."
        : "This step already has a response for that status.";
    case "duplicate_answer":
      return "Another answer already has this status.";
    case "other_status": {
      const l = lineOf(place, of);
      return `${l?.from}'s case exits with ${l?.on}, so its line joins the ${l?.on} answer: draw it there instead.`;
    }
    case "dead_line": {
      const l = lineOf(place, of);
      const first = (of.response?.answers ?? []).find((a) =>
        (a.lines ?? []).some(
          (m) => m.from === l?.from && outputOf(m) === outputOf(l ?? {}),
        ),
      )?.status;
      return `${l?.from} gives ${first} from this point, above, so this line never answers: remove one.`;
    }
    case "duplicate_line":
      return "Joined to this answer twice: remove one.";
    case "never_answers":
      // It starts with the step's id, which stays as it's written.
      return `${problem.detail}. Remove one of the two lines, or move this answer above that one.`;
    case "never_runs":
      // It starts with the step's id, which stays as it's written.
      return place.on === "step" && of.nodes[place.index]?.kind === "transform"
        ? `${problem.detail}. It runs only when every line into it marked required is taken; to run it after whichever comes, mark none of them required.`
        : `${problem.detail}. It runs only when every line into it is taken; to run it after whichever comes, join them to a transform first.`;
    case "never_taken": {
      // It starts with the step's id, which stays as it's written.
      const to =
        place.on === "connection" ? of.edges?.[place.index]?.to : undefined;
      return `${problem.detail}. To run ${to} after whichever line comes, mark none of its lines required; or remove this one.`;
    }
    case "unknown_output": {
      const line =
        place.on === "response"
          ? lineOf(place, of)
          : place.on === "connection"
            ? of.edges?.[place.index]
            : undefined;
      const cases = of.nodes.some((n) => n.id === line?.from && n.switch);
      const has = cases
        ? `${line?.from} has no case exiting with ${line?.on}.`
        : `${line?.from} has no ${line?.on} response.`;
      return place.on === "response"
        ? `${has} Join this answer from another of its points.`
        : `${has} Add one with ${cases ? "+ Case" : "+ Add"} on the step, or draw the connection from another.`;
    }
    case "invalid_method":
      return "Pick GET, HEAD, POST, PUT, PATCH or DELETE.";
    case "placeholder_in_host":
      return "Move the {{ }} into the path or the query: the scheme, host and port can't change from run to run.";
    case "reserved_header": {
      const name = place.on === "step" ? place.name : "";
      return `Conduit sets ${name} on every call, to stop a workflow calling itself for ever: remove it.`;
    }
    case "invalid_header_name": {
      const name = place.on === "step" ? place.name : "";
      return `“${name}” can't be a header name: use letters, digits and hyphens.`;
    }
    case "invalid_timeout":
      return TIMEOUT_RULE;
    case "invalid_retry":
      return ATTEMPTS_RULE;
    case "self_edge":
      return "A step can't connect to itself.";
    case "duplicate_edge":
      return "Another connection already joins these two steps.";
    case "cycle":
      return "This connection closes a loop, so a step would wait for itself.";
    case "unknown_node": {
      if (place.on === "response")
        return `No step has the id “${lineOf(place, of)?.from}”.`;
      const [, k, end] = tokens(problem.pointer);
      const edge = of.edges?.[Number(k)];
      return `No step has the id “${end === "from" ? edge?.from : edge?.to}”.`;
    }
    case "too_many_nodes":
      return `A workflow has at most ${MAX_STEPS} steps; this one has ${of.nodes.length}.`;
    case "invalid_schema":
      return schemaError(problem.detail);
    default:
      return sentence(problem.detail);
  }
}

// lineOf is the line into an answer a problem in the response is about.
function lineOf(place: Place, of: Definition) {
  return place.on === "response"
    ? of.response?.answers?.[place.answer ?? -1]?.lines?.[place.line ?? -1]
    : undefined;
}

// responseNotAllowed is what's wrong with the part of the response a
// not_allowed problem is about.
function responseNotAllowed(field: ResponseField): string {
  switch (field) {
    case "on":
      return "A transform step has one point, so its line into an answer names no response.";
    default:
      return "A workflow with a response has no output: the steps joined to its answers give them.";
  }
}

// A line from a step with cases leaves one of them.
const FROM_A_CASE =
  "A line from a step with cases leaves one of them: draw it from a case's point.";

function required(place: Place): string | undefined {
  if (place.on === "connection")
    return place.field === "on"
      ? FROM_A_CASE
      : "A connection needs a step at each end.";
  if (place.on === "response")
    switch (place.field) {
      case "on":
        return FROM_A_CASE;
      case "from":
        return "Join a step to this answer: drag from the step's point to the answer's.";
      case "answers":
        return "Add an answer: a status the API gives.";
      case "status":
        return "Give the answer a status.";
      case "errors":
        return "Write the error body, or use problem details.";
      default:
        return undefined;
    }
  if (place.on !== "step") return undefined;
  switch (place.field) {
    case "id":
      return "Give the step an id.";
    case "kind":
      return "Give the step a kind: HTTP or transform.";
    case "request":
      return "An HTTP step needs a request.";
    case "expr":
      return "Add an expression.";
    case "unhandled_body":
      return "Write its body, or remove it.";
    case "with":
      return "Give the parameter a value.";
    case "method":
      return "Pick a method.";
    case "url":
      return "Add a URL.";
    case "sample":
      return "Add the sample's body; null for none.";
    case "outputs":
      return "Give the response a status.";
    case "case_when":
      return "Add a condition.";
    case "case_status":
      return "Give it a status.";
    case "switch":
      return "Add a case: a step with cases needs one.";
    default:
      return undefined;
  }
}

// schemaError picks, from the schema compiler's report, the first line that
// says what's wrong rather than which rule failed: "- at '/type': value must
// be one of …". The report opens with the schema's made-up base URL, which
// means nothing here. A report of another shape is shown as it is.
function schemaError(detail: string): string {
  for (const line of detail.split("\n")) {
    const [, at, what] = /^\s*- at '([^']*)': (.*)$/.exec(line) ?? [];
    if (what === undefined || /^'\w+' failed$/.test(what)) continue;
    return sentence(
      `Not a valid JSON Schema: ${at ? `at ${at}, ` : ""}${what}`,
    );
  }
  return sentence(detail);
}

// sentence makes the server's detail, written as a Go error, a sentence: a
// capital first and a full stop last.
function sentence(text: string): string {
  const s = text.charAt(0).toUpperCase() + text.slice(1);
  return /[.!?]$/.test(s) ? s : `${s}.`;
}

// The order of the problems list: steps in the definition's order, then
// connections, the response, the settings and the workflow as a whole.
const order = { step: 0, connection: 1, response: 2, settings: 3, workflow: 4 };

function rank(p: Place): [number, number] {
  return [order[p.on], "index" in p ? (p.index ?? 0) : 0];
}

// Kept per draft, so every selector reading the problems in one render
// shares one list, and a list that hasn't changed keeps its identity.
const placed = new WeakMap<Definition, { check: Check; found: Found[] }>();

// problemsIn is what a check found, placed in the draft as it is now. A
// problem whose place has gone since waits for the next check.
export function problemsIn(check: Check, draft: Definition): Found[] {
  const kept = placed.get(draft);
  if (kept?.check === check) return kept.found;
  const found = check.problems
    .flatMap((p) => {
      const place = follow(placeOfProblem(p), check.of, draft);
      return place ? [{ place, code: p.code, message: say(p, check.of) }] : [];
    })
    .sort((a, b) => {
      const [x, i] = rank(a.place);
      const [y, j] = rank(b.place);
      return x - y || i - j;
    });
  placed.set(draft, { check, found });
  return found;
}
