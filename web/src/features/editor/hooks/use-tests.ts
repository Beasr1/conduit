import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import { runKeys } from "@/features/editor/hooks/use-runs";
import type { components } from "@/gen/schema";
import { api, call } from "@/lib/api";

type SuiteRun = components["schemas"]["SuiteRun"];
type SuiteRunSummary = components["schemas"]["SuiteRunSummary"];
type Test = components["schemas"]["Test"];
type TestFields = components["schemas"]["TestFields"];

// The tests' and suite runs' query keys (plan 18). Only the editor reads
// them; the factory moves to lib/query-keys.ts once another feature does.
export const testKeys = {
  all: ["tests"] as const,
  list: (workflow: string) => [...testKeys.all, "list", workflow] as const,
  suites: (workflow: string, revision: number) =>
    [...testKeys.all, "suites", workflow, revision] as const,
  suite: (workflow: string, id: string) =>
    [...testKeys.all, "suite", workflow, id] as const,
};

// A suite run going on is asked about again each second until it ends.
const AGAIN_MS = 1000;
const going = (r: { status: SuiteRunSummary["status"] } | undefined) =>
  r?.status === "running" ? AGAIN_MS : false;

// useTests is the workflow's tests, in the suite's order, those archived
// too, each saying when.
export function useTests(workflow: string) {
  return useQuery({
    queryKey: testKeys.list(workflow),
    queryFn: async ({ signal }) => {
      const list = (archived: boolean) =>
        call(
          (s) =>
            api.GET("/v1/workflows/{id}/tests", {
              params: { path: { id: workflow }, query: { archived } },
              signal: s,
            }),
          signal,
        );
      const [active, archived] = await Promise.all([list(false), list(true)]);
      return [...active.tests, ...archived.tests];
    },
  });
}

// useSaveTest adds a test, or changes one by its id. Either makes no
// revision.
export function useSaveTest(workflow: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, fields }: { id?: string; fields: TestFields }) =>
      call((signal) =>
        id === undefined
          ? api.POST("/v1/workflows/{id}/tests", {
              params: { path: { id: workflow } },
              body: fields,
              signal,
            })
          : api.PUT("/v1/workflows/{id}/tests/{test}", {
              params: { path: { id: workflow, test: id } },
              body: fields,
              signal,
            }),
      ),
    // The form says what went wrong, under the field.
    meta: { quiet: true },
    // The list has the test at once, so the form, opened on it by its id,
    // shows it as saved, then the list is asked again.
    onSuccess: (saved) => {
      queryClient.setQueryData<Test[]>(
        testKeys.list(workflow),
        (old) =>
          old &&
          (old.some((t) => t.id === saved.id)
            ? old.map((t) => (t.id === saved.id ? saved : t))
            : [...old, saved]),
      );
      void queryClient.invalidateQueries({ queryKey: testKeys.list(workflow) });
    },
  });
}

// useSetTestArchived archives a test, or restores it (plan 15).
export function useSetTestArchived(workflow: string, test: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (archive: boolean) =>
      call((signal) =>
        api.POST(
          archive
            ? "/v1/workflows/{id}/tests/{test}/archive"
            : "/v1/workflows/{id}/tests/{test}/restore",
          { params: { path: { id: workflow, test } }, signal },
        ),
      ),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: testKeys.list(workflow) }),
  });
}

// useStartSuiteRun runs the suite, or one test of it, on a saved revision.
// Each test is a run of the revision, so the runs are asked again too.
export function useStartSuiteRun(workflow: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ revision, test }: { revision: number; test?: string }) =>
      call((signal) =>
        api.POST("/v1/workflows/{id}/suite-runs", {
          params: { path: { id: workflow } },
          body: { revision, ...(test === undefined ? {} : { test }) },
          signal,
        }),
      ),
    // The panel says what went wrong.
    meta: { quiet: true },
    onSuccess: (run) => {
      void queryClient.invalidateQueries({
        queryKey: testKeys.suites(workflow, run.revision),
      });
      void queryClient.invalidateQueries({ queryKey: runKeys.list(workflow) });
    },
  });
}

// useSuiteRuns is a revision's latest suite runs, newest first, each with
// how many passed, and every test's last result on it: from the newest
// suite runs back to the newest whole one.
export function useSuiteRuns(workflow: string, revision: number) {
  const list = useQuery({
    queryKey: testKeys.suites(workflow, revision),
    queryFn: ({ signal }) =>
      call(
        (s) =>
          api.GET("/v1/workflows/{id}/suite-runs", {
            params: { path: { id: workflow }, query: { revision } },
            signal: s,
          }),
        signal,
      ),
    refetchInterval: (q) =>
      q.state.data?.suite_runs.some((r) => r.status === "running")
        ? AGAIN_MS
        : false,
  });
  const runs = list.data?.suite_runs ?? [];
  const whole = runs.findIndex((r) => r.whole);
  const read = whole < 0 ? runs : runs.slice(0, whole + 1);
  const details = useQueries({
    queries: read.map((r) => ({
      queryKey: testKeys.suite(workflow, r.id),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        call(
          (s) =>
            api.GET("/v1/workflows/{id}/suite-runs/{run}", {
              params: { path: { id: workflow, run: r.id } },
              signal: s,
            }),
          signal,
        ),
      refetchInterval: (q: { state: { data?: SuiteRun } }) =>
        going(q.state.data ?? r),
    })),
  });
  return {
    list,
    runs,
    // The suite runs read in full, newest first, as far as they've loaded.
    details: details.flatMap((d) => (d.data ? [d.data] : [])),
  };
}
