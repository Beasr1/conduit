import {
  Background,
  Controls,
  type FinalConnectionState,
  Panel,
  ReactFlow,
  useReactFlow,
  useStore,
  type XYPosition,
} from "@xyflow/react";
import { useEffect, useMemo, useState } from "react";

import { useReadOnly } from "@/components/read-only";
import { Button } from "@/components/ui/button";
import { AddNodeDialog } from "@/features/editor/components/add-node-dialog";
import { ChangesButton } from "@/features/editor/components/changes-panel";
import { nodeTypes } from "@/features/editor/components/nodes";
import {
  ProblemMark,
  problemsSaid,
} from "@/features/editor/components/problem-mark";
import { Tour } from "@/features/editor/components/tour";
import {
  canConnect,
  canJoin,
  connect,
  joinAnswer,
  leaveLines,
  removeEdges,
  removeNodes,
} from "@/features/editor/edits";
import {
  type FlowEdge,
  type FlowNode,
  NODE_HEIGHT,
  NODE_WIDTH,
  onOf,
  outputOf,
  RESPONSE,
  responseCard,
  toFlow,
  UNHANDLED,
} from "@/features/editor/flow";
import {
  useProblemCount,
  useProblems,
} from "@/features/editor/hooks/use-problems";
import { useRun, useRunSteps } from "@/features/editor/hooks/use-runs";
import {
  runSaid,
  said,
  type StepRun,
  takenOf,
  tookLine,
} from "@/features/editor/runs";
import { type Refused, useEditor } from "@/features/editor/store";

// The room kept between a picked step and the canvas's edge.
const MARGIN = 24;

// Fitting the workflow in view never zooms past its own size, so a small one
// keeps its text at the type scale's sizes rather than doubling them.
const FIT = { maxZoom: 1 };

// What a screen reader is told it can do with a step or a connection, in
// the screen's words, where React Flow says "node" and "edge". React Flow
// tells a step its "keyboardDisabled" text while the keyboard works on the
// canvas, as it does here. A picked step moves 5 px a press of an arrow
// key, 20 with Shift, and what's announced says which way, where React
// Flow gave the place it moved from as the new one.
const TOLD = {
  "node.a11yDescription.keyboardDisabled":
    "Press Enter or Space to select a step. You can then move it with the arrow keys, further with Shift, press Delete to remove it, or Escape to cancel.",
  "node.a11yDescription.ariaLiveMessage": ({
    direction,
  }: {
    direction: string;
  }) => `Moved ${direction}.`,
  "edge.a11yDescription.default":
    "Press Enter or Space to select a connection. You can then press Delete to remove it, or Escape to cancel.",
};
// Read-only, nothing can be moved or removed.
const TOLD_READ_ONLY = {
  ...TOLD,
  "node.a11yDescription.keyboardDisabled":
    "Press Enter or Space to select a step, or Escape to cancel.",
  "edge.a11yDescription.default":
    "Press Enter or Space to select a connection, or Escape to cancel.",
};
// The response is never moved or removed: what's told on it is its own.
const RESPONSE_TOLD = "canvas-response-told";

// named is a card's name with what's marked on it: its problems, and how it
// went in the run shown, as the card says it.
function named(name: string, problems: number, run: string | undefined) {
  const marked = problems > 0 ? `${name} ${problemsSaid(problems)}` : name;
  return run === undefined ? marked : `${marked}, in this run: ${run}`;
}

