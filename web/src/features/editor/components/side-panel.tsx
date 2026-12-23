import { CornerDownLeftIcon, type LucideIcon, XIcon } from "lucide-react";
import { type ReactNode, useMemo } from "react";

import { Fields } from "@/components/read-only";
import { Button } from "@/components/ui/button";
import { ChangesPanel } from "@/features/editor/components/changes-panel";
import { ConnectionForm } from "@/features/editor/components/connection-form";
import { JsonField } from "@/features/editor/components/json-field";
import { KeysPanel } from "@/features/editor/components/keys-panel";
import { MaskedInput } from "@/features/editor/components/masked-input";
import { Kind, kindIcon } from "@/features/editor/components/nodes";
import { ProblemList } from "@/features/editor/components/problem-list";
import { ResponseForm } from "@/features/editor/components/response-form";
import { RunList } from "@/features/editor/components/run-list";
import { StepSettings } from "@/features/editor/components/step-panel";
import { TestsPanel } from "@/features/editor/components/tests-panel";
import { RESPONSE, toFlow } from "@/features/editor/flow";
import { useEditor } from "@/features/editor/store";

const stepTitles: Record<string, string> = {
  http: "HTTP step",
  transform: "Transform step",
};

// SidePanel holds the settings of what's picked on the canvas, one thing at a
// time: a step, a connection or the response, or else the workflow's own
// settings, the list of problems, its runs, its caller keys, its changes
// or its tests, once they're opened.
export function SidePanel({ workflow }: { workflow: string }) {
  const draft = useEditor((s) => s.draft);
  const selected = useEditor((s) => s.selected);
  const panel = useEditor((s) => s.panel);
  const pick = useEditor((s) => s.pick);
  const closePanel = useEditor((s) => s.closePanel);
  const flow = useMemo(() => toFlow(draft), [draft]);

  const node =
    selected.nodes.length === 1 && selected.edges.length === 0
      ? selected.nodes[0]
      : undefined;
  const edge =
    selected.edges.length === 1 && selected.nodes.length === 0
      ? selected.edges[0]
      : undefined;
  // The line into the response opens the response, which says where it's
  // from.
  const answering =
    edge !== undefined &&
    flow.edges.find((e) => e.id === edge)?.target === RESPONSE;

  let title: string;
  let body: ReactNode;
  let close: () => void;
  // A step's kind, marked as on its card.
  let icon: LucideIcon | undefined;
  if (panel === "settings") {
    title = "Workflow settings";
    body = (
      <Fields>
        <JsonField
          id="workflow-input-schema"
          label="Input schema"
          field="input_schema"
          description="A JSON Schema the run's input must match. A served workflow answers input that doesn't with 400."
        />
        <JsonField
          id="workflow-sample-input"
          label="Sample input"
          field="sample_input"
          description="A made-up input, as JSON, that previews read as the run's input. It's saved in every revision, so make it up or redact it. Runs ignore it."
        />
        <MaskedInput />
      </Fields>
    );
    close = closePanel;
  } else if (panel === "problems") {
    title = "Problems";
    body = <ProblemList />;
    close = closePanel;
  } else if (panel === "runs") {
    title = "Runs";
    body = <RunList workflow={workflow} />;
    close = closePanel;
  } else if (panel === "changes") {
    title = "Changes";
    body = <ChangesPanel workflow={workflow} />;
    close = closePanel;
  } else if (panel === "tests") {
    title = "Tests";
    body = <TestsPanel workflow={workflow} />;
    close = closePanel;
  } else if (panel === "keys") {
    title = "Caller keys";
    body = <KeysPanel workflow={workflow} />;
    close = closePanel;
  } else if (node === RESPONSE || answering) {
    title = "Response";
    icon = CornerDownLeftIcon;
    body = (
      <Fields>
        <ResponseForm />
      </Fields>
    );
    close =
      answering && edge !== undefined
        ? () => pick("edges", [{ id: edge, selected: false }])
        : () => pick("nodes", [{ id: RESPONSE, selected: false }]);
  } else if (node !== undefined) {
    const index = flow.nodes.find((n) => n.id === node)?.data.index;
    if (index === undefined) return null;
    title = stepTitles[draft.nodes[index]?.kind ?? ""] ?? "Step";
    icon = kindIcon(draft.nodes[index]);
    body = (
      <Fields>
        <StepSettings index={index} />
      </Fields>
    );
    close = () => pick("nodes", [{ id: node, selected: false }]);
  } else if (edge !== undefined) {
    const index = flow.edges.find((e) => e.id === edge)?.data?.index;
    if (index === undefined) return null;
    title = "Connection";
    body = (
      <Fields>
        <ConnectionForm key={`edge-${index}`} index={index} />
      </Fields>
    );
    close = () => pick("edges", [{ id: edge, selected: false }]);
  } else {
    return null;
  }

  // nokey: React Flow deletes what's selected on Delete or Backspace anywhere
  // on the page except in a text field. Without it, either key on one of
  // these buttons deleted the step being edited.
  return (
    <aside
      aria-labelledby="panel-title"
      className="nokey flex w-96 shrink-0 flex-col gap-4 overflow-y-auto rounded-lg border bg-card p-4 text-card-foreground"
    >
      <div className="flex items-center justify-between gap-2">
        <h2
          id="panel-title"
          className="flex items-center gap-2 font-heading text-base font-semibold"
        >
          {icon && <Kind icon={icon} />}
          {title}
        </h2>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Close"
          onClick={close}
        >
          <XIcon />
        </Button>
      </div>
      {body}
    </aside>
  );
}
