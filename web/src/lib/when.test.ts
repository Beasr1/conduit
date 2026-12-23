import { expect, test } from "vitest";

import { when } from "@/lib/when";

const now = new Date("2026-12-23T12:00:00Z");

test("a moment says its day and its time to the minute, and its year only when it isn't this one", () => {
  const june = "2026-06-15T14:07:47Z";
  expect(when(june, now)).toContain("15");
  expect(when(june, now)).not.toContain("2026");
  expect(when(june, now)).not.toContain("47");
  expect(when(june, now).length).toBeLessThan(
    new Date(june).toLocaleString().length,
  );
  expect(when("2025-06-15T14:07:47Z", now)).toContain("2025");
});