// Canvas draws the draft of workflow and turns what's done on it into edits
// of the draft: a drag or an arrow key's move, a new edge, a deletion.
// React Flow keeps nothing of its own. Read-only, nothing on it moves, and
// what's picked opens to read.
export function Canvas({ workflow }: { workflow: string }) {
  const readOnly = useReadOnly();
  const draft = useEditor((s) => s.draft);
  const moving = useEditor((s) => s.moving);
  const selected = useEditor((s) => s.selected);
  const edit = useEditor((s) => s.edit);
  const drag = useEditor((s) => s.drag);
  const drop = useEditor((s) => s.drop);
  const pick = useEditor((s) => s.pick);
  const setPart = useEditor((s) => s.setPart);
  const openPanel = useEditor((s) => s.openPanel);
  const refuse = useEditor((s) => s.refuse);
  // Tour in the toolbar opens the tour (plan 13). It never opens on its
  // own: one nobody asked for gets in the way of what they came to do.
  const [touring, setTouring] = useState(false);

  const flow = useMemo(() => toFlow(draft), [draft]);
  // A step's name says what its card marks too, its problems and how it
  // went in the run shown, and so does the response's. Only a node that's
  // moving or selected, or whose name says more, gets a new object, so the
  // rest aren't redrawn. The response card comes last, after the steps.
  const answers = draft.response?.answers?.length ?? 0;
  const flagged = useProblems((p) => p.on === "step");
  const cardProblems = useProblemCount((p) => p.on === "response");
  const steps = useRunSteps();
  const shown = useEditor((s) => s.run);
  const ran = useRun(shown, (r) => runSaid(r)).data;
  const nodes = useMemo(() => {
    const problems = new Map<number, number>();
    for (const f of flagged)
      if (f.place.on === "step")
        problems.set(f.place.index, (problems.get(f.place.index) ?? 0) + 1);
    const placed = flow.nodes.map((n): FlowNode => {
      const at = moving[n.id];
      const on = selected.nodes.includes(n.id);
      const run = steps?.(draft.nodes[n.data.index]?.id ?? "");
      const name = named(
        n.ariaLabel ?? "",
        problems.get(n.data.index) ?? 0,
        run && said(run),
      );
      return at || on || name !== n.ariaLabel
        ? { ...n, position: at ?? n.position, selected: on, ariaLabel: name }
        : n;
    });
    const card = responseCard(flow.nodes, answers);
    return [
      ...placed,
      {
        ...card,
        selected: selected.nodes.includes(RESPONSE),
        ariaLabel: named(card.ariaLabel ?? "", cardProblems, ran),
        domAttributes: {
          ...card.domAttributes,
          "aria-describedby": RESPONSE_TOLD,
        },
      },
    ];
  }, [
    flow,
    moving,
    selected.nodes,
    answers,
    flagged,
    steps,
    draft.nodes,
    cardProblems,
    ran,
  ]);
  // A connection with problems is drawn in the problem colour, and its label
  // and its name say so in words too. While a run is shown, one the run
  // didn't take is dashed, and its name says whether the run took it. A
  // line into an answer is taken once the run answered with it: gave is
  // that status, or -1 while the run goes on. A run that failed took none,
  // even one the response's Unhandled answered. A line into a step is taken
  // when the step it leaves says its answer took it. Until a run says, a way
  // into a transform with several is dashed too, as it may not be taken; so
  // is one the run is still to decide. A line from a step's Unhandled into
  // an answer is a link, as every step's failures may join one answer:
  // drawn, dashed, only while it, its step or the response is picked, or the
  // run shown took it, and the step's Unhandled names the answer.
  const troubled = useProblems((p) => p.on === "connection");
  const gave = useRun(shown, (r) =>
    r.status === "running"
      ? -1
      : r.status === "succeeded"
        ? (r.answered ?? 0)
        : 0,
  ).data;
  const edges = useMemo(() => {
    const wrong = new Set(
      troubled.map((f) => (f.place.on === "connection" ? f.place.index : -1)),
    );
    const card = selected.nodes.includes(RESPONSE);
    return flow.edges.map((e): FlowEdge => {
      const on = selected.edges.includes(e.id);
      const answer =
        e.data?.answer === undefined
          ? undefined
          : draft.response?.answers?.[e.data.answer];
      const into = answer?.lines?.[e.data?.line ?? -1];
      const bad =
        answer === undefined && e.data !== undefined && wrong.has(e.data.index);
      const edge = e.data && draft.edges?.[e.data.index];
      const line = answer
        ? into && { from: into.from, on: outputOf(into), to: RESPONSE }
        : edge && { from: edge.from, on: outputOf(edge), to: edge.to };
      const answered: StepRun = {
        state:
          gave === undefined || gave === -1
            ? "waiting"
            : gave === answer?.status
              ? "succeeded"
              : "not run",
      };
      const taken =
        !steps || !line
          ? undefined
          : answer
            ? takenOf(
                line.on,
                steps(line.from),
                answered,
                draft.nodes.some((n) => n.id === line.from && n.switch),
              )
            : tookLine(line.on, steps(line.from), line.to);
      const may = e.data?.way === true && taken === undefined;
      const link = into?.unhandled === true;
      if (!on && !bad && !may && !link && taken === undefined) return e;
      const hidden =
        link &&
        !on &&
        taken !== true &&
        !card &&
        !selected.nodes.includes(into.from);
      // A line the run took is drawn in the run path colour, or in the
      // failure colour when it left from an Unhandled, carrying a failure.
      const classes = [
        bad && "problem",
        taken === true && "taken",
        taken === true && line?.on === UNHANDLED && "failed",
        taken === false && "untaken",
        may && "way",
        link && taken !== true && "link",
      ]
        .filter(Boolean)
        .join(" ");
      return {
        ...e,
        selected: on,
        ...(hidden ? { hidden } : {}),
        ...(classes ? { className: classes } : {}),
        ...(bad
          ? { label: e.label ? `${String(e.label)} · problem` : "problem" }
          : {}),
        // toFlow names it; this says what's drawn on it here as well.
        ariaLabel: [
          e.ariaLabel,
          bad && "with a problem",
          taken === undefined
            ? may && "one of its ways in"
            : `${taken ? "taken" : "not taken"} in this run`,
        ]
          .filter(Boolean)
          .join(", "),
      };
    });
  }, [flow, selected, troubled, steps, draft, gave]);
  const settingsProblems = useProblemCount((p) => p.on === "settings");

  return (
    <ReactFlow<FlowNode, FlowEdge>
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      // A step is put down where a drag ends, or where the arrow keys move
      // it once it's picked: React Flow says each with a position that
      // isn't dragging. A click that moves nothing says none.
      onNodesChange={(changes) => {
        const picks = [];
        const put: Record<string, XYPosition> = {};
        for (const c of changes) {
          if (c.type === "position" && c.position) {
            if (c.dragging) drag(c.id, c.position);
            else put[c.id] = c.position;
          }
          if (c.type === "select") picks.push(c);
        }
        if (Object.keys(put).length > 0) drop(put);
        if (picks.length > 0) pick("nodes", picks);
      }}
      // A step's blocks each say which part of it they are, so a click on
      // one, or on its point, opens that part. The click picks the step
      // first, which opens its request.
      onNodeClick={(event) => {
        const block =
          event.target instanceof Element
            ? event.target.closest("[data-part]")
            : null;
        const part = block?.getAttribute("data-part");
        if (part) setPart(part);
      }}
      onEdgesChange={(changes) => {
        const picks = changes.filter((c) => c.type === "select");
        if (picks.length > 0) pick("edges", picks);
      }}
      // A click on a point opens its part, so it can't also start a
      // connection: one is drawn by dragging, or made with Connect to in the
      // panel of the response it leaves from.
      connectOnClick={false}
      nodesDraggable={!readOnly}
      nodesConnectable={!readOnly}
      // A node keyed with "#" has a missing or shared id, which an edge
      // can't name. An edge leaves from the output whose handle it's drawn
      // from, and an answer on the response takes lines from any number of
      // steps, each once, into its own point, whose id is the answer's place.
      isValidConnection={(c) =>
        !c.source.includes("#") &&
        (c.target === RESPONSE
          ? canJoin(
              draft,
              Number(c.targetHandle),
              c.source,
              onOf(c.sourceHandle),
            )
          : !c.target.includes("#") &&
            canConnect(draft, c.source, c.target, onOf(c.sourceHandle)))
      }
      onConnect={(c) =>
        edit((d) =>
          c.target === RESPONSE
            ? joinAnswer(
                d,
                Number(c.targetHandle),
                c.source,
                onOf(c.sourceHandle),
              )
            : connect(d, c.source, c.target, onOf(c.sourceHandle)),
        )
      }
      // A line the response refuses makes the card say why.
      onConnectStart={() => refuse(undefined)}
      onPaneClick={() => refuse(undefined)}
      onConnectEnd={(event, state) => refuse(refusedLine(state, event))}
      // Edges go first: removing nodes doesn't move the remaining edges, but
      // the indexes here are for the draft as it is now. The lines into the
      // response's answers aren't edges, and go by identity, so several from
      // one answer go at once.
      onDelete={({ nodes: gone, edges: cut }) =>
        edit((d) =>
          removeNodes(
            removeEdges(
              leaveLines(
                d,
                cut.flatMap((e) => {
                  const answer = e.data?.answer;
                  const l =
                    answer === undefined
                      ? undefined
                      : d.response?.answers?.[answer]?.lines?.[
                          e.data?.line ?? -1
                        ];
                  return l ? [l] : [];
                }),
              ),
              cut.flatMap((e) =>
                e.data && e.target !== RESPONSE ? [e.data.index] : [],
              ),
            ),
            gone.map((n) => n.data.index),
          ),
        )
      }
      deleteKeyCode={readOnly ? null : ["Backspace", "Delete"]}
      // A drag moves a step without picking it. Picking opens the step's
      // settings, which narrows the canvas under the drag.
      selectNodesOnDrag={false}
      colorMode="system"
      fitView
      fitViewOptions={FIT}
      ariaLabelConfig={readOnly ? TOLD_READ_ONLY : TOLD}
    >
      <Background />
      <Controls showInteractive={false} fitViewOptions={FIT} />
      <p id={RESPONSE_TOLD} hidden>
        Press Enter or Space to select it, or Escape to cancel.
      </p>
      {/* nokey: Delete or Backspace on these buttons would otherwise delete
          what's selected on the canvas. */}
      <Panel position="top-left" className="nokey flex flex-wrap gap-2">
        {!readOnly && (
          <>
            <AddNodeDialog kind="http" workflow={workflow} />
            <AddNodeDialog kind="transform" workflow={workflow} />
          </>
        )}
        <Button
          variant="outline"
          size="sm"
          onClick={() => openPanel("settings")}
        >
          Workflow settings
          {settingsProblems > 0 && <ProblemMark count={settingsProblems} />}
        </Button>
        <Button variant="outline" size="sm" onClick={() => openPanel("runs")}>
          Runs
        </Button>
        <Button variant="outline" size="sm" onClick={() => openPanel("tests")}>
          Tests
        </Button>
        <Button variant="outline" size="sm" onClick={() => openPanel("keys")}>
          Keys
        </Button>
        <ChangesButton workflow={workflow} />
        {!readOnly && (
          <Button variant="ghost" size="sm" onClick={() => setTouring(true)}>
            Tour
          </Button>
        )}
      </Panel>
      <KeepPickedInView />
      <Tour open={touring} onClose={() => setTouring(false)} />
    </ReactFlow>
  );
}

