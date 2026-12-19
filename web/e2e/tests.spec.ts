import { expect, test } from "@playwright/test";

import { said, serve, signIn, step } from "./editor";
import { stack } from "./stack";

// Plan 18's tests, live against the test upstream: one written in the
// Tests panel, run alone on revision 1 and failing, with what it found and
// its run on the canvas. Publish is refused for the suite. The step fixed,
// Run suite saves revision 2 first and passes on it, and Publish goes
// through; served, the workflow answers as the test said.
test("tests: written, failing on a revision, passing on the next, and gating Publish", async ({
  page,
}) => {
  const tag = Date.now().toString(36);
  const auth = { Authorization: `Bearer ${stack.token}` };
  const up = await page.request.post("/api/v1/upstreams", {
    headers: auth,
    data: {
      name: `Users ${tag}`,
      definition: {
        parameters: [{ name: "user_id" }],
        request: {
          method: "GET",
          url: `${stack.upstream}/users/{{ user_id }}`,
        },
      },
    },
  });
  expect(up.status()).toBe(201);
  const upstream = ((await up.json()) as { upstream: { id: string } }).upstream
    .id;
  const slug = `greet-${tag}`;
  const made = await page.request.post("/api/v1/workflows", {
    headers: auth,
    data: {
      slug,
      name: `Greet ${tag}`,
      definition: {
        nodes: [
          {
            id: "user",
            kind: "http",
            uses: { upstream, version: 1 },
            with: { user_id: "input.user_id" },
            unhandled: { fail: true },
          },
          {
            id: "greet",
            kind: "transform",
            expr: '"Hello " & nodes.user.body.name',
            unhandled: { fail: true },
          },
        ],
        edges: [{ from: "user", to: "greet" }],
        sample_input: { user_id: "7" },
        response: { answers: [{ status: 200, lines: [{ from: "greet" }] }] },
      },
    },
  });
  expect(made.status()).toBe(201);
  const { workflow } = (await made.json()) as { workflow: { id: string } };

  await signIn(page);
  await page.goto(`/workflows/${workflow.id}`);
  await page.getByRole("button", { name: "Tests" }).click();
  const panel = page.getByRole("complementary", { name: "Tests" });
  await expect(
    panel.getByText(
      "No tests yet. Add one: an input, and what the answer should be.",
    ),
  ).toBeVisible();
  await panel.getByRole("button", { name: "Add test" }).click();
  await panel.getByLabel("Name", { exact: true }).fill("greets user 7 by name");
  await expect(panel.getByLabel("Input", { exact: true })).toHaveValue(
    /"user_id": "7"/,
  );
  await panel.getByRole("button", { name: "Add check" }).click();
  await panel.getByLabel("Check 2 path").fill("body");
  await panel.getByLabel("Check 2 value").fill("Hi User 7");
  await panel.getByRole("button", { name: "Run this test" }).click();

  const result = panel.getByRole("region", { name: "Failed on revision 1" });
  await expect(result.getByText("status equals 200")).toBeVisible();
  await expect(
    result.getByText('body: expected "Hi User 7", found "Hello User 7"'),
  ).toBeVisible();
  await result.getByRole("button", { name: "Open run" }).click();
  await expect(said(page, "greet")).toHaveText(/^done/);

  // Run alone, it doesn't count: Publish wants the whole suite passed.
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(
    page.getByText(/Not published\. The suite hasn't run on revision 1\./),
  ).toBeVisible();

  await page.getByRole("button", { name: "Fit View" }).click();
  await step(page, "greet").getByText("greet", { exact: true }).click();
  await page
    .getByRole("complementary", { name: "Transform step" })
    .getByLabel("Expression", { exact: true })
    .fill('"Hi " & nodes.user.body.name');
  await page.getByRole("button", { name: "Tests" }).click();
  await panel.getByRole("button", { name: "Run suite" }).click();
  await expect(panel.getByText(/^Each test calls revision 2/)).toBeVisible();
  await expect(
    panel.getByRole("button", { name: /^greets user 7 by name/ }),
  ).toContainText("Passed");
  await expect(
    panel.getByRole("region", { name: "Suite runs on revision 2" }),
  ).toContainText("passed, 1 of 1");

  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("button", { name: "Published" })).toBeVisible();
  const served = await serve(page, slug, { user_id: "7" });
  expect(served.status()).toBe(200);
  expect(await served.json()).toBe("Hi User 7");
});
