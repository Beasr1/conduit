import {
  CheckIcon,
  CircleDashedIcon,
  LoaderIcon,
  type LucideIcon,
  XIcon,
} from "lucide-react";

import { cn } from "@/lib/utils";

// Went is how a run, a suite run or a test went, as plan 11 says a status:
// a mark and a word, the words always saying it, since a mark or a colour
// alone isn't a signal. A failure is in the failure colour, mark and word,
// as the canvas draws one. One that passed is quiet, its word in the
// text's colour and its mark in the run path's, a colour for lines and
// marks, at 3:1, and never for text, which in one theme it can't be. One
// that didn't run, or was stopped, is quiet too.
export type Went = "running" | "passed" | "failed" | "none";

const looks: Record<Went, { mark: LucideIcon; marked: string; tone: string }> =
  {
    running: { mark: LoaderIcon, marked: "", tone: "" },
    passed: { mark: CheckIcon, marked: "text-path", tone: "" },
    failed: {
      mark: XIcon,
      marked: "text-destructive",
      tone: "text-destructive",
    },
    none: {
      mark: CircleDashedIcon,
      marked: "text-muted-foreground",
      tone: "text-muted-foreground",
    },
  };

// toneOf is the colour of the words beside the mark, or none for the
// text's own.
export function toneOf(went: Went): string {
  return looks[went].tone;
}

// WentMark is the mark, in a box as tall as a line of the body, so it
// sits beside the first line of what it marks, in a button too, where
// every icon is made 16 px square.
export function WentMark({ went }: { went: Went }) {
  const { mark: Mark, marked } = looks[went];
  return (
    <span aria-hidden className="flex h-5 shrink-0 items-center">
      <Mark
        className={cn(
          "size-4",
          marked,
          went === "running" && "motion-safe:animate-spin",
        )}
      />
    </span>
  );
}
