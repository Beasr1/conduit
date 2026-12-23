import { useReadOnly } from "@/components/read-only";
import { Button } from "@/components/ui/button";
import { removeEdges } from "@/features/editor/edits";
import { handlesOf, RESPONSE, toFlow } from "@/features/editor/flow";
import { useProblems } from "@/features/editor/hooks/use-problems";
import {
  type Found,
  ofUsed,
  type Place,
  REQUEST_FIELDS,
  requestTabOf,
  type StepField,
  stepPartOf,
} from "@/features/editor/problems";
import { useEditor, useEditorStore } from "@/features/editor/store";
import type { components } from "@/gen/schema";

type Definition = components["schemas"]["Definition"];

const fieldNames: Record<StepField, string> = {
  id: "Id",
  name: "Name",
  kind: "Kind",
  request: "Request",
  expr: "Expression",
  method: "Method",
  url: "URL",
  headers: "Request headers",
  query: "Query",
  body: "Request body",
  timeout: "Timeout",
  attempts: "Attempts",
  idempotent: "Idempotent",
  sample: "2xx response",
  outputs: "Responses",
  switch: "Cases",
  case_when: "When",
  case_status: "Status",
  case_body: "Body",
  unhandled: "Unhandled",
  unhandled_body: "Unhandled · Body",
  uses: "Upstream",
  with: "Parameter",
};

const everywhere = () => true;

// The forms' element ids for a step's fields.
const fieldIds: Partial<Record<StepField, string>> = {
  id: "step-id",
  request: "step-save-as-upstream",
  method: "step-method",
  url: "step-url",
  body: "step-body",
  timeout: "step-timeout",
  attempts: "step-attempts",
  idempotent: "step-idempotent",
  sample: "step-sample-body",
  outputs: "step-output-status",
  expr: "step-expr",
  unhandled: "step-unhandled-fail",
  unhandled_body: "step-unhandled-body",
  uses: "step-upstream",
};

// fieldOf is the element a problem's field is drawn as, once its panel is
// open: a header or parameter by its row, which the form draws in the
// definition's order, and a response besides 2xx by its status, at its
// sample's body. A problem with no field goes to the step's first.
function fieldOf(
  place: Place,
  code: string,
  draft: Definition,
): string | undefined {
  switch (place.on) {
    case "step": {
      const { field, name } = place;
      // What a step uses is changed where its line opens it (plan 07).
      if (draft.nodes[place.index]?.uses && ofUsed(field))
        return "step-upstream";
      if ((field === "headers" || field === "query") && name !== undefined) {
        const map = draft.nodes[place.index]?.request?.[field] ?? {};
        const row = Object.keys(map).indexOf(name);
        const part = code === "invalid_header_name" ? "name" : "value";
        if (row >= 0) return `step-${field}-${row}-${part}`;
      }
      if (field === "with" && name !== undefined) return `step-with-${name}`;
      const status = statusOf(place, draft);
      if (status !== undefined) return `step-sample-${status}-body`;
      if (place.case !== undefined && field?.startsWith("case_"))
        return `step-case-${place.case}-${field.slice("case_".length)}`;
      return fieldIds[field ?? "id"] ?? "step-id";
    }
    case "connection":
      return place.field === "required"
        ? "connection-required"
        : "connection-when";
    case "response":
      switch (place.field) {
        case "from":
        case "on":
          return place.line === undefined
            ? `response-answer-${place.answer}-remove`
            : `response-answer-${place.answer}-line-${place.line}`;
        case "errors":
          return "response-errors";
        case "answers":
          return "response-add-answer";
        case "status":
          return `response-answer-${place.answer}-remove`;
        case "schema":
          return `response-answer-${place.answer}-schema`;
        default:
          return undefined;
      }
    case "settings":
      return {
        input_schema: "workflow-input-schema",
        sample_input: "workflow-sample-input",
        masked_input: "workflow-masked-input",
      }[place.field];
    default:
      return undefined;
  }
}

// ProblemList lists what the last check found, steps first. Picking one
// opens what it's in.
export function ProblemList() {
  const found = useProblems(everywhere);
  if (found.length === 0)
    return <p className="text-sm text-muted-foreground">No problems.</p>;
  return (
    <>
      <p className="text-sm text-muted-foreground">
        A workflow with problems can be saved, but not published.
      </p>
      <ul className="flex flex-col gap-1">
        {found.map((f, i) => (
          <li key={i}>
            <Entry found={f} />
          </li>
        ))}
      </ul>
    </>
  );
}

