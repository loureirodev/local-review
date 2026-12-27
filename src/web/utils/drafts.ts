import { useEffect, useId } from "react";

/** The editors holding text not submitted yet. Outside React: it is only read
 *  when the tab is about to close, so typing re-renders nobody else. */
const drafts = new Set<string>();

export function addDraft(id: string): void {
  drafts.add(id);
}

export function removeDraft(id: string): void {
  drafts.delete(id);
}

export function hasDrafts(): boolean {
  return drafts.size > 0;
}

/** Registers the calling editor while `dirty`, until it closes. */
export function useDraft(dirty: boolean): void {
  const id = useId();
  useEffect(() => {
    if (!dirty) return;
    addDraft(id);
    return () => removeDraft(id);
  }, [id, dirty]);
}
