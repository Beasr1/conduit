import { expect, test } from "vitest";

import {
  addAnswer,
  addCase,
  addNode,
  addOutput,
  canConnect,
  canJoin,
  connect,
  joinAnswer,
  joinedTo,
  leaveLines,
  moveAnswer,
  mentions,
  move,
  moveCase,
  NODE_ID,
  outputToStep,
  reads,
  removeAnswer,
  removeCase,
  removeEdges,
  removeNodes,
  removeOutput,
  renameNode,
  setAnswerSchema,
  setField,
  setErrorBody,
  setStepFails,
  setStepUnhandled,
  setCaseStatus,
  toCases,
  updateCase,
  updateEdge,
  updateNode,
} from "@/features/editor/edits";
import { NODE_WIDTH, UNHANDLED } from "@/features/editor/flow";
import type { components } from "@/gen/schema";
import { specExample as spec } from "@/test/fixtures";

type Definition = components["schemas"]["Definition"];

test.each([
  ["user", "crm", true],
  ["orders", "prefs", true],
  ["crm", "user", false], // would close a cycle through orders
  ["prefs", "user", false],
  ["user", "user", false], // a node can't be its own parent
  ["user", "orders", false], // already joined
])("connecting %s to %s allowed: %s", (from, to, allowed) => {
  expect(canConnect(spec, from, to)).toBe(allowed);
});

test("connect adds the edge and leaves the draft it was given alone", () => {
  const before = structuredClone(spec);
  const after = connect(spec, "user", "crm");
  expect(after.edges).toContainEqual({ from: "user", to: "crm" });
  expect(spec).toEqual(before);
});

// user answers 2xx or 404, and orders follows the 2xx.
const branched: Definition = {
  ...spec,
  nodes: spec.nodes.map((n) =>
    n.id === "user" ? { ...n, outputs: [{ status: 404 }, { status: 409 }] } : n,
  ),
};

test("two steps are joined once per output", () => {
  expect(canConnect(branched, "user", "orders", 404)).toBe(true);
  const joined = connect(branched, "user", "orders", 404);
  expect(joined.edges).toContainEqual({ from: "user", to: "orders", on: 404 });
  expect(canConnect(joined, "user", "orders", 404)).toBe(false);
  expect(canConnect(joined, "user", "orders")).toBe(false);
});

test("a step's Unhandled is joined as an output of its own", () => {
  // To a step: beside the same step on 2xx, and only once.
  expect(canConnect(branched, "user", "orders", UNHANDLED)).toBe(true);
  const joined = connect(branched, "user", "orders", UNHANDLED);
  expect(joined.edges).toContainEqual({
    from: "user",
    to: "orders",
    unhandled: true,
  });
  expect(canConnect(joined, "user", "orders", UNHANDLED)).toBe(false);
  // To an answer: a transform's picks nothing, so it stays an expression.
  const respond = answering.nodes.length - 1;
  const both = joinAnswer(
    joinAnswer(addAnswer(answering, 500), 0, "respond"),
    2,
    "respond",
    UNHANDLED,
  );
  expect(both.response?.answers?.[2]).toEqual({
    status: 500,
    lines: [{ from: "respond", unhandled: true }],
  });
  expect(both.nodes[respond]).toEqual(answering.nodes[respond]);
  // Joined to a second answer, it moves there, as one block gives one
  // answer (plan 14), and still picks nothing.
  const moved = joinAnswer(addAnswer(both, 503), 3, "respond", UNHANDLED);
  expect(moved.nodes[respond]).toEqual(answering.nodes[respond]);
  expect(joinedTo(moved, "respond", UNHANDLED)).toEqual([3]);
  expect(joinedTo(both, "respond")).toEqual([0]);
  expect(joinedTo(both, "respond", UNHANDLED)).toEqual([2]);
  // Leaving it takes the line away; the answer stays.
  expect(
    leaveLines(both, both.response?.answers?.[2]?.lines ?? []).response
      ?.answers?.[2],
  ).toStrictEqual({ status: 500 });
});

