import type { ReactNode } from "react";

import { Field } from "@/components/ui/field";

// BesideField is a one-line field in the detail panel with its label beside
// it, in a column, as an inspector has it (plan 11): the label and its hint
// on the left, as high as an input, and on the right the field, with what's
// said under it. An editor that runs to several lines keeps its label
// above, at its full width.
export function BesideField({
  label,
  invalid = false,
  children,
}: {
  label: ReactNode;
  invalid?: boolean;
  children: ReactNode;
}) {
  return (
    <Field
      orientation="horizontal"
      data-invalid={invalid}
      className="items-start"
    >
      <div className="flex h-8 w-24 min-w-0 shrink-0 items-center gap-1">
        {label}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-2">{children}</div>
    </Field>
  );
}
