"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowUpRight, Globe, Search } from "lucide-react";
import type { PublicWorldPage, PublicWorldSort } from "@loreum/types";
import { Input } from "@loreum/ui/input";
import { Button } from "@loreum/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { tileGridClass } from "@/lib/tile-grid";
import { markdownPlainText } from "@/lib/article-outline";
import { timeAgo } from "@/lib/relative-time";
import { TileGridFillers } from "@/components/tile-grid-fillers";
import { WorldByline } from "@/components/world-byline";
import { primaryCta } from "@/components/landing/cta-styles";

const SORTS: { value: PublicWorldSort; label: string }[] = [
  { value: "updated", label: "Recently updated" },
  { value: "active", label: "Most active this week" },
  { value: "newest", label: "Newest" },
  { value: "records", label: "Most records" },
  { value: "name", label: "A to Z" },
];

const DEFAULT_SORT: PublicWorldSort = "updated";
const SEARCH_DELAY_MS = 300;

function sortFrom(value: string | null): PublicWorldSort {
  return SORTS.find((sort) => sort.value === value)?.value ?? DEFAULT_SORT;
}

/** What the last finished request returned, tagged with the request's path. */
type Loaded =
  | { path: string; status: "error" }
  | {
      path: string;
      status: "ready";
      page: PublicWorldPage;
      more: "idle" | "loading" | "error";
    };

function worldsPath(q: string, sort: PublicWorldSort, offset: number) {
  const params = new URLSearchParams({ sort, offset: String(offset) });
  if (q) params.set("q", q);
  return `/worlds?${params}`;
}

/**
 * The public worlds directory: search and sort, saved in the page URL so a
 * view can be linked and the back button restores it, and a page of worlds at
 * a time from the API.
 */
