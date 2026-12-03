import { createContext, useContext, useMemo, useState } from "react";

import { useSaveDraft } from "@/features/editor/hooks/use-save";
import { useEditor, useEditorStore } from "@/features/editor/store";
import type { components } from "@/gen/schema";
import { ApiError } from "@/lib/api";

type Definition = components["schemas"]["Definition"];
type Revision = components["schemas"]["Revision"];
type Workflow = components["schemas"]["Workflow"];

// changed says whether a draft differs from the one last saved or opened.
export function changed(draft: Definition, saved: Definition): boolean {
  return draft !== saved && JSON.stringify(draft) !== JSON.stringify(saved);
}

// Saved is where the draft stands against what's saved, and how to save
// it, for the header's Save, Run and Publish and the Tests panel's runs
// alike, so a save from either moves both on.
export interface Saved {
  // The revision the draft builds on, sent as If-Match, and the draft as it
  // was saved or opened, which unsaved changes are measured against.
  base: number;
  saved: Definition;
  dirty: boolean;
  // A newer revision exists when a save was refused for one, or when the
  // workflow, fetched again as the window regains focus, says so. Nothing
  // is saved over it.
  newer: boolean;
  save: ReturnType<typeof useSaveDraft>;
  // saveDraft saves the draft as it is now, building on revision on. It
  // gives the revision made, or undefined when save.error says why not.
  saveDraft: (on: number) => Promise<Revision | undefined>;
  // revision is the revision a run goes on: the one the draft builds on,
  // once unsaved changes are saved.
  revision: () => Promise<number | undefined>;
}

export const SavedContext = createContext<Saved | null>(null);

export function useSaved(): Saved {
  const saved = useContext(SavedContext);
  if (!saved) throw new Error("useSaved is for inside the editor");
  return saved;
}

// useSaving keeps where the draft of the workflow opened at revision opened
// stands, for SavedContext.
export function useSaving(workflow: Workflow, opened: Revision): Saved {
  const editor = useEditorStore();
  const draft = useEditor((s) => s.draft);
  const save = useSaveDraft(workflow.id);
  const [base, setBase] = useState(opened.revision);
  const [saved, setSaved] = useState<Definition>(opened.definition);
  const dirty = useMemo(() => changed(draft, saved), [draft, saved]);
  const refused = save.error instanceof ApiError && save.error.status === 412;
  const newer = refused || workflow.latest_revision > base;

  async function saveDraft(on: number) {
    const sent = editor.getState().draft;
    try {
      const revision = await save.mutateAsync({ draft: sent, base: on });
      setBase(revision.revision);
      setSaved(sent);
      return revision;
    } catch {
      return undefined; // save.error says what went wrong
    }
  }

  return {
    base,
    saved,
    dirty,
    newer,
    save,
    saveDraft,
    revision: async () => (dirty ? (await saveDraft(base))?.revision : base),
  };
}
