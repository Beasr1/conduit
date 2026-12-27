import { useQuery } from "@tanstack/react-query";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";

import { renderAt } from "@/test/render";

// No server here, whose setup cleans up after each test elsewhere.
afterEach(cleanup);

// Page is a page that shows why it couldn't load in its own place, while
// it has nothing else to show, as a workflow's page does: its query is
// quiet until it has loaded. failing says whether the server is failing
// now.
function Page({ failing }: { failing: { now: boolean } }) {
  const thing = useQuery({
    queryKey: ["thing"],
    queryFn: () =>
      failing.now
        ? Promise.reject(new Error("The server is busy."))
        : Promise.resolve("The thing"),
    meta: { quiet: "until loaded" },
  });
  return (
    <>
      <p>
        {thing.data ??
          (thing.isError ? `Couldn't load it: ${thing.error.message}` : "…")}
      </p>
      <button onClick={() => void thing.refetch()}>Refresh</button>
    </>
  );
}

test("a page quiet until loaded says why it couldn't load, with no toast", async () => {
  renderAt(<Page failing={{ now: true }} />);
  expect(
    await screen.findByText("Couldn't load it: The server is busy."),
  ).toBeTruthy();
  expect(screen.queryByText("Request failed")).toBe(null);
});

test("once it has loaded, a refresh that fails is a toast, as the page keeps what it has", async () => {
  const failing = { now: false };
  renderAt(<Page failing={failing} />);
  expect(await screen.findByText("The thing")).toBeTruthy();
  failing.now = true;
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  expect(await screen.findByText("Request failed")).toBeTruthy();
  expect(screen.getByText("The server is busy.")).toBeTruthy();
  expect(screen.getByText("The thing")).toBeTruthy();
});
