import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { bracketMatching, syntaxHighlighting } from "@codemirror/language";
import { Compartment, EditorState } from "@codemirror/state";
import {
  EditorView,
  keymap,
  placeholder as placeholderText,
} from "@codemirror/view";
import { classHighlighter } from "@lezer/highlight";
import { jsonata } from "codemirror-lang-jsonata";
import {
  type Ref,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";

import { useReadOnly } from "@/components/read-only";
import { cspNonce } from "@/lib/csp";

export interface ExpressionHandle {
  // insert puts text where the cursor is, or at the end before the field
  // has had the cursor, and the cursor after it.
  insert: (text: string) => void;
}

// What changes between renders, read by the editor as it's needed.
interface Latest {
  onChange: (text: string) => void;
  onFocus?: () => void;
  fields?: (path: readonly string[]) => readonly string[] | undefined;
}

// ExpressionEditor edits a JSONata expression (plan 10): highlighted,
// brackets matched, its syntax errors marked where they are, and the
// fields at a path, $const's names and the functions offered as it's
// typed. Tab leaves it, as from any field; Mod-] and Mod-[ indent. Its
// content carries id, for the problem list to focus, and is labelled by
// the element labelledBy names, or by label where none shows. Compact, it
// starts one line high. Read-only when what's open is archived.
export function ExpressionEditor({
  id,
  labelledBy,
  label,
  compact = false,
  variables = ["const"],
  value,
  onChange,
  onFocus,
  invalid = false,
  placeholder,
  fields,
  ref,
}: {
  id: string;
  labelledBy?: string;
  label?: string;
  compact?: boolean;
  // Variables offered beside the functions, without their $.
  variables?: readonly string[];
  value: string;
  onChange: (text: string) => void;
  onFocus?: () => void;
  invalid?: boolean;
  placeholder?: string;
  fields?: (path: readonly string[]) => readonly string[] | undefined;
  ref?: Ref<ExpressionHandle>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const used = useRef(false);
  const latest = useRef<Latest>({ onChange, onFocus, fields });
  const readOnly = useReadOnly();
  const [mount] = useState(() => ({
    doc: value,
    id,
    labelledBy,
    label,
    variables,
    placeholder,
    editable: new Compartment(),
    invalid: new Compartment(),
  }));

  useEffect(() => {
    latest.current = { onChange, onFocus, fields };
  });

  useEffect(() => {
    const v = new EditorView({
      parent: host.current ?? undefined,
      state: EditorState.create({
        doc: mount.doc,
        extensions: [
          jsonata({
            fields: (path) => latest.current.fields?.(path),
            variables: mount.variables,
          }),
          syntaxHighlighting(classHighlighter),
          history(),
          closeBrackets(),
          bracketMatching(),
          autocompletion(),
          keymap.of([
            ...closeBracketsKeymap,
            ...defaultKeymap,
            ...historyKeymap,
            ...completionKeymap,
          ]),
          EditorView.lineWrapping,
          ...(mount.placeholder ? [placeholderText(mount.placeholder)] : []),
          EditorView.contentAttributes.of({
            id: mount.id,
            ...(mount.label
              ? { "aria-label": mount.label }
              : { "aria-labelledby": mount.labelledBy ?? "" }),
            spellcheck: "false",
          }),
          mount.invalid.of([]),
          mount.editable.of([]),
          ...(cspNonce ? [EditorView.cspNonce.of(cspNonce)] : []),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) latest.current.onChange(u.state.doc.toString());
          }),
          EditorView.domEventHandlers({
            focus: () => {
              used.current = true;
              latest.current.onFocus?.();
            },
          }),
        ],
      }),
    });
    view.current = v;
    return () => {
      v.destroy();
      view.current = null;
    };
  }, [mount]);

  useEffect(() => {
    view.current?.dispatch({
      effects: mount.editable.reconfigure([
        EditorView.editable.of(!readOnly),
        EditorState.readOnly.of(readOnly),
      ]),
    });
  }, [mount, readOnly]);

  useEffect(() => {
    view.current?.dispatch({
      effects: mount.invalid.reconfigure(
        EditorView.contentAttributes.of({ "aria-invalid": String(invalid) }),
      ),
    });
  }, [mount, invalid]);

  // A value set from outside, rather than typed, replaces the text.
  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value)
      v.dispatch({
        changes: { from: 0, to: v.state.doc.length, insert: value },
      });
  }, [value]);

  useImperativeHandle(
    ref,
    () => ({
      insert(text) {
        const v = view.current;
        if (!v) return;
        const end = v.state.doc.length;
        const { from, to } = used.current
          ? v.state.selection.main
          : { from: end, to: end };
        v.dispatch({
          changes: { from, to, insert: text },
          selection: { anchor: from + text.length },
        });
        v.focus();
      },
    }),
    [],
  );

  return (
    <div
      ref={host}
      data-expression
      data-invalid={invalid || undefined}
      className={`${compact ? "min-h-9" : "min-h-24"} w-full rounded-lg border border-input bg-transparent font-mono text-sm text-foreground transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 data-invalid:border-destructive data-invalid:ring-3 data-invalid:ring-destructive/20 dark:bg-input/30`}
    />
  );
}
