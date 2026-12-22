import { EditorView } from "@codemirror/view";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";

import { ExpressionEditor } from "@/components/expression-editor";
import { valueOf } from "@/test/expression";

afterEach(cleanup);

function Editor({
  template = false,
  initial = "",
}: {
  template?: boolean;
  initial?: string;
}) {
  const [value, setValue] = useState(initial);
  return (
    <ExpressionEditor
      id="field"
      label="Field"
      template={template}
      value={value}
      onChange={setValue}
    />
  );
}

// paste pastes text at the end, as a paste with the cursor there does.
function paste(field: HTMLElement, text: string) {
  const view = EditorView.findFromDOM(field)!;
  act(() => {
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    view.dispatch(view.state.replaceSelection(text));
  });
}

test("a template stays on one line: a newline pasted into it is dropped, and the cursor goes after what was pasted", () => {
  render(<Editor template initial="https://x/" />);
  const field = screen.getByRole("textbox", { name: "Field" });
  expect(field.getAttribute("aria-multiline")).toBe("false");
  paste(field, "users/\n{{ user_id }}\n");
  expect(valueOf(field)).toBe("https://x/users/{{ user_id }}");
  expect(EditorView.findFromDOM(field)!.state.selection.main.head).toBe(29);
});

test("Enter in a template submits its form, as in an input", () => {
  const submitted = vi.fn((e: SubmitEvent) => e.preventDefault());
  render(
    <form onSubmit={(e) => submitted(e.nativeEvent as SubmitEvent)}>
      <Editor template initial="https://x/" />
    </form>,
  );
  const field = screen.getByRole("textbox", { name: "Field" });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(submitted).toHaveBeenCalledOnce();
  expect(valueOf(field)).toBe("https://x/");
});

// A long URL scrolls in its field, as in an input, rather than wrapping
// onto a second line that splits a {{ and grows the field past the method
// beside it.
test("a template doesn't wrap", () => {
  render(<Editor template initial="https://x/" />);
  const field = screen.getByRole("textbox", { name: "Field" });
  expect(field.classList.contains("cm-lineWrapping")).toBe(false);
});

test("an expression keeps its lines, and wraps them", () => {
  render(<Editor initial="a" />);
  const field = screen.getByRole("textbox", { name: "Field" });
  expect(field.getAttribute("aria-multiline")).toBe("true");
  expect(field.classList.contains("cm-lineWrapping")).toBe(true);
  paste(field, "\n& b");
  expect(valueOf(field)).toBe("a\n& b");
});

test("its label and id follow what it's given, as a row moving up a list is renamed", () => {
  const { rerender } = render(
    <ExpressionEditor id="row-3" label="Row 3" value="" onChange={() => {}} />,
  );
  rerender(
    <ExpressionEditor
      id="row-2"
      label="Row 2"
      invalid
      value=""
      onChange={() => {}}
    />,
  );
  const field = screen.getByRole("textbox", { name: "Row 2" });
  expect(field.id).toBe("row-2");
  expect(field.getAttribute("aria-invalid")).toBe("true");
});