test("an output is added at the end, and removed with its connections", () => {
  const user = branched.nodes.findIndex((n) => n.id === "user");
  const added = addOutput(branched, user, 500);
  expect(added.nodes[user]?.outputs?.map((o) => o.status)).toEqual([
    404, 409, 500,
  ]);
  const removed = removeOutput(
    connect(connect(added, "user", "crm", 404), "user", "crm", 409),
    user,
    404,
  );
  expect(removed.nodes[user]?.outputs?.map((o) => o.status)).toEqual([
    409, 500,
  ]);
  expect(removed.edges?.filter((e) => e.from === "user")).toEqual([
    { from: "user", to: "orders" },
    { from: "user", to: "prefs" },
    { from: "user", to: "crm", on: 409 },
  ]);
});

// answering has a 200 and a 404 answer, and no line into either yet.
const answering: Definition = {
  ...branched,
  nodes: [
    ...branched.nodes,
    { id: "respond", kind: "transform", expr: "nodes.crm.body" },
  ],
  response: { answers: [{ status: 200 }, { status: 404 }] },
};

test("an answer takes lines from any number of steps, each once", () => {
  expect(canJoin(answering, 0, "user", 404)).toBe(true);
  const joined = joinAnswer(joinAnswer(answering, 1, "user", 404), 1, "crm");
  expect(joined.response?.answers?.[1]).toEqual({
    status: 404,
    lines: [{ from: "user", on: 404 }, { from: "crm" }],
  });
  expect(canJoin(joined, 1, "user", 404)).toBe(false);
  expect(joinAnswer(joined, 1, "user", 404)).toBe(joined);
  expect(joinedTo(joined, "user", 404)).toEqual([1]);
  expect(joinedTo(joined, "user")).toEqual([]);
  expect(canJoin(answering, 7, "user")).toBe(false);
});

test("one output gives one answer: joined to another, its line moves there", () => {
  const moved = joinAnswer(joinAnswer(answering, 0, "crm"), 1, "crm");
  expect(moved.response?.answers).toEqual([
    { status: 200 },
    { status: 404, lines: [{ from: "crm" }] },
  ]);
});

test("answers move up and down, as a run tries them in order", () => {
  expect(
    moveAnswer(answering, 1, 0).response?.answers?.map((a) => a.status),
  ).toEqual([404, 200]);
  expect(moveAnswer(answering, 0, 0)).toBe(answering);
  expect(moveAnswer(answering, 1, 2)).toBe(answering);
  expect(moveAnswer(answering, 5, 0)).toBe(answering);
});

test("lines leave by identity, several from one answer at once", () => {
  const joined = joinAnswer(
    joinAnswer(joinAnswer(answering, 1, "user", 404), 1, "crm"),
    1,
    "orders",
  );
  const lines = joined.response?.answers?.[1]?.lines ?? [];
  expect(
    leaveLines(
      joined,
      lines.filter((_, j) => j !== 1),
    ).response?.answers?.[1],
  ).toEqual({ status: 404, lines: [{ from: "crm" }] });
  expect(leaveLines(joined, [])).toBe(joined);
});

test("a transform joined to a second answer picks between them with cases, each answer on its own case's exit", () => {
  const respond = answering.nodes.length - 1;
  const first = joinAnswer(answering, 0, "respond");
  expect(first.nodes[respond]).toEqual(answering.nodes[respond]);
  const second = joinAnswer(first, 1, "respond");
  expect(second.nodes[respond]).toEqual({
    id: "respond",
    kind: "transform",
    switch: {
      cases: [
        { when: "", status: 200, body: "nodes.crm.body" },
        { when: "", status: 404 },
      ],
    },
  });
  expect(second.response?.answers).toEqual([
    { status: 200, lines: [{ from: "respond", on: 200 }] },
    { status: 404, lines: [{ from: "respond", on: 404 }] },
  ]);
  // One with cases is joined from an exit, and its cases stay as they are;
  // the exit's line moves, as one exit gives one answer (plan 14).
  const third = joinAnswer(addAnswer(second, 409), 2, "respond", 404);
  expect(third.nodes[respond]).toEqual(second.nodes[respond]);
  expect(third.response?.answers).toEqual([
    { status: 200, lines: [{ from: "respond", on: 200 }] },
    { status: 404 },
    { status: 409, lines: [{ from: "respond", on: 404 }] },
  ]);
});

