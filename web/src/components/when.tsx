import { when } from "@/lib/when";

// When is a moment in a list, said short, with the exact one, to the
// second, on hover.
export function When({ at }: { at: string }) {
  return (
    <time dateTime={at} title={new Date(at).toLocaleString()}>
      {when(at)}
    </time>
  );
}
