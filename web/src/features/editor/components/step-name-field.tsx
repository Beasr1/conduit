import { BesideField } from "@/components/beside-field";
import { Hint } from "@/components/hint";
import { FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { updateNode } from "@/features/editor/edits";
import {
  asErrors,
  atStep,
  useProblems,
} from "@/features/editor/hooks/use-problems";
import { useEditor } from "@/features/editor/store";
import type { components } from "@/gen/schema";

type Node = components["schemas"]["Node"];

// StepNameField edits what people call a step (plan 11), which the canvas
// shows first in place of its id; expressions go on reading it by the id.
// Emptied, the step has no name. It goes in as it's typed, as nothing reads
// it but the canvas.
export function StepNameField({ index }: { index: number }) {
  const edit = useEditor((s) => s.edit);
  const name = useEditor((s) => s.draft.nodes[index]?.name ?? "");
  const said = asErrors(useProblems(atStep(index, "name")));
  return (
    <BesideField
      invalid={said.length > 0}
      label={
        <>
          <FieldLabel htmlFor="step-name">Name</FieldLabel>
          <Hint about="Name">
            What the canvas calls this step, in place of its id. Expressions
            read it by its id.
          </Hint>
        </>
      }
    >
      <Input
        id="step-name"
        autoComplete="off"
        maxLength={200}
        aria-invalid={said.length > 0}
        value={name}
        onChange={(e) => {
          const next = e.target.value;
          edit((d) =>
            updateNode(d, index, (n) => {
              const named: Node = { ...n, name: next };
              if (next === "") delete named.name;
              return named;
            }),
          );
        }}
      />
      <FieldError errors={said} />
    </BesideField>
  );
}
