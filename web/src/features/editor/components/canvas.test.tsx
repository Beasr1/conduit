import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, test } from "vitest";

import type { components } from "@/gen/schema";
import { renderEditor } from "@/test/editor";
import { specExample } from "@/test/fixtures";
import { shimReactFlow } from "@/test/react-flow";

type Definition = components["schemas"]["Definition"];

shimReactFlow();

// What the canvas says to a screen reader: each step's and connection's
// name, what it is, and what to press on it.

// told is what an element of the canvas says to press on it.
const told = (el: Element) =>
  document.getElementById(el.getAttribute("aria-describedby") ?? "")
    ?.textContent;

// named is the spec example with a name on user, and no URL on crm.
const named: Definition = {
  ...specExample,
  nodes: specExample.nodes.map((n) =>
    n.id === "user"
      ? { ...n, name: "Find the customer" }
      : n.id === "crm"
        ? { ...n, request: { method: "POST", url: "" } }
        : n,
  ),
};

test("a step is said by its name, or its id, as the kind of step it is, with its problems, and the response as a card", async () => {
  renderEditor(named, [
    {
      pointer: "/nodes/3/request/url",
      code: "required",
      detail: "a request needs a url",
    },
  ]);
  const user = await screen.findByTestId("rf__node-user");
  expect(user.getAttribute("aria-label")).toBe("Find the customer");
  expect(user.getAttribute("aria-roledescription")).toBe("HTTP step");
  await waitFor(() =>
    expect(screen.getByTestId("rf__node-crm").getAttribute("aria-label")).toBe(
      "crm (1 problem)",
    ),
  );
  const card = screen.getByTestId("rf__node-#response");
  expect(card.getAttribute("aria-label")).toBe("Response");
  expect(card.getAttribute("aria-roledescription")).toBe("card");

  expect(told(user)).toBe(
    "Press Enter or Space to select a step. You can then move it with the arrow keys, further with Shift, press Delete to remove it, or Escape to cancel.",
  );
  // The response can't be moved or removed.
  expect(told(card)).toBe(
    "Press Enter or Space to select it, or Escape to cancel.",
  );
});

// at is where a step is drawn on the canvas, from its transform.
function at(step: HTMLElement): [number, number] {
  const [, x, y] =
    /translate\(([-\d.]+)px, ?([-\d.]+)px\)/.exec(step.style.transform) ?? [];
  return [Number(x), Number(y)];
}

test("the arrow keys move a picked step, 5 px a press or 20 with Shift, and say so", async () => {
  renderEditor(specExample);
  const user = await screen.findByTestId("rf__node-user");
  const [x, y] = at(user);
  user.focus();
  fireEvent.keyDown(user, { key: "Enter" });
  await screen.findByRole("complementary", { name: "HTTP step" });
  fireEvent.keyDown(user, { key: "ArrowRight" });
  await waitFor(() => expect(at(user)).toEqual([x + 5, y]));
  expect(document.querySelector("[aria-live='assertive']")?.textContent).toBe(
    "Moved right.",
  );
  fireEvent.keyDown(user, { key: "ArrowDown", shiftKey: true });
  await waitFor(() => expect(at(user)).toEqual([x + 5, y + 20]));
  expect(document.querySelector("[aria-live='assertive']")?.textContent).toBe(
    "Moved down.",
  );
});

test("a connection is said as one, by its steps' names, and so is what to press", async () => {
  renderEditor(named);
  const line = await screen.findByTestId("rf__edge-user->orders");
  expect(line.getAttribute("aria-label")).toBe(
    "From Find the customer, its 2xx, to orders",
  );
  expect(line.getAttribute("aria-roledescription")).toBe("connection");
  expect(told(line)).toBe(
    "Press Enter or Space to select a connection. You can then press Delete to remove it, or Escape to cancel.",
  );
});
