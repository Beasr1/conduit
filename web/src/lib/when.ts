// when is a moment as a panel lists it: its day and its time to the
// minute, "Dec 3, 6:06 PM" in the reader's own language, and its year only
// when it isn't this one. A list is read for the day and the order; the
// exact moment is the title of its <time> (When).
export function when(t: string, now = new Date()): string {
  const at = new Date(t);
  return at.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    ...(at.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
  });
}