export function WorldDirectory() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const query = searchParams.get("q")?.trim() ?? "";
  const sort = sortFrom(searchParams.get("sort"));

  const [search, setSearch] = useState(query);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const firstPagePath = worldsPath(query, sort, 0);
  // A result for an earlier search or sort counts as still loading.
  const state =
    loaded?.path === firstPagePath ? loaded : ({ status: "loading" } as const);

  // The box follows the URL when it changes from outside, such as the back
  // button, without overwriting what the user is typing.
  const [shownQuery, setShownQuery] = useState(query);
  if (query !== shownQuery) {
    setShownQuery(query);
    if (search.trim() !== query) setSearch(query);
  }

  /**
   * Replaces one parameter in the page URL. Reads the URL at the time of the
   * call, since a delayed search must keep a sort chosen while it waited.
   */
  function navigate(change: { q: string } | { sort: PublicWorldSort }) {
    const params = new URLSearchParams(window.location.search);
    if ("q" in change) {
      if (change.q) params.set("q", change.q);
      else params.delete("q");
    } else if (change.sort === DEFAULT_SORT) {
      params.delete("sort");
    } else {
      params.set("sort", change.sort);
    }
    const suffix = params.toString();
    router.replace(suffix ? `${pathname}?${suffix}` : pathname, {
      scroll: false,
    });
  }

  const searchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  useEffect(() => () => clearTimeout(searchTimer.current), []);

  function changeSearch(value: string) {
    setSearch(value);
    clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(
      () => navigate({ q: value.trim() }),
      SEARCH_DELAY_MS,
    );
  }

  useEffect(() => {
    let stale = false;
    api<PublicWorldPage>(firstPagePath)
      .then((page) => {
        if (!stale) {
          setLoaded({
            path: firstPagePath,
            status: "ready",
            page,
            more: "idle",
          });
        }
      })
      .catch(() => {
        if (!stale) setLoaded({ path: firstPagePath, status: "error" });
      });
    return () => {
      stale = true;
    };
  }, [firstPagePath]);

  function loadMore() {
    if (state.status !== "ready") return;
    const { path, page } = state;
    const offset = page.nextOffset;
    if (offset === null) return;
    setLoaded({ path, status: "ready", page, more: "loading" });
    api<PublicWorldPage>(worldsPath(query, sort, offset))
      .then((next) =>
        // A later page for a search or sort the user has since left is dropped.
        setLoaded((current) =>
          current?.path === path
            ? {
                path,
                status: "ready",
                page: {
                  worlds: [...page.worlds, ...next.worlds],
                  nextOffset: next.nextOffset,
                },
                more: "idle",
              }
            : current,
        ),
      )
      .catch(() =>
        setLoaded((current) =>
          current?.path === path
            ? { path, status: "ready", page, more: "error" }
            : current,
        ),
      );
  }

  const worlds = state.status === "ready" ? state.page.worlds : [];

  return (
    <>
      <p className="eyebrow text-muted-foreground">
        <span className="mr-3 text-signal-text">02</span>
        {query ? `Results for "${query}"` : "All worlds"}
      </p>
      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative sm:max-w-md sm:flex-1">
          <Search
            aria-hidden
            className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            aria-label="Search worlds"
            placeholder="Search worlds"
            value={search}
            onChange={(e) => changeSearch(e.target.value)}
            className="h-10 pl-9"
          />
        </div>
        <Select
          items={SORTS}
          value={sort}
          onValueChange={(value) => navigate({ sort: sortFrom(value) })}
        >
          <SelectTrigger
            aria-label="Sort worlds"
            className="w-full data-[size=default]:h-10 sm:w-56"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SORTS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {state.status === "loading" ? (
        <p className="mt-6 text-muted-foreground">Loading worlds…</p>
      ) : state.status === "error" ? (
        <div className="mt-6 rounded-xl border bg-card p-10 text-center">
          <p className="text-lg font-medium">Worlds couldn&apos;t be loaded</p>
          <p className="mt-2 text-sm text-muted-foreground">
            Check your connection and refresh the page.
          </p>
        </div>
      ) : worlds.length === 0 ? (
        <div className="mt-6 flex flex-col items-center justify-center rounded-xl border border-dashed py-16 text-center">
          <Globe aria-hidden className="mb-4 size-10 text-muted-foreground" />
          <p className="mb-2 text-lg font-medium">
            {query ? "No worlds found" : "No public worlds yet"}
          </p>
          <p className="mb-6 text-sm text-muted-foreground">
            {query
              ? "Try a different search term."
              : "Be the first to share your world with the community."}
          </p>
          {!query && (
            <Link href="/auth/signup" className={primaryCta}>
              Create a world
            </Link>
          )}
        </div>
      ) : (
        <>
          <ul
            className={cn(
              "mt-6 grid gap-px overflow-hidden rounded-xl border bg-border",
              tileGridClass(worlds.length),
            )}
          >
            {worlds.map((world) => (
              <li
                key={world.id}
                className="group relative flex flex-col bg-card p-6 transition-colors hover:bg-muted/50"
              >
                <span className="flex items-start justify-between gap-4">
                  {/* The title link covers the whole tile; the byline sits above it so its own link stays clickable. */}
                  <Link
                    href={`/worlds/${world.slug}`}
                    className="font-display text-lg font-semibold tracking-[-0.02em] after:absolute after:inset-0"
                  >
                    {world.name}
                  </Link>
                  <ArrowUpRight
                    aria-hidden
                    className="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-signal"
                  />
                </span>
                {world.description && (
                  <span className="mt-2 line-clamp-2 text-sm leading-relaxed text-muted-foreground">
                    {markdownPlainText(world.description)}
                  </span>
                )}
                <div className="mt-auto flex flex-col gap-2 pt-4">
                  <WorldByline credit={world.credit} />
                  <p className="text-xs text-muted-foreground">
                    {world.recordCount === 1
                      ? "1 record"
                      : `${world.recordCount} records`}
                    {" · updated "}
                    {timeAgo(world.updatedAt)}
                  </p>
                </div>
              </li>
            ))}
            <TileGridFillers count={worlds.length} />
          </ul>
          {state.page.nextOffset !== null && (
            <div className="mt-8 flex flex-col items-center gap-2">
              <Button
                variant="outline"
                onClick={loadMore}
                disabled={state.more === "loading"}
              >
                {state.more === "loading" ? "Loading…" : "Load more worlds"}
              </Button>
              {state.more === "error" && (
                <p role="alert" className="text-sm text-destructive">
                  More worlds couldn&apos;t be loaded. Try again.
                </p>
              )}
            </div>
          )}
        </>
      )}
    </>
  );
}
