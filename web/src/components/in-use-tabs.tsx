import type { ReactNode } from "react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const PAPER = "rounded-lg border bg-card text-card-foreground";

// InUseTabs is a list of what's in use, with what's archived on a tab
// beside it (plan 15). The archived list is fetched once its tab opens.
// Each list sits on the card's paper, as Sage's data does (plan 11).
export function InUseTabs({
  of,
  live,
  archived,
}: {
  of: string;
  live: ReactNode;
  archived: ReactNode;
}) {
  return (
    <Tabs defaultValue="live">
      <TabsList aria-label={of} activateOnFocus>
        <TabsTrigger value="live">In use</TabsTrigger>
        <TabsTrigger value="archived">Archived</TabsTrigger>
      </TabsList>
      <TabsContent value="live" className={PAPER}>
        {live}
      </TabsContent>
      <TabsContent value="archived" className={PAPER}>
        {archived}
      </TabsContent>
    </Tabs>
  );
}
