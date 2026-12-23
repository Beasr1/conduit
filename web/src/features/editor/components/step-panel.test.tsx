import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";

import { SidePanel } from "@/features/editor/components/side-panel";
import { createEditorStore, EditorContext } from "@/features/editor/store";
import type { components } from "@/gen/schema";
import { typeText, valueOf } from "@/test/expression";
import { answerEditor, renderEditor } from "@/test/editor";
import { specExample } from "@/test/fixtures";
import { shimReactFlow } from "@/test/react-flow";
import { renderAt } from "@/test/render";
// For its cleanup between tests, and to fail on any request the editor makes.
import "@/test/server";

type Definition = components["schemas"]["Definition"];
type Request = components["schemas"]["HTTPRequest"];

shimReactFlow();

// withCrm is the spec example with crm's request swapped for another.
function withCrm(request: Request): Definition {
  return {
    ...specExample,
    nodes: specExample.nodes.map((n) =>
      n.id === "crm" ? { ...n, request } : n,
    ),
  };
}

// crm's request in the spec example.
const crm: Request = {
  method: "POST",
  url: "https://crm.example.com/v1/contacts",
};

// pick clicks a step on the canvas, as a user picks it.
async function pick(id: string) {
  fireEvent.click(await screen.findByText(id));
}

// reopen closes the step's settings and picks it again, so its fields show
// what the draft holds rather than what was typed.
async function reopen(id: string) {
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  await waitFor(() => expect(screen.queryByRole("complementary")).toBeNull());
  await pick(id);
}

// type types into the field labelled label, on whichever tab it is: a tab's
// panel is named by its tab, so only fields count.
function type(label: string, value: string) {
  typeText(
    screen.getByLabelText(label, { selector: "input, textarea, .cm-content" }),
    value,
  );
}

test("picking a step opens its settings, and Close puts them away", async () => {
  renderEditor(specExample);
  await pick("crm");
  const panel = await screen.findByRole("complementary", {
    name: "HTTP step",
  });
  expect(within(panel).getByLabelText("Id")).toHaveProperty("value", "crm");
  expect(valueOf(within(panel).getByRole("textbox", { name: "URL" }))).toBe(
    "https://crm.example.com/v1/contacts",
  );
  fireEvent.click(within(panel).getByRole("button", { name: "Close" }));
  await waitFor(() => expect(screen.queryByRole("complementary")).toBeNull());
});

// The canvas deletes what's selected on Delete or Backspace pressed anywhere
// but in a text field, which once took the step being edited with it.
test.each(["Close", "Add HTTP step"])(
  "Delete and Backspace on the %s button leave the step alone",
  async (button) => {
    renderEditor(specExample);
    await pick("crm");
    const target = await screen.findByRole("button", { name: button });
    target.focus();
    for (const key of ["Backspace", "Delete"]) {
      fireEvent.keyDown(target, { key });
      fireEvent.keyUp(target, { key });
    }
    // React Flow deletes asynchronously: give it its turn first.
    await new Promise((r) => setTimeout(r));
    expect(screen.getByText("crm")).toBeTruthy();
    expect(
      screen.getByRole("complementary", { name: "HTTP step" }),
    ).toBeTruthy();
  },
);

test("an HTTP step's tabs are its blocks, and its Request's the parts of the call", async () => {
  renderEditor(specExample);
  await pick("crm");
  const panel = await screen.findByRole("complementary", {
    name: "HTTP step",
  });
  const tabs = (list: string) =>
    within(within(panel).getByRole("tablist", { name: list }))
      .getAllByRole("tab")
      .map((t) => t.textContent);
  const tab = (name: string) => within(panel).getByRole("tab", { name });
  expect(tabs("Blocks")).toEqual(["Request", "2xx", "+ Response", "Unhandled"]);
  expect(tabs("Request")).toEqual(["URL", "Headers", "Query", "Body", "Retry"]);
  expect(tab("Request").getAttribute("aria-selected")).toBe("true");
  expect(tab("URL").getAttribute("aria-selected")).toBe("true");
  fireEvent.click(tab("Retry"));
  type("Timeout (ms)", "30s");

  // A response's tab leads with its condition.
  fireEvent.click(tab("2xx"));
  expect(within(panel).queryByRole("tablist", { name: "Request" })).toBeNull();
  expect(
    within(panel).getByRole("group", { name: "When it answers 2xx" }),
  ).toBeTruthy();

  // Text that doesn't count yet is still there after a switch, on the tab
  // it was typed in.
  fireEvent.click(tab("Request"));
  expect(
    within(panel).getByRole("textbox", { name: "Timeout (ms)" }),
  ).toHaveProperty("value", "30s");
});

