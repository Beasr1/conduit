// fieldsAt is the fields at a path in what an expression reads, for its
// editor to offer: [] is the root, ["nodes", "crm", "body"] what
// nodes.crm.body holds. A step over a list reads each item, as JSONata
// maps a path over arrays, so a list's fields are every item's. Undefined
// when the path isn't there, or holds no object.
export function fieldsAt(
  doc: unknown,
  path: readonly string[],
): string[] | undefined {
  let at: unknown[] = [doc];
  for (const step of path)
    at = items(at).flatMap((v) => (step in v ? [v[step]] : []));
  const names = new Set(items(at).flatMap((v) => Object.keys(v)));
  return names.size > 0 ? [...names] : undefined;
}

// items is the objects among values, a list's own items included.
function items(values: unknown[]): Record<string, unknown>[] {
  return values
    .flatMap((v) => (Array.isArray(v) ? v : [v]))
    .filter(
      (v): v is Record<string, unknown> =>
        typeof v === "object" && v !== null && !Array.isArray(v),
    );
}
