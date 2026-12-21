import { expect, test } from "vitest";

import { fieldsAt } from "@/features/editor/expressions";

const doc = {
  input: { user_id: "7" },
  nodes: {
    customer: { status: 200, body: { id: "7", name: "User 7" } },
    orders: {
      body: {
        orders: [
          { id: "o-1", total: 25 },
          { id: "o-2", total: 40, paid: true },
        ],
      },
    },
  },
};

test.each([
  [[], ["input", "nodes"]],
  [["nodes"], ["customer", "orders"]],
  [
    ["nodes", "customer", "body"],
    ["id", "name"],
  ],
  // A list's fields are every item's.
  [
    ["nodes", "orders", "body", "orders"],
    ["id", "total", "paid"],
  ],
  [["nodes", "crm"], undefined],
  // A value that isn't an object has no fields.
  [["nodes", "customer", "status"], undefined],
] as const)("the fields at %j are %j", (path, fields) => {
  expect(fieldsAt(doc, path)).toEqual(fields);
});