test("an arrow key moves to the next tab and opens it, in either row", async () => {
  renderEditor(specExample);
  await pick("crm");
  const url = await screen.findByRole("tab", { name: "URL" });
  url.focus();
  fireEvent.keyDown(url, { key: "ArrowRight" });
  expect(
    await screen.findByRole("button", { name: "Add header" }),
  ).toBeTruthy();
  const request = screen.getByRole("tab", { name: "Request" });
  request.focus();
  fireEvent.keyDown(request, { key: "ArrowRight" });
  expect(await screen.findByRole("textbox", { name: "2xx body" })).toBeTruthy();
});

// user answers 2xx or 404.
const branched: Definition = {
  ...specExample,
  nodes: specExample.nodes.map((n) =>
    n.id === "user" ? { ...n, outputs: [{ status: 404 }] } : n,
  ),
};

test("a click on a block of a step opens that part of it", async () => {
  renderEditor(branched);
  const user = await screen.findByTestId("rf__node-user");
  const opened = () =>
    screen
      .getAllByRole("tab")
      .find((t) => t.getAttribute("aria-selected") === "true")?.textContent;

  fireEvent.click(within(user).getByText("404"));
  await screen.findByRole("complementary", { name: "HTTP step" });
  expect(opened()).toBe("404");
  expect(screen.getByRole("textbox", { name: "404 body" })).toBeTruthy();
  fireEvent.click(within(user).getByText("2xx"));
  expect(opened()).toBe("2xx");
  fireEvent.click(within(user).getByText("+ Add"));
  expect(opened()).toBe("+ Response");
  // The rest of the step is its request: its id, method and URL.
  fireEvent.click(within(user).getByText(/^GET/));
  expect(opened()).toBe("Request");

  // Picking another step opens its request, whatever was open before.
  fireEvent.click(within(user).getByText("404"));
  fireEvent.click(screen.getByText("crm"));
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: "Id" })).toHaveProperty(
      "value",
      "crm",
    ),
  );
  expect(opened()).toBe("Request");
});

// point is the handle of a step's on the canvas: "in", or a response's.
function point(step: HTMLElement, handle: string): Element {
  const found = step.querySelector(
    `.react-flow__handle[data-handleid="${handle}"]`,
  );
  if (!found) throw new Error(`no ${handle} point`);
  return found;
}

// A click on a point opens its part, so it can't also start a connection
// the way React Flow's click-to-connect does.
test("clicking one point and then another opens each, and connects nothing", async () => {
  renderEditor(branched);
  const user = await screen.findByTestId("rf__node-user");
  const crm = screen.getByTestId("rf__node-crm");
  fireEvent.click(point(user, "404"));
  expect(
    (await screen.findByRole("tab", { name: "404" })).getAttribute(
      "aria-selected",
    ),
  ).toBe("true");
  fireEvent.click(point(crm, "in"));
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: "Id" })).toHaveProperty(
      "value",
      "crm",
    ),
  );
  expect(
    screen.getByRole("tab", { name: "Request" }).getAttribute("aria-selected"),
  ).toBe("true");
  // React Flow connects asynchronously: give it its turn first.
  await new Promise((r) => setTimeout(r));
  expect(document.querySelectorAll(".react-flow__edge")).toHaveLength(4);
});

// Each field is edited in one place: the call's form doesn't hold the body,
// so editing the call leaves the body as it was set.
test("editing the call leaves the request body as it was", async () => {
  renderEditor(specExample);
  await pick("crm");
  fireEvent.click(await screen.findByRole("tab", { name: "Body" }));
  typeText(screen.getByRole("textbox", { name: "Request body" }), "{ 'a': 1 }");
  type("URL", "https://crm.example.com/v2/contacts");
  // The Request opens again on the tab it was left on.
  await reopen("crm");
  expect(
    valueOf(await screen.findByRole("textbox", { name: "Request body" })),
  ).toBe("{ 'a': 1 }");
});