test("leaving a line takes it; the answer stays", () => {
  const joined = joinAnswer(
    setAnswerSchema(answering, 0, { type: "object" }),
    0,
    "crm",
  );
  expect(
    leaveLines(joined, joined.response?.answers?.[0]?.lines ?? []).response
      ?.answers?.[0],
  ).toStrictEqual({ status: 200, schema: { type: "object" } });
  // Nothing to leave changes nothing, nor does a line that isn't there.
  expect(leaveLines(answering, [])).toBe(answering);
  expect(leaveLines(joined, [{ from: "crm" }])).toBe(joined);
});

test("answers are added at the end, their schemas set, and removed by place", () => {
  const three = addAnswer(answering, 409);
  expect(three.response?.answers?.map((a) => a.status)).toEqual([
    200, 404, 409,
  ]);
  const typed = setAnswerSchema(three, 1, { type: "object" });
  expect(typed.response?.answers?.[1]).toEqual({
    status: 404,
    schema: { type: "object" },
  });
  expect(setAnswerSchema(typed, 1, { type: "object" })).toBe(typed);
  expect(
    setAnswerSchema(typed, 1, undefined).response?.answers?.[1],
  ).toStrictEqual({ status: 404 });
  expect(removeAnswer(typed, 0).response?.answers).toEqual([
    { status: 404, schema: { type: "object" } },
    { status: 409 },
  ]);
  // A response left with neither an answer nor an error body goes.
  expect(removeAnswer(addAnswer(spec, 200), 0)).not.toHaveProperty("response");
  expect(
    removeAnswer(setErrorBody(addAnswer(spec, 200), "1"), 0).response,
  ).toEqual({ answers: [], errors: { body: "1" } });
});

test("a step's Unhandled body is set, changed and taken away", () => {
  const set = setStepUnhandled(spec, 3, "{ 'down': true }");
  expect(set.nodes[3]?.unhandled).toEqual({ body: "{ 'down': true }" });
  expect(spec.nodes[3]).not.toHaveProperty("unhandled");
  expect(setStepUnhandled(set, 3, "{ 'down': true }")).toBe(set);
  expect(setStepUnhandled(set, 3, undefined).nodes[3]).toEqual(spec.nodes[3]);
  expect(setStepUnhandled(spec, 3, undefined)).toBe(spec);
  expect(setStepUnhandled(spec, 9, "1")).toBe(spec);
});

test("a step fails the run on purpose, until a line leaves its Unhandled", () => {
  const user = spec.nodes.findIndex((n) => n.id === "user");
  const fails = setStepFails(setStepUnhandled(spec, user, "1"), user, true);
  // Its body stays, for when it doesn't.
  expect(fails.nodes[user]?.unhandled).toEqual({ fail: true, body: "1" });
  expect(setStepFails(fails, user, true)).toBe(fails);
  expect(setStepFails(fails, user, false).nodes[user]?.unhandled).toEqual({
    body: "1",
  });
  expect(
    setStepFails(setStepFails(spec, user, true), user, false).nodes[user],
  ).toEqual(spec.nodes[user]);
  expect(setStepFails(spec, user, false)).toBe(spec);
  expect(setStepFails(spec, 99, true)).toBe(spec);
  // A line from its Unhandled, to a step or an answer, takes its failures
  // instead (plan 12); one from a response leaves it failing.
  const failing = setStepFails(spec, user, true);
  expect(connect(failing, "user", "crm", UNHANDLED).nodes[user]).toEqual(
    spec.nodes[user],
  );
  expect(connect(failing, "user", "crm").nodes[user]?.unhandled).toEqual({
    fail: true,
  });
  expect(
    joinAnswer(addAnswer(failing, 500), 0, "user", UNHANDLED).nodes[user],
  ).toEqual(spec.nodes[user]);
  expect(
    joinAnswer(addAnswer(failing, 200), 0, "user").nodes[user]?.unhandled,
  ).toEqual({ fail: true });
});

