import { useParams } from "react-router";

import { NotFound, Notice } from "@/components/not-found";
import { Button } from "@/components/ui/button";
import { UpstreamPage } from "@/features/editor/components/upstream-page";
import { useUpstream } from "@/features/editor/hooks/use-upstreams";
import { ApiError } from "@/lib/api";
import { routes } from "@/router";

// An upstream's page, opened on its latest version (plan 07).
export function Component() {
  const { id = "" } = useParams();
  const { data, isPending, error, refetch } = useUpstream(id);
  if (isPending)
    return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (!data)
    return error instanceof ApiError && error.status === 404 ? (
      <NotFound what="upstream" to={routes.upstreams()} list="upstreams" />
    ) : (
      <Notice title="Couldn't load the upstream" says={error?.message}>
        <Button variant="outline" onClick={() => void refetch()}>
          Try again
        </Button>
      </Notice>
    );
  // A new version opens afresh, as what was edited is now saved.
  return <UpstreamPage key={`${id}@${data.version}`} version={data} />;
}