test("the id says how expressions read the step, by the id it has now", async () => {
  renderEditor(specExample);
  await pick("crm");
  const panel = await screen.findByRole("complementary", {
    name: "HTTP step",
  });
  expect(within(panel).getByText("nodes.crm")).toBeTruthy();
  type("Id", "contacts");
  fireEvent.blur(screen.getByRole("textbox", { name: "Id" }));
  expect(await within(panel).findByText("nodes.contacts")).toBeTruthy();
});

// A step's name is for people (plan 11): the canvas shows it first, in
// place of the id, which expressions go on reading it by.
test("a step's name goes on the canvas in place of its id, as it's typed", async () => {
  renderEditor({ nodes: [{ id: "merge", kind: "transform", expr: "1" }] });
  await pick("merge");
  await screen.findByRole("complementary", { name: "Transform step" });
  type("Name", "Build the profile");
  const card = screen.getByTestId("rf__node-merge");
  expect(await within(card).findByText("Build the profile")).toBeTruthy();
  expect(within(card).queryByText("merge")).toBeNull();
  // Emptied, the step has no name, and the canvas shows its id again.
  type("Name", "");
  expect(await within(card).findByText("merge")).toBeTruthy();
});

test("a problem with a step's name shows on its field", async () => {
  renderEditor(
    { nodes: [{ id: "merge", name: "Merge", kind: "transform", expr: "1" }] },
    [
      {
        pointer: "/nodes/0/name",
        code: "too_long",
        detail: "a name is at most 200 characters; this one is 201",
      },
    ],
  );
  await pick("Merge");
  const name = await screen.findByRole("textbox", { name: "Name" });
  expect(name.getAttribute("aria-invalid")).toBe("true");
  // In the panel's words: the server's, as a sentence.
  expect(
    screen.getByText("A name is at most 200 characters; this one is 201."),
  ).toBeTruthy();
});

test("the URL goes into the step as it's typed", async () => {
  renderEditor(specExample);
  await pick("crm");
  await screen.findByRole("textbox", { name: "URL" });
  type("URL", "https://crm.example.com/v2/contacts");
  expect(
    await screen.findByText("POST https://crm.example.com/v2/contacts"),
  ).toBeTruthy();
});

test("an id is checked as it's typed and taken when the field is left", async () => {
  renderEditor(specExample);
  await pick("crm");
  const id = await screen.findByLabelText("Id");

  type("Id", "Crm");
  expect(await screen.findByText(/^A lowercase letter/)).toBeTruthy();
  type("Id", "orders");
  expect(
    await screen.findByText("Another step already has this id."),
  ).toBeTruthy();
  fireEvent.blur(id);
  expect(screen.getByText("crm")).toBeTruthy();

  type("Id", "contacts");
  fireEvent.blur(id);
  expect(await screen.findByText("contacts")).toBeTruthy();
  expect(screen.queryByText("crm")).toBeNull();
  // The settings stay open on the renamed step, and its edges go with it.
  expect(screen.getByRole("complementary", { name: "HTTP step" })).toBeTruthy();
  await waitFor(() =>
    expect(document.querySelectorAll(".react-flow__edge")).toHaveLength(4),
  );
});

test("renaming says where expressions still read the old id", async () => {
  renderEditor(withCrm({ ...crm, body: '{"name": nodes.user.body.name}' }));
  await pick("user");
  const id = await screen.findByLabelText("Id");
  type("Id", "person");
  fireEvent.blur(id);
  const panel = screen.getByRole("complementary");
  const note = await within(panel).findByRole("status");
  expect(note.textContent).toBe(
    "Still reading nodes.user: crm's body. Change them to nodes.person.",
  );
  // What's code is set apart as code.
  expect(within(note).getByText("nodes.user")).toBeTruthy();
});