test("the error body is set, changed and taken away", () => {
  const set = setErrorBody(spec, "{ 'error': error.detail }");
  expect(set.response).toEqual({
    errors: { body: "{ 'error': error.detail }" },
  });
  expect(setErrorBody(set, "{ 'error': error.detail }")).toBe(set);
  expect(setErrorBody(set, undefined)).not.toHaveProperty("response");
  expect(setErrorBody(answering, undefined)).toBe(answering);
});

test("answers' lines go with their step, and with its outputs", () => {
  const user = branched.nodes.findIndex((n) => n.id === "user");
  const joined = joinAnswer(joinAnswer(answering, 1, "user", 404), 0, "user");
  expect(
    renameNode(joined, user, "person").response?.answers?.map((a) =>
      a.lines?.map((l) => l.from),
    ),
  ).toEqual([["person"], ["person"]]);
  expect(removeNodes(joined, [user]).response?.answers).toEqual([
    { status: 200 },
    { status: 404 },
  ]);
  expect(removeOutput(joined, user, 409).response).toEqual(joined.response);
  expect(removeOutput(joined, user, 404).response?.answers).toEqual([
    { status: 200, lines: [{ from: "user" }] },
    { status: 404 },
  ]);
});

test("a switch's cases are added, changed, moved and removed, their lines going along", () => {
  const respond = answering.nodes.length - 1;
  const cased = toCases(answering, respond, 200);
  expect(cased.nodes[respond]).toEqual({
    id: "respond",
    kind: "transform",
    switch: { cases: [{ when: "", status: 200, body: "nodes.crm.body" }] },
  });
  // A step's lines leave the first case's exit once it has cases.
  const next = connect(answering, "respond", "orders");
  expect(toCases(next, respond, 201).edges?.at(-1)).toEqual({
    from: "respond",
    to: "orders",
    on: 201,
  });
  const two = addCase(addCase(cased, respond, 404, "missing"), respond, 409);
  expect(two.nodes[respond]?.switch?.cases?.[1]).toEqual({
    name: "missing",
    when: "",
    status: 404,
  });
  // A case's status changed takes the lines leaving its exit along; one it
  // has already changes nothing.
  const joined = joinAnswer(two, 1, "respond", 404);
  const renumbered = setCaseStatus(joined, respond, 1, 410);
  expect(renumbered.nodes[respond]?.switch?.cases?.[1]?.status).toBe(410);
  expect(renumbered.response?.answers?.[1]).toEqual({
    status: 404,
    lines: [{ from: "respond", on: 410 }],
  });
  expect(setCaseStatus(joined, respond, 1, 404)).toBe(joined);
  // Removed, a case takes the lines leaving its exit.
  expect(removeCase(renumbered, respond, 1).response?.answers?.[1]).toEqual({
    status: 404,
  });
  const changed = updateCase(two, respond, 2, (c) => ({
    ...c,
    when: "nodes.crm.status = 409",
  }));
  expect(changed.nodes[respond]?.switch?.cases?.slice(1)).toEqual([
    { name: "missing", when: "", status: 404 },
    { when: "nodes.crm.status = 409", status: 409 },
  ]);
  const moved = moveCase(changed, respond, 2, 0);
  expect(moved.nodes[respond]?.switch?.cases?.map((c) => c.status)).toEqual([
    409, 200, 404,
  ]);
  expect(moveCase(changed, respond, 0, 5)).toBe(changed);
  expect(
    removeCase(moved, respond, 0).nodes[respond]?.switch?.cases?.map(
      (c) => c.status,
    ),
  ).toEqual([200, 404]);
  // A step without cases has none to change.
  expect(addCase(answering, respond, 404)).toBe(answering);
});

