import { useEffect, useRef, useState } from "react";
import type { UnlinkedNamesSummary } from "@loreum/types";
import { api } from "@/lib/api";
import { inTurn } from "./in-turn";
import { errorMessage } from "./place-list";
import { refusedAfter, type RefusalChange } from "./places";

export const namedKey = ({ model, id }: { model: string; id: string }) =>
  `${model}:${id}`;
export const sharedKey = (name: string) => `shared ${name}`;

/** What the list of each name depends on, by the name's key. */
function rowsOf({ named, shared }: UnlinkedNamesSummary) {
  const rows = new Map<string, { records: string[]; content: string }>();
  for (const { target, ...counts } of named) {
    const records = [namedKey(target)];
    rows.set(records[0]!, { records, content: JSON.stringify(counts) });
  }
  for (const { name, candidates, ...counts } of shared) {
    const records = candidates.map(namedKey);
    rows.set(sharedKey(name), {
      records,
      content: JSON.stringify([counts, records]),
    });
  }
  return rows;
}

/**
 * The unlinked names of a whole world, kept up to date with what an author
 * says no to or takes back. Saying no needs no search: the change is made
 * here. What is taken back belongs among the open names, which only another
 * search can count.
 */
export function useUnlinkedSummary(slug: string) {
  const [summary, setSummary] = useState<UnlinkedNamesSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [searching, setSearching] = useState(true);
  /** Goes up for each name whose places may have changed with a search. */
  const [revisions, setRevisions] = useState<Record<string, number>>({});
  const searcher = useRef<{
    search: () => void;
    /** After a change, whose effect an answer on its way may not have. */
    changed: (change: RefusalChange) => void;
  } | null>(null);

  useEffect(() => {
    const request = new AbortController();
    const { signal } = request;
    let running = false;
    let outdated = false;
    let rows: ReturnType<typeof rowsOf> | null = null;
    const offeredAgain = new Set<string>();

    const show = (loaded: UnlinkedNamesSummary) => {
      const before = rows;
      rows = rowsOf(loaded);
      const affected = [...rows].filter(
        ([key, { records, content }]) =>
          before?.get(key)?.content !== content ||
          records.some((record) => offeredAgain.has(record)),
      );
      offeredAgain.clear();
      setSummary(loaded);
      setRevisions((all) => ({
        ...all,
        ...Object.fromEntries(
          affected.map(([key]) => [key, (all[key] ?? 0) + 1]),
        ),
      }));
    };
    const search = async () => {
      if (running) {
        outdated = true;
        return;
      }
      running = true;
      setSearching(true);
      setError(null);
      try {
        let loaded: UnlinkedNamesSummary;
        do {
          loaded = await inTurn(signal, () => {
            outdated = false;
            return api<UnlinkedNamesSummary>(
              `/projects/${slug}/references/unlinked`,
              { signal },
            );
          });
          if (signal.aborted) return;
        } while (outdated);
        show(loaded);
      } catch (err) {
        if (signal.aborted) return;
        setError(errorMessage(err, "Couldn't search the texts."));
      }
      running = false;
      setSearching(false);
    };
    searcher.current = {
      search: () => void search(),
      changed: ({ dismissed, names }) => {
        if (!dismissed) {
          for (const { target } of names) offeredAgain.add(namedKey(target));
        }
        if (!dismissed || running) void search();
      },
    };
    void search();
    return () => request.abort();
  }, [slug]);

  return {
    summary,
    error,
    searching,
    revisions,
    retry: () => searcher.current?.search(),
    applyRefusal: (change: RefusalChange) => {
      setSummary(
        (before) =>
          before && {
            ...before,
            refused: refusedAfter(before.refused, change),
          },
      );
      searcher.current?.changed(change);
    },
  };
}
