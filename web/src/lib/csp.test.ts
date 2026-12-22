import { afterEach, expect, test, vi } from "vitest";

// cspNonce is read once, as the module loads, so each test writes the page's
// <meta> and then loads it afresh.
async function nonceWith(meta: string): Promise<string | undefined> {
  document.head.innerHTML = meta;
  vi.resetModules();
  return (await import("@/lib/csp")).cspNonce;
}

afterEach(() => {
  document.head.innerHTML = "";
});

// The nonce is in an attribute a browser hides from the page's markup once
// the policy came in a header, so only script reads it, through .nonce.
test("reads the nonce from the meta's nonce attribute", async () => {
  expect(await nonceWith(`<meta property="csp-nonce" nonce="a1b2" />`)).toBe(
    "a1b2",
  );
});

test("has none where nginx didn't fill it in, as under Vite", async () => {
  expect(
    await nonceWith(`<meta property="csp-nonce" nonce="__CSP_NONCE__" />`),
  ).toBeUndefined();
  expect(await nonceWith("")).toBeUndefined();
});
