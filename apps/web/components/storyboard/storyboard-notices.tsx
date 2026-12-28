"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { Button } from "@loreum/ui/button";
import { undoHistoryEntry } from "@/lib/history";
import { undoFailureText } from "@/lib/undo-failure";
import { confirmNavigation } from "@/lib/unsaved-changes";

/** A change that was made, and how to take it back. */
export interface UndoOffer {
  message: string;
  historyEntryId: string;
  /**
   * Where to go after the undo, when it removes the record whose page is
   * open. Unsaved edits there are asked about first.
   */
  leaveTo?: string;
}

interface StoryboardNotices {
  offerUndo: (offer: UndoOffer) => void;
  /** Goes up after each undo, so lists that loaded before it load again. */
  undone: number;
}

const NoticesContext = createContext<StoryboardNotices>({
  offerUndo: () => {
    throw new Error("StoryboardNoticesProvider must be mounted to offer Undo.");
  },
  undone: 0,
});

export const useStoryboardNotices = () => useContext(NoticesContext);

/** Long enough to look over a new page before deciding. */
const NOTICE_MS = 10_000;

type Notice = { id: number } & (
  | { tone: "info"; message: string; offer?: UndoOffer }
  | { tone: "error"; message: string }
);

/**
 * Shows what just happened, with Undo, over every storyboard page. The notice
 * stays while the writer moves between them, such as from New plotline to the
 * plotline it created.
 */
export function StoryboardNoticesProvider({
  projectSlug,
  children,
}: {
  projectSlug: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [notice, setNotice] = useState<Notice | null>(null);
  const [undone, setUndone] = useState(0);

  const show = useCallback(
    (next: { tone: "info" | "error"; message: string; offer?: UndoOffer }) =>
      setNotice((current) => ({ ...next, id: (current?.id ?? 0) + 1 })),
    [],
  );
  const offerUndo = useCallback(
    (offer: UndoOffer) => show({ tone: "info", message: offer.message, offer }),
    [show],
  );

  useEffect(() => {
    if (notice?.tone !== "info") return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  const undo = async ({ historyEntryId, leaveTo }: UndoOffer) => {
    setNotice(null);
    try {
      await undoHistoryEntry(projectSlug, historyEntryId);
      setUndone((count) => count + 1);
      show({ tone: "info", message: "Undone." });
      if (leaveTo) router.push(leaveTo);
    } catch (error) {
      show({
        tone: "error",
        message: undoFailureText(error, "Couldn't undo that change. "),
      });
    }
  };
  const startUndo = (offer: UndoOffer) =>
    offer.leaveTo
      ? confirmNavigation(() => void undo(offer))
      : void undo(offer);

  const value = useMemo(() => ({ offerUndo, undone }), [offerUndo, undone]);
  return (
    <NoticesContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed inset-x-4 bottom-20 z-40 flex justify-center md:bottom-6">
        {notice && (
          <div
            key={notice.id}
            role={notice.tone === "error" ? "alert" : "status"}
            className="pointer-events-auto flex max-w-lg items-center gap-2 rounded-xl border bg-popover py-1.5 pr-1.5 pl-3.5 text-sm text-popover-foreground shadow-lg"
          >
            <span className={notice.tone === "error" ? "text-destructive" : ""}>
              {notice.message}
            </span>
            {notice.tone === "info" && notice.offer && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => startUndo(notice.offer!)}
              >
                Undo
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Dismiss"
              onClick={() => setNotice(null)}
            >
              <X />
            </Button>
          </div>
        )}
      </div>
    </NoticesContext.Provider>
  );
}