test("removing a header row leaves the other rows as they were", async () => {
  renderEditor(withCrm({ ...crm, headers: { A: "1", B: "2", C: "3" } }));
  await pick("crm");
  fireEvent.click(await screen.findByRole("tab", { name: "Headers" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove header 2" }));
  expect(screen.getByLabelText("Header 2 name")).toHaveProperty("value", "C");
  expect(valueOf(screen.getByLabelText("Header 2 value"))).toBe("3");

  fireEvent.click(screen.getByRole("button", { name: "Add header" }));
  type("Header 3 name", "D");
  type("Header 3 value", "4");
  await reopen("crm");
  await screen.findByLabelText("Header 1 name");
  for (const [label, value] of [
    ["Header 1 name", "A"],
    ["Header 2 name", "C"],
    ["Header 3 name", "D"],
    ["Header 3 value", "4"],
  ] as const)
    expect(valueOf(screen.getByLabelText(label))).toBe(value);
  expect(screen.queryByLabelText("Header 4 name")).toBeNull();
});

test("a repeated header name is marked, and the first one counts", async () => {
  renderEditor(withCrm({ ...crm, headers: { A: "1" } }));
  await pick("crm");
  fireEvent.click(await screen.findByRole("tab", { name: "Headers" }));
  fireEvent.click(screen.getByRole("button", { name: "Add header" }));
  type("Header 2 name", "A");
  type("Header 2 value", "2");
  expect(await screen.findByText("Another header has this name.")).toBeTruthy();
  await reopen("crm");
  expect(valueOf(await screen.findByLabelText("Header 1 value"))).toBe("1");
  expect(screen.queryByLabelText("Header 2 name")).toBeNull();
});

test("a number is kept once it's a whole number in range", async () => {
  renderEditor(specExample);
  await pick("crm");
  fireEvent.click(await screen.findByRole("tab", { name: "Retry" }));
  type("Timeout (ms)", "30s");
  expect(
    await screen.findByText(/^A whole number of milliseconds/),
  ).toBeTruthy();
  type("Attempts", "9");
  expect(await screen.findByText("A whole number from 2 to 5.")).toBeTruthy();
  await reopen("crm");
  expect(await screen.findByLabelText("Timeout (ms)")).toHaveProperty(
    "value",
    "",
  );
  expect(screen.getByLabelText("Attempts")).toHaveProperty("value", "");

  type("Timeout (ms)", "5000");
  type("Attempts", "3");
  fireEvent.click(screen.getByRole("checkbox", { name: "Idempotent" }));
  await reopen("crm");
  expect(await screen.findByLabelText("Timeout (ms)")).toHaveProperty(
    "value",
    "5000",
  );
  expect(screen.getByLabelText("Attempts")).toHaveProperty("value", "3");
  expect(
    screen
      .getByRole("checkbox", { name: "Idempotent" })
      .getAttribute("aria-checked"),
  ).toBe("true");
});

test("a transform's expression goes into the step as it's typed", async () => {
  renderEditor({ nodes: [{ id: "merge", kind: "transform", expr: "1" }] });
  await pick("merge");
  await screen.findByRole("complementary", { name: "Transform step" });
  type("Expression", "nodes.user.body");
  // On the canvas, which shows what the step holds.
  expect(
    await within(screen.getByTestId("rf__node-merge")).findByText(
      "nodes.user.body",
    ),
  ).toBeTruthy();
});

test("a transform step says how the steps after it read its value", async () => {
  renderEditor({ nodes: [{ id: "merge", kind: "transform", expr: "1" }] });
  await pick("merge");
  const panel = await screen.findByRole("complementary", {
    name: "Transform step",
  });
  expect(within(panel).getByText("nodes.merge")).toBeTruthy();
});

// Looking at a step, or typing what doesn't count yet, mustn't count as
// changing it: nothing could tell an untouched draft from a changed one.
test("typing that leaves the step as it was changes nothing", async () => {
  answerEditor();
  const store = createEditorStore(specExample);
  store.getState().pick("nodes", [{ id: "crm", selected: true }]);
  renderAt(
    <EditorContext value={store}>
      <SidePanel workflow="wf-1" />
    </EditorContext>,
  );
  const leave = (label: string) => {
    const field = screen.getByRole("textbox", { name: label });
    fireEvent.focus(field);
    fireEvent.blur(field);
  };
  leave("Id");
  leave("URL");
  fireEvent.click(screen.getByRole("tab", { name: "Headers" }));
  fireEvent.click(screen.getByRole("button", { name: "Add header" }));
  type("Header 1 value", "no name yet");
  fireEvent.click(screen.getByRole("tab", { name: "Retry" }));
  type("Timeout (ms)", "30s");
  leave("Attempts");
  expect(store.getState().draft).toBe(specExample);
});
