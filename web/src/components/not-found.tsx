import type { ReactNode } from "react";
import { Link } from "react-router";

import { buttonVariants } from "@/components/ui/button";

// NotFound says there's nothing at this address, and the way to what there
// is: what's there is named, where it's found is the link. An archived one
// is still found, as it opens to read (plan 15), so this is an address no
// one made.
export function NotFound({
  what,
  to,
  list,
}: {
  what: string;
  to: string;
  list: string;
}) {
  return (
    <Notice
      title={`There's no ${what} here`}
      says="The address may be wrong, or from another server."
    >
      <Link to={to} className={buttonVariants({ variant: "outline" })}>
        Go to {list}
      </Link>
    </Notice>
  );
}

// Notice is a page that can't be what it was asked for: what happened, in a
// title and a line, and the way on.
export function Notice({
  title,
  says,
  children,
}: {
  title: string;
  says: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col items-start gap-2">
      <h1 className="font-heading text-xl font-semibold">{title}</h1>
      <p className="text-sm text-muted-foreground">{says}</p>
      <div className="mt-2">{children}</div>
    </div>
  );
}
