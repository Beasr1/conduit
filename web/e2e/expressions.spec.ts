import { expect, type Page, test } from "@playwright/test";

import { signIn, step } from "./editor";
import { stack } from "./stack";

// Plan 10's fields, in a browser, as typed: an upstream's URL completes
// its parameters inside its {{ }}, an expression the fields of what it
// reads and the constants, and a test's check the last answer's; a syntax
// error is marked where it is, and says what's wrong; brackets are matched,
// and Tab leaves every field. The upstream's page comes first, as the
// editor asks before leaving a draft.
test("jsonata fields: completed and marked as they're typed", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));

  const tag = Date.now().toString(36);
  const auth = { Authorization: `Bearer ${stack.token}` };
  const greeting = `greeting_${tag}`;
  const constant = await page.request.post("/api/v1/constants", {
    headers: auth,
    data: { name: greeting, value: "Hello" },
  });
  expect(constant.status()).toBe(201);
  const up = await page.request.post("/api/v1/upstreams", {
    headers: auth,
    data: {
      name: `Users ${tag}`,
      definition: {
        parameters: [{ name: "user_id", sample: "7" }],
        request: {
          method: "GET",
          url: `${stack.upstream}/users/{{ user_id }}`,
        },
        sample: {
          body: { id: "7", name: "User 7", email: "user7@example.com" },
        },
      },
    },
  });
  expect(up.status()).toBe(201);
  const upstream = ((await up.json()) as { upstream: { id: string } }).upstream
    .id;
  const made = await page.request.post("/api/v1/workflows", {
    headers: auth,
    data: {
      slug: `greet-${tag}`,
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
            expr: "nodes.user.body",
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

  // On the upstream's page, its URL offers the parameters inside {{ }},
  // and typing { twice makes the braces.
  await page.goto(`/upstreams/${upstream}`);
  const url = page.getByRole("textbox", { name: "URL", exact: true });
  await expect(url).toHaveText(`${stack.upstream}/users/{{ user_id }}`);
  await url.click();
  await url.press("End");
  await url.pressSequentially("?q={{ us");
  await page.getByRole("option", { name: "user_id", exact: true }).click();
  await expect(url).toHaveText(
    `${stack.upstream}/users/{{ user_id }}?q={{ user_id}}`,
  );

  // Tab leaves it, as it leaves an input, and puts nothing in it.
  await url.press("Tab");
  await expect(url).not.toBeFocused();
  await expect(url).toHaveText(
    `${stack.upstream}/users/{{ user_id }}?q={{ user_id}}`,
  );

  // A header's value is a template too: an empty {{ }} is marked.
  await page.getByRole("tab", { name: "Headers" }).click();
  await page.getByRole("button", { name: "Add header" }).click();
  await page.getByLabel("Header 1 name", { exact: true }).fill("Authorization");
  await page
    .getByRole("textbox", { name: "Header 1 value", exact: true })
    .fill("Bearer {{ }}");
  await expectMark(page, "Nothing's between these braces.");

  // QA's check reads the answer: once the test has run, it offers the
  // fields of the body that came back.
  await page.goto(`/workflows/${workflow.id}`);
  await page.getByRole("button", { name: "Tests" }).click();
  const tests = page.getByRole("complementary", { name: "Tests" });
  await tests.getByRole("button", { name: "Add test" }).click();
  await tests.getByLabel("Name", { exact: true }).fill("user 7");
  await tests.getByRole("button", { name: "Run this test" }).click();
  await expect(
    tests.getByRole("heading", { name: "Passed on revision 1" }),
  ).toBeVisible();
  await tests.getByRole("button", { name: "Add check" }).click();
  await tests.getByRole("combobox", { name: "Check 2 matcher" }).click();
  await page.getByRole("option", { name: "JSONata", exact: true }).click();
  const check = tests.getByRole("textbox", { name: "Check 2 expression" });
  await check.click();
  await check.pressSequentially("body.");
  await page.getByRole("option", { name: "email", exact: true }).click();
  await expect(check).toHaveText("body.email");

  // A transform's expression offers the fields of the step it reads.
  await page.getByRole("button", { name: "Fit View" }).click();
  await step(page, "greet").getByText("greet", { exact: true }).click();
  const expression = page
    .getByRole("complementary", { name: "Transform step" })
    .getByLabel("Expression", { exact: true });
  await expression.fill("");
  await expression.pressSequentially("nodes.user.body.");
  await expect(
    page.getByRole("option", { name: "email", exact: true }),
  ).toBeVisible();
  await page.getByRole("option", { name: "name", exact: true }).click();
  await expect(expression).toHaveText("nodes.user.body.name");

  // After $const., the constants.
  await expression.press("End");
  await expression.pressSequentially(" & $const.");
  await page.getByRole("option", { name: greeting, exact: true }).click();
  await expect(expression).toHaveText(
    `nodes.user.body.name & $const.${greeting}`,
  );

  // Tab leaves an expression too; Mod-] and Mod-[ indent its line.
  await expression.press("Tab");
  await expect(expression).not.toBeFocused();
  await expect(expression).toHaveText(
    `nodes.user.body.name & $const.${greeting}`,
  );
  await expression.click();
  await expression.press("ControlOrMeta+BracketRight");
  await expect(expression).toHaveText(
    `  nodes.user.body.name & $const.${greeting}`,
  );
  await expression.press("ControlOrMeta+BracketLeft");
  await expect(expression).toHaveText(
    `nodes.user.body.name & $const.${greeting}`,
  );

  // The cursor beside a bracket marks it and the one it pairs with.
  await expression.fill("$string(nodes.user.body.name)");
  await expression.press("End");
  await expect(expression.locator(".cm-matchingBracket")).toHaveText([
    "(",
    ")",
  ]);

  // What doesn't fit is marked where it is, and says so.
  await expression.press("End");
  await expression.pressSequentially(" )");
  await expectMark(page, '")" doesn\'t fit here.');

  expect(errors).toEqual([]);
});

// Under the page's style and font policy, as nginx sends it with a nonce in
// the page: CodeMirror's styles carry the nonce and apply, nothing is
// refused, a font inlined as a data: URI included, and the nonce shows in no
// attribute, where a selector could read it out, even once a second editor
// has mounted. jsdom can't tell: it puts a .nonce set into the attribute,
// which a browser doesn't.
test("jsonata fields: styled under the page's nonce, which stays hidden", async ({
  page,
}) => {
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() !== "document") return route.fallback();
    const response = await route.fetch();
    await route.fulfill({
      response,
      body: (await response.text()).replace("__CSP_NONCE__", nonce),
      headers: {
        ...response.headers(),
        "content-security-policy": `style-src 'self' 'nonce-${nonce}'; font-src 'self'`,
      },
    });
  });
  await page.addInitScript(() => {
    const refused: string[] = [];
    Object.assign(window, { refused });
    document.addEventListener("securitypolicyviolation", (e) =>
      refused.push(e.violatedDirective),
    );
  });

  const up = await page.request.post("/api/v1/upstreams", {
    headers: { Authorization: `Bearer ${stack.token}` },
    data: {
      name: `Nonce ${Date.now().toString(36)}`,
      definition: {
        request: { method: "GET", url: `${stack.upstream}/users/7` },
        sample: { body: { id: "7" } },
      },
    },
  });
  expect(up.status()).toBe(201);
  const { upstream } = (await up.json()) as { upstream: { id: string } };
  await signIn(page);
  await page.goto(`/upstreams/${upstream.id}`);
  await expect(
    page.getByRole("textbox", { name: "URL", exact: true }),
  ).toHaveText(`${stack.upstream}/users/7`);
  await page.getByRole("tab", { name: "Headers" }).click();
  await page.getByRole("button", { name: "Add header" }).click();
  await expect(
    page.getByRole("textbox", { name: "Header 1 value", exact: true }),
  ).toBeVisible();

  const seen = await page.evaluate((nonce) => {
    const styles = [...document.querySelectorAll("style")];
    return {
      editors: document.querySelectorAll(".cm-editor").length > 1,
      styled: getComputedStyle(document.querySelector(".cm-editor")!).display,
      nonced: styles.filter((s) => s.nonce === nonce).length,
      shown: [...document.querySelectorAll("[nonce]")]
        .filter((e) => e.getAttribute("nonce") !== "")
        .map((e) => e.tagName),
      refused: (window as unknown as { refused: string[] }).refused,
    };
  }, nonce);
  expect(seen).toEqual({
    editors: true,
    styled: "flex",
    nonced: 1,
    shown: [],
    refused: [],
  });
});

// expectMark waits for a syntax error's mark, and hovers it for what it
// says. The server's check coming back marks the field invalid, which can
// put a tooltip away as it opens, so the mouse comes again until it shows.
async function expectMark(page: Page, message: string) {
  const mark = page.locator(".cm-lintRange-error").last();
  await expect(mark).toBeVisible();
  await expect(async () => {
    await page.mouse.move(0, 0);
    await mark.hover();
    await expect(page.locator(".cm-tooltip-lint")).toHaveText(message, {
      timeout: 1000,
    });
  }).toPass();
}
