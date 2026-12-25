"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Button, buttonVariants } from "@loreum/ui/button";
import { api, ApiError } from "@/lib/api";
import {
  dropCopy,
  hasEditorFor,
  leftCopies,
  onCopiesChange,
  type KeptCopy,
  type TextPlace,
} from "@/lib/co-editing/kept-copies";
import { useMembership } from "@/lib/membership-context";
import {
  useCanAuthor,
  useProject,
  useWritesTogether,
} from "@/lib/project-context";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes";
import { WordsPanel } from "./words-panel";

/** Loaded only when there are words to show, because it brings Yjs. */
async function wordsOf(copy: KeptCopy): Promise<string> {
  const { wordsOfCopy } = await import("@/lib/co-editing/document-text");
  return wordsOfCopy(copy);
}

/** The page of a kept text, under the world's address as it is now. */
function hrefIn(slug: string, { projectSlug, href }: TextPlace): string {
  const then = `/projects/${projectSlug}`;
  return href.startsWith(`${then}/`)
    ? `/projects/${slug}${href.slice(then.length)}`
    : href;
}

/**
 * How long a text's own page has to open it before the page offers its words.
 * It opens a text with unsaved changes by itself, when it still can.
 */
export const NOTICE_TIMES = { ownPageMs: 5000 };

/** Whether the page has been open that long. */
function useSettled(pathname: string): boolean {
  const [settled, setSettled] = useState<string | null>(null);
  useEffect(() => {
    const timer = setTimeout(
      () => setSettled(pathname),
      NOTICE_TIMES.ownPageMs,
    );
    return () => clearTimeout(timer);
  }, [pathname]);
  return settled === pathname;
}

/**
 * The open world's texts with changes that this browser kept and no editor is
 * saving. Opening such a text saves them, where texts are written together.
 * Anywhere else, their words are offered to be copied. A player gets them only
 * once: they can hold secret sections that the player may no longer read.
 */
export function KeptTextsNotice({ userId }: { userId: string }) {
  const [copies, setCopies] = useState<KeptCopy[]>([]);
  const pathname = usePathname();
  const { project } = useProject();
  const canAuthor = useCanAuthor();
  const canSave = useWritesTogether();
  const settled = useSettled(pathname);
  const membership = useMembership();
  // An author who views the world as a player keeps them.
  const isPlayer =
    membership?.role === "PLAYER" && membership.viewingAs == null;
  const [shownOnce, setShownOnce] = useState<LostText[]>([]);
  useUnsavedChangesGuard(shownOnce.length > 0);

  const showOnce = async (copy: KeptCopy) => {
    const text = {
      id: copy.editor,
      label: copy.place.label,
      words: await wordsOf(copy),
    };
    setShownOnce((texts) => [...texts, text]);
    await dropCopy(copy.editor);
  };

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

  const shown = copies
    .filter(({ place }) => place.projectId === project.id)
    .map((copy) => ({ copy, href: hrefIn(project.slug, copy.place) }))
    .filter(
      ({ copy, href }) =>
        !canSave ||
        (!hasEditorFor(copy.place) && (href !== pathname || settled)),
    )
    .filter(({ copy }) => shownOnce.every(({ id }) => id !== copy.editor));
  if (shown.length === 0 && shownOnce.length === 0) return null;
  return (
    <section
      aria-label="Unsaved texts"
      className="max-h-[40svh] shrink-0 space-y-3 overflow-y-auto border-b px-4 py-2 text-sm"
    >
      {shown.map(({ copy, href }) => (
        <KeptText
          key={copy.editor}
          copy={copy}
          href={canAuthor && href !== pathname ? href : null}
          // Nothing can merge a copy without an epoch.
          canSave={canSave && href !== pathname && copy.epoch !== null}
          showOnce={isPlayer ? showOnce : undefined}
        />
      ))}
      {shownOnce.map(({ id, label, words }) => (
        <WordsPanel
          key={id}
          message={`Your last changes to ${label} were not saved. This is the text as you had it. Nothing else keeps it, so copy what you need before you leave this page.`}
          words={words}
          onDismiss={() =>
            setShownOnce((texts) => texts.filter((text) => text.id !== id))
          }
        />
      ))}
    </section>
  );
}

function KeptText({
  copy,
  href,
  canSave,
  showOnce,
}: {
  copy: KeptCopy;
  /** Left out for a page that is open, or that a player doesn't have. */
  href: string | null;
  /** Whether opening the text saves the changes. */
  canSave: boolean;
  /** Shows the words in another place, and deletes the copy. */
  showOnce?: (copy: KeptCopy) => Promise<void>;
}) {
  const [words, setWords] = useState<string | null>(null);
  const { label } = copy.place;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p>
          {canSave
            ? `Your last changes to ${label} are not saved yet. Open the text to save them.`
            : `Your last changes to ${label} were not saved, and this page can't save them. Copy the words you need.`}
        </p>
        <span className="flex gap-2">
          {words === null && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                void (showOnce ? showOnce(copy) : wordsOf(copy).then(setWords))
              }
            >
              Show the words
            </Button>
          )}
          {href !== null && (
            <Link
              href={href}
              className={buttonVariants({ size: "sm", variant: "outline" })}
            >
              Open
            </Link>
          )}
        </span>
      </div>
      {words !== null && (
        <WordsPanel
          message={
            canSave
              ? "This is the text as you had it. This browser keeps it until it is saved, you dismiss it, or you sign out."
              : "This is the text as you had it. This browser keeps it until you dismiss it or sign out."
          }
          words={words}
          onDismiss={() => void dropCopy(copy.editor)}
        />
      )}
    </div>
  );
}

/** Whether the API says that this account can't open the world's address. */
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
export function LostTexts({
  userId,
  openWorldIds,
}: {
  userId: string;
  /** The worlds this account can open; one of them may have a new address. */
  openWorldIds: readonly string[];
}) {
  const [texts, setTexts] = useState<LostText[]>([]);
  // One string, so that an equal list doesn't look again.
  const openWorlds = openWorldIds.join(" ");

  useEffect(() => {
    let stale = false;
    const load = async () => {
      for (const copy of await leftCopies(userId)) {
        if (openWorlds.split(" ").includes(copy.place.projectId)) continue;
        if (!(await isRefused(copy.place.projectSlug))) continue;
        const words = await wordsOf(copy);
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
  }, [userId, openWorlds]);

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
