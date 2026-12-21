import { EditorView } from "@codemirror/view";
import { act, fireEvent } from "@testing-library/react";

// An expression field is CodeMirror's (plan 10), which fireEvent.change
// can't reach, as its text isn't an input's value.

function viewOf(field: HTMLElement): EditorView {
  const view = EditorView.findFromDOM(field);
  if (!view)
    throw new Error(`${field.id || "the field"} isn't an expression editor`);
  return view;
}

// typeExpression replaces an expression field's text, as typing it would.
export function typeExpression(field: HTMLElement, text: string) {
  const view = viewOf(field);
  act(() =>
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: text },
    }),
  );
}

// expressionOf is the text in an expression field.
export function expressionOf(field: HTMLElement): string {
  return viewOf(field).state.doc.toString();
}

const isExpression = (field: HTMLElement) =>
  field.classList.contains("cm-content");

// typeText types into a field, an expression's or an input's alike.
export function typeText(field: HTMLElement, text: string) {
  if (isExpression(field)) typeExpression(field, text);
  else fireEvent.change(field, { target: { value: text } });
}

// valueOf is what a field holds, an expression's or an input's alike.
export function valueOf(field: HTMLElement): string {
  return isExpression(field)
    ? expressionOf(field)
    : (field as HTMLInputElement).value;
}

// selectAt puts the cursor in an expression field at a position.
export function selectAt(field: HTMLElement, at: number) {
  const view = viewOf(field);
  act(() => view.dispatch({ selection: { anchor: at } }));
}
