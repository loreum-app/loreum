"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Button, buttonVariants } from "@loreum/ui/button";
import { api, ApiError } from "@/lib/api";
import {
  dropCopy,
  leftCopies,
  onCopiesChange,
  type KeptCopy,
} from "@/lib/co-editing/kept-copies";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes";
import { WordsPanel } from "./words-panel";

/** Loaded only when there are words to show, because it brings Yjs. */
async function wordsOfCopy({ state, place }: KeptCopy): Promise<string> {
  const { wordsInState } = await import("@/lib/co-editing/document-text");
  return wordsInState(state, place.model);
}

/**
 * The open world's texts with changes that this browser kept and no editor is
 * saving. Opening such a text saves them.
 */
export function KeptTextsNotice({
  userId,
  projectId,
}: {
  userId: string;
  projectId: string;
}) {
  const [copies, setCopies] = useState<KeptCopy[]>([]);
  const pathname = usePathname();

  useEffect(() => {
    let stale = false;
    const load = () => {
      void leftCopies(userId).then((left) => {
        if (!stale) setCopies(left);
      });
    };
    load();
    const unsubscribe = onCopiesChange(load);
    return () => {
      stale = true;
      unsubscribe();
    };
  }, [userId]);

  // The page of a text opens it by itself.
  const shown = copies.filter(
    ({ place }) => place.projectId === projectId && place.href !== pathname,
  );
  if (shown.length === 0) return null;
  return (
    <section
      aria-label="Unsaved texts"
      className="max-h-[40svh] shrink-0 space-y-3 overflow-y-auto border-b px-4 py-2 text-sm"
    >
      {shown.map((copy) => (
        <KeptText key={copy.editor} copy={copy} />
      ))}
    </section>
  );
}

function KeptText({ copy }: { copy: KeptCopy }) {
  const [words, setWords] = useState<string | null>(null);
  const { label, href } = copy.place;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p>
          Your last changes to {label} are not saved yet. Open the text to save
          them.
        </p>
        <span className="flex gap-2">
          {words === null && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void wordsOfCopy(copy).then(setWords)}
            >
              Show the words
            </Button>
          )}
          <Link
            href={href}
            className={buttonVariants({ size: "sm", variant: "outline" })}
          >
            Open
          </Link>
        </span>
      </div>
      {words !== null && (
        <WordsPanel
          message="This is the text as you had it. This browser keeps it until it is saved, you dismiss it, or you sign out."
          words={words}
          onDismiss={() => void dropCopy(copy.editor)}
        />
      )}
    </div>
  );
}

/** Whether the API says that this account can't open the world. */
async function isRefused(projectSlug: string): Promise<boolean> {
  try {
    await api(`/projects/${encodeURIComponent(projectSlug)}`);
    return false;
  } catch (error) {
    return (
      error instanceof ApiError &&
      (error.status === 403 || error.status === 404)
    );
  }
}

interface LostText {
  id: string;
  label: string;
  words: string;
}

/**
 * On the list of worlds: unsaved words from worlds that this account can't
 * open any more, to be copied. They are deleted from the browser as soon as
 * they are shown, since the person may no longer read that world.
 */
export function LostTexts({ userId }: { userId: string }) {
  const [texts, setTexts] = useState<LostText[]>([]);

  useEffect(() => {
    let stale = false;
    const load = async () => {
      for (const copy of await leftCopies(userId)) {
        if (!(await isRefused(copy.place.projectSlug))) continue;
        const words = await wordsOfCopy(copy);
        if (stale) return;
        setTexts((shown) => [
          ...shown.filter(({ id }) => id !== copy.editor),
          { id: copy.editor, label: copy.place.label, words },
        ]);
        await dropCopy(copy.editor);
      }
    };
    void load();
    return () => {
      stale = true;
    };
  }, [userId]);

  useUnsavedChangesGuard(texts.length > 0);

  if (texts.length === 0) return null;
  return (
    <section aria-label="Unsaved texts" className="mb-6 space-y-3">
      {texts.map(({ id, label, words }) => (
        <WordsPanel
          key={id}
          message={`Your last changes to ${label} were not saved, and you can't open its world any more. This is the text as you had it. Nothing else keeps it, so copy what you need before you leave this page.`}
          words={words}
          onDismiss={() =>
            setTexts((shown) => shown.filter((text) => text.id !== id))
          }
        />
      ))}
    </section>
  );
}
