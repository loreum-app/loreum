"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Search } from "lucide-react";
import type { SearchCountKey, SearchResponse } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { useProject } from "@/lib/project-context";
import {
  COUNT_KEYS,
  KIND_NAMES,
  resultHref,
  searchPageHref,
} from "@/lib/search/result-links";
import {
  MAX_QUERY_LENGTH,
  useWorldSearch,
} from "@/lib/search/use-world-search";
import { cn } from "@/lib/utils";
import { ResultBody } from "./result-body";

const PAGE_SIZE = 30;
/** How long typing must pause before the address takes the new query. */
const ADDRESS_DELAY_MS = 400;

function kindFrom(value: string | null): SearchCountKey | null {
  return COUNT_KEYS.find((key) => key === value) ?? null;
}

/**
 * Every result of a search, with a filter for each kind of record found. The
 * query and the filter are kept in the address, so the Back button returns
 * to them and the search can be linked.
 */
export function SearchPage() {
  const router = useRouter();
  const { project } = useProject();
  const params = useSearchParams();
  const query = params.get("q") ?? "";
  const kind = kindFrom(params.get("kind"));

  const [typed, setTyped] = useState(query);
  // Queries this page sent to the address that haven't arrived there. When
  // one does, the user may have typed on, so the box keeps its text. Any
  // other change, such as by the Back button, replaces the text.
  const [sentQueries, setSentQueries] = useState<string[]>([]);
  const [shownQuery, setShownQuery] = useState(query);
  if (query !== shownQuery) {
    setShownQuery(query);
    const arrived = sentQueries.indexOf(query);
    setSentQueries(arrived < 0 ? [] : sentQueries.slice(arrived + 1));
    if (arrived < 0 && typed.trim() !== query) setTyped(query);
  }

  // The address takes the typed words after a pause in typing.
  const typedQuery = typed.trim();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    if (typedQuery === query) return;
    timer.current = setTimeout(() => {
      setSentQueries((sent) => [...sent, typedQuery]);
      router.replace(searchPageHref(project.slug, typedQuery, kind), {
        scroll: false,
      });
    }, ADDRESS_DELAY_MS);
    return () => clearTimeout(timer.current);
  }, [typedQuery, query, kind, project.slug, router]);

  // A filter is a step of its own for the Back button; typing is not.
  const changeKind = (next: SearchCountKey | null) => {
    clearTimeout(timer.current);
    if (typedQuery !== query) {
      setSentQueries((sent) => [...sent, typedQuery]);
    }
    router.push(searchPageHref(project.slug, typedQuery, next), {
      scroll: false,
    });
  };

  const search = useWorldSearch(project.slug, typed, {
    kind,
    limit: PAGE_SIZE,
  });

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-10">
      <h1>Search</h1>
      <div className="relative mt-5">
        <Search
          aria-hidden
          className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          autoFocus
          type="search"
          aria-label="Search this world"
          placeholder="Search names and text"
          value={typed}
          maxLength={MAX_QUERY_LENGTH}
          onChange={(event) => setTyped(event.target.value)}
          className="h-11 pl-9"
        />
      </div>
      {search.found && (
        <KindFilters
          counts={search.found.counts}
          kind={kind}
          onChange={changeKind}
        />
      )}
      <Results
        projectSlug={project.slug}
        query={typedQuery}
        kind={kind}
        search={search}
        onShowEverything={() => changeKind(null)}
      />
    </div>
  );
}

function KindFilters({
  counts,
  kind,
  onChange,
}: {
  counts: SearchResponse["counts"];
  kind: SearchCountKey | null;
  onChange: (kind: SearchCountKey | null) => void;
}) {
  const shown = COUNT_KEYS.filter((key) => counts[key] || key === kind);
  if (!shown.length) return null;
  const all = Object.values(counts).reduce((sum, count) => sum + count, 0);
  const filters = [
    { key: null, label: "Everything", count: all },
    ...shown.map((key) => ({
      key,
      label: KIND_NAMES[key].many,
      count: counts[key] ?? 0,
    })),
  ];
  return (
    <div
      role="group"
      aria-label="Show only"
      className="mt-4 flex flex-wrap gap-1.5"
    >
      {filters.map(({ key, label, count }) => (
        <Button
          key={label}
          size="sm"
          variant={key === kind ? "secondary" : "outline"}
          aria-pressed={key === kind}
          onClick={() => onChange(key)}
        >
          {label}
          <span className="font-mono text-xs text-muted-foreground">
            {count}
          </span>
        </Button>
      ))}
    </div>
  );
}

function Results({
  projectSlug,
  query,
  kind,
  search,
  onShowEverything,
}: {
  projectSlug: string;
  query: string;
  kind: SearchCountKey | null;
  search: ReturnType<typeof useWorldSearch>;
  onShowEverything: () => void;
}) {
  const { found, status } = search;
  if (status === "idle") {
    return (
      <p className="mt-8 text-sm text-muted-foreground">
        Type a name, or any words from your texts. The beginning of a word is
        enough.
      </p>
    );
  }
  if (status === "failed") {
    return (
      <div role="alert" className="mt-8 flex flex-col items-start gap-3">
        <p className="text-sm">{search.error}</p>
        <Button variant="outline" onClick={search.retry}>
          Try again
        </Button>
      </div>
    );
  }
  const waiting = status !== "ready";
  const results = found?.results ?? [];
  return (
    <>
      <p role="status" className="mt-6 text-sm text-muted-foreground">
        {status === "slow"
          ? "This search is taking longer than usual..."
          : waiting
            ? "Searching..."
            : found!.total === 0
              ? kind
                ? `Nothing under ${KIND_NAMES[kind].many} matches “${query}”.`
                : `Nothing matches “${query}”.`
              : found!.total === 1
                ? "1 result"
                : `${found!.total} results`}
      </p>
      {found?.preparing && (
        <p className="mt-1 text-sm text-muted-foreground">
          Older records are still being added to search, so some may be missing.
        </p>
      )}
      {!waiting && results.length === 0 && kind && (
        <Button variant="outline" className="mt-4" onClick={onShowEverything}>
          Search everything
        </Button>
      )}
      {results.length > 0 && (
        <ul
          aria-label="Results"
          aria-busy={waiting}
          className={cn(
            "mt-3 divide-y rounded-xl border",
            waiting && "opacity-60",
          )}
        >
          {results.map((result) => (
            <li key={`${result.kind}-${result.id}`}>
              <Link
                href={resultHref(projectSlug, result)}
                className="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-muted/50"
              >
                <ResultBody result={result} excerptClassName="mt-1 block" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {search.hasMore && (
        <div className="mt-6 flex flex-col items-center gap-2">
          <Button
            variant="outline"
            onClick={search.loadMore}
            disabled={search.more === "loading"}
          >
            {search.more === "loading" ? "Loading..." : "Show more results"}
          </Button>
          {search.more === "failed" && (
            <p role="alert" className="text-sm text-destructive">
              More results couldn&apos;t be loaded. Try again.
            </p>
          )}
        </div>
      )}
    </>
  );
}
