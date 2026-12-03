import { expect, test } from "vitest";

import {
  changedSince,
  checkSaid,
  lastResults,
  readValue,
  showValue,
} from "@/features/editor/checks";
import type { components } from "@/gen/schema";

type SuiteRun = components["schemas"]["SuiteRun"];
type TestResult = components["schemas"]["TestResult"];

// A value is JSON when it reads as JSON, and text otherwise, so QA types
// 404, true or vip, and "404" for the text.
test.each([
  ["404", 404],
  ["true", true],
  ['"404"', "404"],
  ["vip", "vip"],
  ["not found", "not found"],
  ['{"tier": "vip"}', { tier: "vip" }],
  ["  12.5 ", 12.5],
  ["", undefined],
])("value text %j reads as %j", (text, value) => {
  expect(readValue(text)).toEqual(value);
});

test.each([
  [404, "404"],
  ["vip", "vip"],
  ["404", '"404"'],
  ["true", '"true"'],
  [{ tier: "vip" }, '{"tier":"vip"}'],
  [undefined, ""],
])("value %j shows as %j, which reads back as it", (value, text) => {
  expect(showValue(value)).toBe(text);
  expect(readValue(text)).toEqual(value);
});

test.each([
  [
    { path: "status", is: "equals", value: 404 },
    { passed: true, found: 404 },
    "status equals 404",
  ],
  [
    { path: "status", is: "equals", value: 404 },
    { passed: false, found: 200 },
    "status: expected 404, found 200",
  ],
  [
    { path: "body.title", is: "contains", value: "not found" },
    { passed: false, found: "gone" },
    'body.title: expected to contain "not found", found "gone"',
  ],
  [
    { path: "body.id", is: "exists" },
    { passed: false },
    "body.id: expected to exist, found nothing",
  ],
  [
    { path: "body.id", is: "exists" },
    { passed: true, found: "7" },
    "body.id exists",
  ],
  [
    { path: "ms", is: "below", value: 2000 },
    { passed: false, found: 2300 },
    "ms: expected below 2000, found 2300",
  ],
  [
    { path: "ms", is: "above", value: 0 },
    { passed: true, found: 12 },
    "ms above 0",
  ],
  [{ expr: "body.count = 2" }, { passed: false }, "body.count = 2: false"],
  [{ expr: "body.count = 2" }, { passed: true }, "body.count = 2"],
  [
    { path: "body.x", is: "below", value: 1 },
    { passed: false, detail: "it gave no value" },
    "body.x: it gave no value",
  ],
] as const)("%j with %j says %j", (check, result, said) => {
  expect(checkSaid(check, result)).toBe(said);
});

const result = (test_id: string, status: TestResult["status"]): TestResult => ({
  test_id,
  status,
  checks: [],
  test: { name: test_id, input: null, checks: [] },
});

const suite = (
  id: string,
  whole: boolean,
  results: TestResult[],
  status: SuiteRun["status"] = "passed",
): SuiteRun => ({
  id,
  workflow_id: "wf-1",
  revision: 2,
  whole,
  status,
  total: results.length,
  passed: results.filter((r) => r.status === "passed").length,
  failed: results.filter((r) => r.status !== "passed").length,
  provenance: { actor: "token" },
  started_at: "2026-12-03T10:00:00Z",
  results,
});

// Newest first: a test run alone after the whole suite shows its own
// result; the rest show the whole suite's.
test("each test's last result is the newest run's that has it", () => {
  const last = lastResults([
    suite("s3", false, [result("t1", "passed")]),
    suite("s2", true, [result("t1", "failed"), result("t2", "passed")]),
    suite("s1", true, [result("t1", "failed"), result("t2", "failed")]),
  ]);
  expect(last.get("t1")?.result.status).toBe("passed");
  expect(last.get("t1")?.run.id).toBe("s3");
  expect(last.get("t2")?.run.id).toBe("s2");
  expect(last.get("t3")).toBeUndefined();
});

test("a test changed after a suite run started isn't what that run ran", () => {
  const run = suite("s1", true, []);
  expect(changedSince({ updated_at: "2026-12-03T10:00:01Z" }, run)).toBe(true);
  expect(changedSince({ updated_at: "2026-12-03T09:59:59Z" }, run)).toBe(false);
  expect(changedSince({ updated_at: "2026-12-03T10:00:01Z" }, undefined)).toBe(
    false,
  );
});
