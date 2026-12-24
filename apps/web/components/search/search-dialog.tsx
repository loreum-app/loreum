"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Search } from "lucide-react";
import type { SearchResult } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@loreum/ui/dialog";
import type { RecentPlace } from "@/lib/search/recent-places";
import {
  resultHref,
  resultKindName,
  searchPageHref,
} from "@/lib/search/result-links";
import {
  MAX_QUERY_LENGTH,
  useWorldSearch,
} from "@/lib/search/use-world-search";
import { confirmNavigation } from "@/lib/unsaved-changes";
import { cn } from "@/lib/utils";
import { ResultBody } from "./result-body";

const SHOWN_RESULTS = 12;

interface SearchDialogProps {
  projectSlug: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Pages to offer before anything is typed, last opened first. */
  recentPlaces: RecentPlace[];
  /** Called with the page of a result the user opens. */
  onVisit: (place: RecentPlace) => void;
}

/**
 * Search over one world: type a few words, choose with the arrow keys, and
 * open with Enter. The last choice opens the search page, which has filters.
 */
export function SearchDialog({
  open,
  onOpenChange,
  ...props
}: SearchDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="top-2 translate-y-0 gap-0 overflow-hidden p-0 sm:top-[12vh] sm:max-w-xl"
      >
        <DialogTitle className="sr-only">Search this world</DialogTitle>
        {/* Mounted with the dialog, so each opening starts empty. */}
        <SearchForm {...props} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function SearchForm({
  projectSlug,
  recentPlaces,
  onVisit,
  onClose,
}: Omit<SearchDialogProps, "open" | "onOpenChange"> & {
  onClose: () => void;
}) {
  const router = useRouter();
  const [typed, setTyped] = useState("");
  const [cursor, setCursor] = useState(0);
  // Set when Enter is pressed before the answer to what was typed arrives:
  // the first result then opens as soon as it does.
  const [opensFirst, setOpensFirst] = useState(false);
  const listId = useId();
  const listRef = useRef<HTMLUListElement>(null);
  const { found, status, error, retry } = useWorldSearch(projectSlug, typed, {
    limit: SHOWN_RESULTS,
  });

  // The highlighted row belongs to the list it was chosen in.
  const [shownAnswer, setShownAnswer] = useState(found);
  if (found !== shownAnswer) {
    setShownAnswer(found);
    setCursor(0);
  }

  const query = typed.trim();
  const results = found?.results ?? [];
  const choices = query
    ? [
        ...results.map((result) => ({
          key: `${result.kind}-${result.id}`,
          href: resultHref(projectSlug, result),
          result,
          place: null,
        })),
        ...(results.length
          ? [
              {
                key: "all",
                href: searchPageHref(projectSlug, query),
                result: null,
                place: null,
              },
            ]
          : []),
      ]
    : recentPlaces.map((place) => ({
        key: place.href,
        href: place.href,
        result: null,
        place,
      }));

  const go = (href: string, result: SearchResult | null) => {
    if (result) {
      onVisit({ href, name: result.name, kind: resultKindName(result) });
    }
    onClose();
    confirmNavigation(() => router.push(href));
  };

  const goRef = useRef(go);
  useEffect(() => {
    goRef.current = go;
  });
  useEffect(() => {
    if (!opensFirst || status !== "ready") return;
    const first = found?.results[0];
    if (first) goRef.current(resultHref(projectSlug, first), first);
  }, [opensFirst, status, found, projectSlug]);

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${cursor}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [cursor]);

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    // Enter and the arrow keys choose among an input method's suggestions.
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setCursor((at) =>
        choices.length ? (at + step + choices.length) % choices.length : 0,
      );
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (status === "failed") {
        retry();
        return;
      }
      const choice = choices[cursor];
      // Results for what was typed before must not open for what is typed now.
      if (query && status !== "ready") setOpensFirst(true);
      else if (choice) go(choice.href, choice.result);
    }
  };

  const waiting = status === "loading" || status === "slow";

  return (
    <>
      <div className="flex items-center gap-2 border-b px-4">
        <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <input
          autoFocus
          type="text"
          role="combobox"
          value={typed}
          maxLength={MAX_QUERY_LENGTH}
          onChange={(event) => {
            setTyped(event.target.value);
            setCursor(0);
            setOpensFirst(false);
          }}
          onKeyDown={onKeyDown}
          placeholder="Search names and text"
          aria-label="Search this world"
          aria-autocomplete="list"
          aria-expanded={choices.length > 0}
          aria-controls={listId}
          aria-activedescendant={
            choices[cursor] ? `${listId}-${cursor}` : undefined
          }
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          // Phones zoom into a field with text smaller than 16 pixels.
          className="h-12 w-full min-w-0 bg-transparent text-base outline-none placeholder:text-muted-foreground sm:text-sm"
        />
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={onClose}
          className="shrink-0 text-muted-foreground"
        >
          Close
        </Button>
      </div>

      <div className="max-h-[calc(100svh-6rem)] overflow-y-auto overscroll-contain sm:max-h-[60vh]">
        <div role="status" className="empty:hidden">
          {status === "slow" && (
            <Hint>This search is taking longer than usual...</Hint>
          )}
          {status === "loading" && !results.length && <Hint>Searching...</Hint>}
          {status === "ready" && !results.length && (
            <Hint>Nothing matches &ldquo;{query}&rdquo;.</Hint>
          )}
          {status === "ready" && found?.preparing && (
            <Hint>
              Older records are still being added to search, so some may be
              missing.
            </Hint>
          )}
        </div>
        {status === "failed" && (
          <div
            role="alert"
            className="flex flex-col items-start gap-3 px-4 py-5 text-sm"
          >
            <p>{error}</p>
            <Button variant="outline" size="sm" onClick={retry}>
              Try again
            </Button>
          </div>
        )}
        {status === "idle" && (
          <Hint>
            {recentPlaces.length
              ? "Recent places"
              : "Type a name, or any words from your texts."}
          </Hint>
        )}
        {status !== "failed" && choices.length > 0 && (
          <ul
            id={listId}
            ref={listRef}
            role="listbox"
            aria-label={query ? "Results" : "Recent places"}
            aria-busy={waiting}
            className={cn("p-2", status === "idle" && "pt-0")}
          >
            {choices.map((choice, index) => (
              <li
                key={choice.key}
                id={`${listId}-${index}`}
                data-index={index}
                role="option"
                aria-selected={index === cursor}
                onMouseMove={() => setCursor(index)}
                onClick={() => go(choice.href, choice.result)}
                className={cn(
                  "flex cursor-pointer items-start gap-3 rounded-lg px-3 py-2",
                  index === cursor && "bg-muted",
                  // Results for earlier text, until the new ones arrive.
                  query && waiting && "opacity-60",
                )}
              >
                {choice.result ? (
                  <ResultBody
                    result={choice.result}
                    excerptClassName="line-clamp-2"
                  />
                ) : choice.place ? (
                  <>
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">
                      {choice.place.name}
                    </span>
                    <span className="text-xs leading-5 text-muted-foreground">
                      {choice.place.kind}
                    </span>
                  </>
                ) : (
                  <span className="flex min-w-0 flex-1 items-center gap-2 text-sm">
                    <ArrowRight
                      aria-hidden
                      className="size-4 shrink-0 text-muted-foreground"
                    />
                    <span className="truncate">
                      Open all results with filters
                    </span>
                    {found && (
                      <span className="text-muted-foreground">
                        {found.total}
                      </span>
                    )}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

function Hint({ children }: { children: React.ReactNode }) {
  return (
    <p className="px-5 pt-4 pb-3 text-xs text-muted-foreground">{children}</p>
  );
}
