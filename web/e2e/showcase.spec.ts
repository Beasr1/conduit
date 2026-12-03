import { expect, test } from "@playwright/test";

import { seed } from "../scripts/seed";
import { signIn } from "./editor";
import { stack } from "./stack";

// just seed's showcase, made in the browser test's database. seed throws if
// anything it makes doesn't turn out as it says; the editor then opens
// Customer profile with its steps and its four active changes.
test("the showcase: just seed fills a fresh Conduit, and the editor opens it", async ({
  page,
}) => {
  const seeded = await seed(
    { server: stack.server, upstream: stack.upstream, token: stack.token },
    () => {},
  );
  await signIn(page);
  await page.goto(`/workflows/${seeded.profile}`);
  for (const step of [
    "customer",
    "orders",
    "prefs",
    "profile",
    "tier",
    "crm",
    "summary",
  ])
    await expect(page.getByTestId(`rf__node-${step}`)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Changes, 4 active" }),
  ).toBeVisible();
});
