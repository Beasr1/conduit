// NoWorkflows is the workflow list before there's any: what a workflow is,
// drawn as the canvas draws one, and what to do first. It's plan 11's one
// cute touch, seen once per person, so it's still and never grates: a call,
// two steps after it, side by side, and the response, with the way a run
// took in the run path's colour. The drawing says nothing the words don't,
// so it's hidden from a screen reader.
export function NoWorkflows() {
  return (
    <div className="flex flex-col items-center gap-4 px-4 py-6 text-center">
      <svg
        aria-hidden
        viewBox="0 0 272 112"
        className="w-68 max-w-full"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect width="272" height="112" rx="8" className="fill-background" />
        <Line d="M76 56C90 56 90 84 104 84" />
        <Line d="M168 84C182 84 182 56 196 56" />
        <Line d="M76 56C90 56 90 28 104 28" taken />
        <Line d="M168 28C182 28 182 56 196 56" taken />
        <Card x={12} y={40} mark="M21 56h8m-3-3 3 3-3 3" />
        <Card x={104} y={12} mark="M113 28h8m-3-3 3 3-3 3" />
        <Card
          x={104}
          y={68}
          mark="M115 80c-2 0-2 1-2 2v1l-1 1 1 1v1c0 1 0 2 2 2m4-8c2 0 2 1 2 2v1l1 1-1 1v1c0 1 0 2-2 2"
        />
        <Card
          x={196}
          y={40}
          mark="M213 52v3a1 1 0 0 1-1 1h-7m2-2-2 2 2 2"
          dashed
        />
        <Point x={76} y={56} taken />
        <Point x={104} y={28} taken />
        <Point x={168} y={28} taken />
        <Point x={196} y={56} taken />
        <Point x={104} y={84} />
        <Point x={168} y={84} />
      </svg>
      <div className="flex max-w-sm flex-col gap-1">
        <h2 className="font-heading text-base font-semibold">
          No workflows yet
        </h2>
        <p className="text-sm text-muted-foreground">
          A workflow calls APIs in steps, one after another or side by side, and
          answers with what they send back. Start one with New workflow.
        </p>
      </div>
    </div>
  );
}

// Card is a step's card: its kind's mark in a box, and a bar for its name.
function Card({
  x,
  y,
  mark,
  dashed = false,
}: {
  x: number;
  y: number;
  mark: string;
  dashed?: boolean;
}) {
  return (
    <g>
      <rect
        x={x}
        y={y}
        width="64"
        height="32"
        rx="4"
        strokeDasharray={dashed ? "3 3" : undefined}
        className="fill-card stroke-border"
      />
      <rect
        x={x + 6}
        y={y + 9}
        width="14"
        height="14"
        rx="2"
        className="stroke-border"
      />
      <path d={mark} strokeWidth="1.25" className="stroke-muted-foreground" />
      <rect
        x={x + 26}
        y={y + 13}
        width="30"
        height="6"
        rx="3"
        className="fill-muted-foreground opacity-40"
      />
    </g>
  );
}

function Line({ d, taken = false }: { d: string; taken?: boolean }) {
  return (
    <path
      d={d}
      strokeWidth={taken ? 2 : 1.5}
      className={taken ? "stroke-path" : "stroke-input"}
    />
  );
}

function Point({
  x,
  y,
  taken = false,
}: {
  x: number;
  y: number;
  taken?: boolean;
}) {
  return (
    <circle
      cx={x}
      cy={y}
      r="3"
      strokeWidth="1.5"
      className={taken ? "fill-path stroke-path" : "fill-card stroke-input"}
    />
  );
}
