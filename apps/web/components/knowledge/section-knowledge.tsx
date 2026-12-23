"use client";

import {
  useCallback,
  useEffect,
  useId,
  useState,
  useSyncExternalStore,
} from "react";
import {
  SectionKnowledgeProvider,
  type SectionKnowledgeProps,
} from "@/components/rich-text/secret-section";
import {
  createKnowledgeStore,
  type KnowledgeStore,
} from "@/lib/knowledge-store";
import { useCanAuthor } from "@/lib/project-context";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes";
import { WhoKnows } from "./who-knows";

/**
 * The stores of the sections shown so far, one for each section, so the page
 * and the editor state the same answer and a change that failed to save
 * outlasts the chip it was made in.
 */
function createSectionStores() {
  const stores = new Map<string, KnowledgeStore>();
  const listeners = new Set<() => void>();
  return {
    of(projectSlug: string, sectionId: string): KnowledgeStore {
      const key = `${projectSlug}/${sectionId}`;
      let store = stores.get(key);
      if (!store) {
        store = createKnowledgeStore(projectSlug, "section", sectionId);
        store.subscribe(() => listeners.forEach((listener) => listener()));
        stores.set(key, store);
      }
      return store;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    hasUnsaved: () =>
      [...stores.values()].some((store) => store.getState().unsaved !== null),
    discardAll: () => {
      for (const store of stores.values()) {
        if (store.getState().unsaved) store.discard();
      }
    },
  };
}

/**
 * Gives every secret section in the workspace its "Who knows this?" control,
 * for authors. Leaving the page asks first while a change isn't saved.
 */
export function SectionKnowledge({ children }: { children: React.ReactNode }) {
  const canAuthor = useCanAuthor();
  const [stores] = useState(createSectionStores);
  const unsaved = useSyncExternalStore(
    stores.subscribe,
    stores.hasUnsaved,
    stores.hasUnsaved,
  );
  useUnsavedChangesGuard(unsaved, stores.discardAll);
  const render = useCallback(
    ({ projectSlug, sectionId, grantCount }: SectionKnowledgeProps) => (
      <SectionWhoKnows
        key={sectionId}
        projectSlug={projectSlug}
        sectionId={sectionId}
        grantCount={grantCount}
        store={stores.of(projectSlug, sectionId)}
      />
    ),
    [stores],
  );
  return (
    <SectionKnowledgeProvider value={canAuthor ? render : null}>
      {children}
    </SectionKnowledgeProvider>
  );
}

/** "Who knows this?" for a saved section. Each change is saved at once. */
function SectionWhoKnows({
  projectSlug,
  sectionId,
  grantCount,
  store,
}: SectionKnowledgeProps & { store: KnowledgeStore }) {
  const id = useId();
  // Someone else may have changed the grants since another chip read them.
  useEffect(() => void store.refresh(), [store]);
  return (
    <WhoKnows
      id={id}
      projectSlug={projectSlug}
      kind="section"
      recordId={sectionId}
      hideLabel
      value={{ secret: true, grants: null }}
      onChange={() => {}}
      store={store}
      grantCount={grantCount}
    />
  );
}