// Entry is one problem: where it is, and what's wrong. A connection the
// canvas can't draw, since an end names no step, can't be opened, so it's
// offered for removal instead.
function Entry({ found: { place, code, message } }: { found: Found }) {
  const editor = useEditorStore();
  const draft = useEditor((s) => s.draft);
  const show = useEditor((s) => s.show);
  const setRequestTab = useEditor((s) => s.setRequestTab);
  const openPanel = useEditor((s) => s.openPanel);
  const edit = useEditor((s) => s.edit);
  const readOnly = useReadOnly();
  const text = (
    <>
      <span className="font-medium">
        <Where place={place} draft={draft} />
      </span>
      <span className="text-muted-foreground">{message}</span>
    </>
  );

  if (place.on === "workflow")
    return (
      <div className="flex flex-col gap-0.5 px-2 py-1.5 text-sm">{text}</div>
    );
  if (place.on === "connection" && !drawn(draft, place.index))
    return (
      <div className="flex items-start justify-between gap-2 px-2 py-1.5">
        <div className="flex flex-col gap-0.5 text-sm">{text}</div>
        {!readOnly && (
          <Button
            variant="outline"
            size="xs"
            onClick={() => edit((d) => removeEdges(d, [place.index]))}
          >
            Remove connection
          </Button>
        )}
      </div>
    );

  // The canvas names a step or connection by its key, which toFlow gives
  // it. It's worked out on a click, not on every draw. A step opens on the
  // part the problem is in, and the cursor goes to the field once its panel
  // is drawn.
  function open() {
    const draft = editor.getState().draft;
    const flow = toFlow(draft);
    const field = fieldOf(place, code, draft);
    if (field)
      requestAnimationFrame(() => document.getElementById(field)?.focus());
    if (place.on === "settings") openPanel("settings");
    else if (place.on === "response") show("nodes", RESPONSE);
    else if (place.on === "step") {
      const key = flow.nodes[place.index]?.id;
      if (key) show("nodes", key, stepPartOf(place, draft));
      if (REQUEST_FIELDS.has(place.field))
        setRequestTab(requestTabOf(place.field));
    } else if (place.on === "connection") {
      const key = flow.edges.find((e) => e.data?.index === place.index)?.id;
      if (key) show("edges", key);
    }
  }

  return (
    <Button
      variant="ghost"
      className="h-auto w-full flex-col items-start gap-0.5 py-1.5 text-left font-normal whitespace-normal"
      onClick={open}
    >
      {text}
    </Button>
  );
}

// drawn says whether the canvas draws a connection: both its ends name a
// step, and the first step has the output it leaves from.
function drawn(draft: Definition, index: number): boolean {
  const e = draft.edges?.[index];
  const from = draft.nodes.find((n) => n.id === e?.from);
  const to = draft.nodes.some((n) => n.id === e?.to);
  return (
    !!e &&
    !!from &&
    !!e.from &&
    to &&
    (!e.on || handlesOf(from).includes(String(e.on)))
  );
}

// statusOf is the status of the response besides 2xx a problem is in, if
// it's in one.
function statusOf(place: Place, draft: Definition): number | undefined {
  if (place.on !== "step" || place.output === undefined) return undefined;
  return draft.nodes[place.index]?.outputs?.[place.output]?.status;
}

// responsePart is the part of the response a problem is in, in the screen's
// words: an answer by its status, or its place when it has none.
function responsePart(
  place: Extract<Place, { on: "response" }>,
  draft: Definition,
): string {
  const k = place.answer ?? -1;
  const status = draft.response?.answers?.[k]?.status;
  switch (place.field) {
    case "from":
    case "on": {
      const l =
        place.line === undefined
          ? undefined
          : draft.response?.answers?.[k]?.lines?.[place.line];
      return `${status ?? `Answer ${k + 1}`} · ${l ? `${l.from}'s line` : "its lines"}`;
    }
    case "answers":
      return "Answers";
    case "errors":
      return "Error body";
    case "status":
      return status === undefined ? `Answer ${k + 1}` : `${status} answer`;
    case "schema":
      return `${status ?? `Answer ${k + 1}`} schema`;
    case "output":
      return "Output";
    case "output_schema":
      return "Output schema";
  }
}

// Where says where a problem is, in the screen's words.
export function Where({ place, draft }: { place: Place; draft: Definition }) {
  switch (place.on) {
    case "step": {
      const id = draft.nodes[place.index]?.id || "(no id)";
      const status = statusOf(place, draft);
      // A step that uses a workflow gives values to its input (plan 07).
      const names =
        draft.nodes[place.index]?.uses?.workflow === undefined
          ? fieldNames
          : { ...fieldNames, uses: "Workflow", with: "Input" };
      const part =
        place.field === undefined
          ? undefined
          : status !== undefined
            ? `${status} response`
            : place.case !== undefined
              ? `Case ${place.case + 1} · ${names[place.field]}`
              : place.name === undefined
                ? names[place.field]
                : place.field === "headers"
                  ? `Request header “${place.name}”`
                  : place.field === "with"
                    ? `${names.with} “${place.name}”`
                    : `Query parameter “${place.name}”`;
      return (
        <>
          <span className="font-mono text-xs">{id}</span>
          {part && ` · ${part}`}
        </>
      );
    }
    case "connection": {
      const e = draft.edges?.[place.index];
      return (
        <>
          Connection <span className="font-mono text-xs">{e?.from}</span>
          {e?.on !== undefined && (
            <>
              {" "}
              (<span className="font-mono text-xs">{e.on}</span>)
            </>
          )}{" "}
          → <span className="font-mono text-xs">{e?.to}</span>
          {place.field === "when" && " · Condition"}
          {place.field === "required" && " · Required"}
        </>
      );
    }
    case "response":
      return <>Response · {responsePart(place, draft)}</>;
    case "settings":
      return (
        <>
          Workflow settings ·{" "}
          {
            {
              input_schema: "Input schema",
              sample_input: "Sample input",
              masked_input: "Masked input fields",
            }[place.field]
          }
        </>
      );
    default:
      return <>Workflow</>;
  }
}