test("an output moves into a step, respond, joined to the response's one answer, 200", () => {
  const draft: Definition = {
    ...branched,
    output: "{ 'user': nodes.user.body, 'crm': nodes.crm.body }",
    output_schema: { type: "object" },
    ui: { positions: { user: { x: 0, y: 100 }, crm: { x: 600, y: 300 } } },
  };
  const { draft: moved, step } = outputToStep(draft);
  expect(step).toBe("respond");
  expect(moved).not.toHaveProperty("output");
  expect(moved).not.toHaveProperty("output_schema");
  expect(moved.nodes.at(-1)).toEqual({
    id: "respond",
    kind: "transform",
    expr: draft.output,
  });
  // It runs after the 2xx of each step the output reads.
  expect(moved.edges?.slice(draft.edges?.length)).toEqual([
    { from: "user", to: "respond" },
    { from: "crm", to: "respond" },
  ]);
  expect(moved.response).toEqual({
    answers: [
      { status: 200, lines: [{ from: "respond" }], schema: { type: "object" } },
    ],
  });
  // After the rightmost step it reads, level with their middle.
  expect(moved.ui?.positions?.respond).toEqual({
    x: 600 + NODE_WIDTH + 80,
    y: 200,
  });
  expect(draft).not.toHaveProperty("response");
});

test("an output moves only once, into a step whose id is free", () => {
  expect(outputToStep(spec)).toEqual({ draft: spec });
  const both: Definition = {
    ...spec,
    output: "1",
    response: { answers: [{ status: 200, lines: [{ from: "crm" }] }] },
  };
  expect(outputToStep(both).draft).toBe(both);
  const taken: Definition = {
    ...spec,
    nodes: [...spec.nodes, { id: "respond", kind: "transform", expr: "1" }],
    output: "nodes.respond.body",
  };
  const { draft, step } = outputToStep(taken);
  expect(step).toBe("respond_2");
  expect(draft.edges?.at(-1)).toEqual({ from: "respond", to: "respond_2" });
  // With nothing placed, the layout places it.
  expect(draft.ui).toBeUndefined();
});

test("a node is added where it was put, at a whole position", () => {
  const after = addNode(
    spec,
    { id: "notify", kind: "transform", expr: "1" },
    { x: 10.4, y: 20.6 },
  );
  expect(after.nodes.at(-1)?.id).toBe("notify");
  expect(after.ui?.positions?.notify).toEqual({ x: 10, y: 21 });
});

test("a drag stores where each node ended up", () => {
  const after = move(spec, {
    user: { x: 5.5, y: -3.2 },
    crm: { x: 900, y: 0 },
  });
  expect(after.ui?.positions).toEqual({
    user: { x: 6, y: -3 },
    crm: { x: 900, y: 0 },
  });
});

test("removing edges goes by their places in the list", () => {
  const after = removeEdges(spec, [0, 3]);
  expect(after.edges).toEqual([
    { from: "user", to: "prefs" },
    { from: "orders", to: "crm" },
  ]);
});

test("removing a node takes its edges and position with it", () => {
  const placed = move(spec, { orders: { x: 1, y: 2 }, crm: { x: 3, y: 4 } });
  const after = removeNodes(placed, [1]); // orders
  expect(after.nodes.map((n) => n.id)).toEqual(["user", "prefs", "crm"]);
  expect(after.edges).toEqual([
    { from: "user", to: "prefs" },
    { from: "prefs", to: "crm" },
  ]);
  expect(after.ui?.positions).toEqual({ crm: { x: 3, y: 4 } });
});

test("removing one of two nodes that share an id keeps the id's edges", () => {
  const draft: Definition = {
    nodes: [
      { id: "a", kind: "transform", expr: "1" },
      { id: "a", kind: "transform", expr: "2" },
      { id: "b", kind: "transform", expr: "3" },
    ],
    edges: [
      { from: "a", to: "b" },
      { from: "b", to: "ghost" },
    ],
  };
  const after = removeNodes(draft, [1]);
  expect(after.nodes).toHaveLength(2);
  expect(after.edges).toEqual(draft.edges);
});

test("an update that changes nothing gives back the same draft", () => {
  expect(updateNode(spec, 3, (n) => ({ ...n }))).toBe(spec);
  const after = updateNode(spec, 3, (n) => ({ ...n, id: "contacts" }));
  expect(after.nodes[3]?.id).toBe("contacts");
  expect(spec.nodes[3]?.id).toBe("crm");
});

