"use client";

import { cn } from "@/lib/utils";
import { tileClass, tileGridClass } from "@/lib/tile-grid";
import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { Input } from "@loreum/ui/input";
import { Search, Globe, ArrowUpRight } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { SignalPanel } from "@/components/signal-panel";
import { primaryCta } from "@/components/landing/cta-styles";
import { WorldByline } from "@/components/world-byline";
import type { PublicWorldListItem } from "@loreum/types";

type LoadState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; worlds: PublicWorldListItem[] };

export default function WorldsPage() {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [search, setSearch] = useState("");

  useEffect(() => {
    api<PublicWorldListItem[]>("/worlds")
      .then((worlds) => setState({ status: "ready", worlds }))
      .catch(() => setState({ status: "error" }));
  }, []);

  const query = search.trim().toLowerCase();
  const worlds = state.status === "ready" ? state.worlds : [];
  const filtered = query
    ? worlds.filter(
        (w) =>
          w.name.toLowerCase().includes(query) ||
          w.description?.toLowerCase().includes(query) ||
          w.credit?.name.toLowerCase().includes(query),
      )
    : worlds;

  return (
    <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24">
      <PageHeader
        eyebrow="Explore"
        title="Worlds built in Loreum."
        lede="Browse public worlds from the community. Get inspired, or dive into the lore."
      />

      <div className="relative mt-10 max-w-md">
        <Search
          aria-hidden
          className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          aria-label="Search worlds"
          placeholder="Search worlds"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-10 pl-9"
        />
      </div>

      <section className="mt-14">
        <p className="eyebrow text-muted-foreground">
          <span className="mr-3 text-signal">01</span>Featured
        </p>
        <Link href="/worlds/star-wars" className="group mt-5 block">
          <SignalPanel label="Demo world" meta="loreum.app/worlds/star-wars">
            <div className="flex items-start justify-between gap-6 p-6 sm:p-8">
              <div>
                <h2 className="text-2xl tracking-[-0.03em]">Star Wars</h2>
                <p className="mt-2 max-w-[60ch] leading-relaxed text-muted-foreground">
                  The original trilogy as a Loreum world: characters, factions,
                  timeline, relationships, and storyboard.
                </p>
              </div>
              <ArrowUpRight
                aria-hidden
                className="size-5 shrink-0 text-muted-foreground transition-colors group-hover:text-signal"
              />
            </div>
          </SignalPanel>
        </Link>
      </section>

      <section className="mt-16">
        <p className="eyebrow text-muted-foreground">
          <span className="mr-3 text-signal">02</span>
          {query ? `Results for "${search.trim()}"` : "All worlds"}
        </p>

        {state.status === "loading" ? (
          <p className="mt-6 text-muted-foreground">Loading worlds…</p>
        ) : state.status === "error" ? (
          <div className="mt-6 rounded-xl border bg-card p-10 text-center">
            <p className="text-lg font-medium">
              Worlds couldn&apos;t be loaded
            </p>
            <p className="mt-2 text-sm text-muted-foreground">
              Check your connection and refresh the page.
            </p>
          </div>
        ) : filtered.length === 0 ? (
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
          <ul
            className={cn(
              "mt-6 grid gap-px overflow-hidden rounded-xl border bg-border",
              tileGridClass(filtered.length),
            )}
          >
            {filtered.map((world, tileIndex) => (
              <li
                key={world.id}
                className={cn(
                  "group relative flex flex-col bg-card p-6 transition-colors hover:bg-muted/50",
                  tileClass(tileIndex, filtered.length),
                )}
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
                    {world.description}
                  </span>
                )}
                <WorldByline credit={world.credit} className="mt-auto pt-4" />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