// refusedLine is a line into the response just refused, for the card to
// say why: let go on the card off an answer's point. Either end can be the
// card, as a line can be drawn from either end. React Flow names the node
// only near a point, so a drop anywhere on the card counts.
function refusedLine(
  state: FinalConnectionState,
  event: MouseEvent | TouchEvent,
): Refused | undefined {
  if (state.isValid) return undefined;
  const from = state.fromNode?.id;
  const to = state.toNode?.id ?? (droppedOnCard(event) ? RESPONSE : undefined);
  const step = from === RESPONSE ? to : to === RESPONSE ? from : undefined;
  if (step === undefined || step === RESPONSE || step.includes("#"))
    return undefined;
  const handle = from === RESPONSE ? state.fromHandle?.id : state.toHandle?.id;
  return handle == null ? { step } : undefined;
}

// droppedOnCard says whether a drag ended over the response card.
function droppedOnCard(event: MouseEvent | TouchEvent): boolean {
  const at = "changedTouches" in event ? event.changedTouches[0] : event;
  if (!at) return false;
  const under = document.elementFromPoint(at.clientX, at.clientY);
  return under?.closest(`[data-id="${RESPONSE}"]`) != null;
}

// KeepPickedInView pans the canvas, as little as it takes, so the one step
// picked stays in sight. Its settings open beside the canvas and narrow it,
// which could otherwise hide the step being edited.
function KeepPickedInView() {
  const picked = useEditor((s) =>
    s.selected.nodes.length === 1 && s.selected.edges.length === 0
      ? s.selected.nodes[0]
      : undefined,
  );
  const width = useStore((s) => s.width);
  const height = useStore((s) => s.height);
  const flow = useReactFlow();
  useEffect(() => {
    const node =
      picked === undefined ? undefined : flow.getInternalNode(picked);
    if (!node) return;
    const { x, y, zoom } = flow.getViewport();
    const at = node.internals.positionAbsolute;
    // Bring the far edge in first, then the near one, so a step wider than
    // the canvas shows its start.
    const shift = (start: number, size: number, room: number) => {
      let by = 0;
      if (start + size > room - MARGIN) by = room - MARGIN - (start + size);
      if (start + by < MARGIN) by = MARGIN - start;
      return by;
    };
    const dx = shift(at.x * zoom + x, NODE_WIDTH * zoom, width);
    const tall = node.measured.height ?? NODE_HEIGHT;
    const dy = shift(at.y * zoom + y, tall * zoom, height);
    if (dx !== 0 || dy !== 0)
      void flow.setViewport({ x: x + dx, y: y + dy, zoom });
  }, [picked, width, height, flow]);
  return null;
}