test("an edge's condition is set in its place; an unchanged edge changes nothing", () => {
  expect(updateEdge(spec, 3, (e) => ({ ...e }))).toBe(spec);
  const after = updateEdge(spec, 3, (e) => ({ ...e, when: "true" }));
  expect(after.edges?.[3]).toEqual({ from: "prefs", to: "crm", when: "true" });
  expect(spec.edges?.[3]?.when).toBeUndefined();
});

test("a workflow field is set, removed, and left alone when it's the same", () => {
  const set = setField(spec, "output", "nodes.crm.body");
  expect(set.output).toBe("nodes.crm.body");
  expect(setField(set, "output", "nodes.crm.body")).toBe(set);
  expect("output" in setField(set, "output", undefined)).toBe(false);
  expect(setField(spec, "input_schema", undefined)).toBe(spec);
});

test("reads names the steps an expression reads, in the definition's order", () => {
  expect(
    reads(spec, '{ "c": nodes.crm.body, "u": nodes.user.body.id }'),
  ).toEqual(["user", "crm"]);
  expect(reads(spec, "nodes.users.body")).toEqual([]);
  expect(reads(spec, undefined)).toEqual([]);
});

test("renaming a node takes its edges and position with it", () => {
  const placed = move(spec, { user: { x: 1, y: 2 } });
  const after = renameNode(placed, 0, "person");
  expect(after.nodes[0]?.id).toBe("person");
  expect(after.edges).toEqual([
    { from: "person", to: "orders" },
    { from: "person", to: "prefs" },
    { from: "orders", to: "crm" },
    { from: "prefs", to: "crm" },
  ]);
  expect(after.ui?.positions).toEqual({ person: { x: 1, y: 2 } });
});

test("renaming one of two nodes that share an id leaves the id's edges", () => {
  const draft: Definition = {
    nodes: [
      { id: "a", kind: "transform", expr: "1" },
      { id: "a", kind: "transform", expr: "2" },
      { id: "b", kind: "transform", expr: "3" },
    ],
    edges: [{ from: "a", to: "b" }],
  };
  const after = renameNode(draft, 1, "c");
  expect(after.nodes.map((n) => n.id)).toEqual(["a", "c", "b"]);
  expect(after.edges).toEqual(draft.edges);
});

test("mentions finds every place that still reads a node by its id", () => {
  const draft: Definition = {
    nodes: [
      {
        id: "crm",
        kind: "http",
        request: {
          method: "POST",
          url: "https://crm.example.com/{{ nodes.user.body.id }}",
          headers: { "X-User": "{{ nodes.user.body.name }}" },
          body: "nodes.users.body",
        },
      },
      { id: "merge", kind: "transform", expr: "nodes.user.body" },
    ],
    edges: [{ from: "crm", to: "merge", when: "nodes.user.status = 200" }],
    output: "nodes.merge.body",
  };
  expect(mentions(draft, "user")).toEqual([
    "crm's URL",
    "crm's headers",
    "merge's expression",
    "the condition on the connection from crm to merge",
  ]);
  expect(mentions(draft, "merge")).toEqual(["the workflow's output"]);
  expect(mentions(draft, "a(b")).toEqual([]);
});

test("mentions finds a step read in cases, and in an Unhandled body", () => {
  const draft: Definition = {
    nodes: [
      {
        id: "check",
        kind: "transform",
        switch: {
          cases: [
            { name: "found", when: "nodes.user.status = 200", status: 200 },
            { when: "true", status: 404, body: "nodes.user.body.error" },
            { when: "true", status: 500, body: "'none'" },
          ],
        },
        unhandled: { body: "{ 'id': nodes.user.body.id }" },
      },
    ],
    response: {
      answers: [{ status: 200, lines: [{ from: "check", on: 200 }] }],
      errors: { body: "nodes.user.body" },
    },
  };
  expect(mentions(draft, "user")).toEqual([
    "check's case found",
    "check's Case 2",
    "check's Unhandled body",
    "the error body",
  ]);
});

test.each([
  ["fetch_user", true],
  ["a", true],
  ["Fetch", false],
  ["1st", false],
  ["has-dash", false],
  ["", false],
])("%j is a node id: %s", (id, ok) => {
  expect(NODE_ID.test(id)).toBe(ok);
});
