"use client";

import { Suspense, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useDecodedPathname } from "@/lib/use-route-params";
import { Menu, Search } from "lucide-react";
import type { WikiOverview } from "@loreum/types";
import { cn } from "@/lib/utils";
import { SignalDot } from "@/components/signal-panel";
import {
  OnThisPage,
  SectionSwitcher,
  usePageSections,
} from "@/components/page-sections";
import { SearchIndexProvider } from "./search-index";
import { SearchTrigger } from "./search-trigger";
import { WorldByline } from "@/components/world-byline";

// The dialog and the mobile menu sheet are only needed once opened, so their
// code loads on first use instead of with every article.
const WikiSearch = dynamic(
  () => import("./wiki-search").then((m) => m.WikiSearch),
  {
    ssr: false,
  },
);
const WikiMenuSheet = dynamic(
  () => import("./wiki-menu-sheet").then((m) => m.WikiMenuSheet),
  {
    ssr: false,
  },
);

function isTypingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)
  );
}

export type WikiShellWorld = Pick<
  WikiOverview,
  "name" | "slug" | "types" | "counts" | "credit"
>;

interface NavLink {
  label: string;
  href: string;
  count?: number;
  /** Query parameters that must match for the link to be current. */
  match?: Record<string, string>;
}

function navGroups(
  world: WikiShellWorld,
): { title: string; links: NavLink[] }[] {
  const base = `/worlds/${world.slug}`;
  return [
    { title: "World", links: [{ label: "Overview", href: base }] },
    {
      title: "Entries",
      links: world.types
        .filter((type) => type.count > 0)
        .map((type) => {
          const query: Record<string, string> = { type: type.type };
          if (type.itemTypeSlug) query.itemType = type.itemTypeSlug;
          return {
            label: type.label,
            count: type.count,
            href: `${base}/entities?${new URLSearchParams(query)}`,
            match: query,
          };
        }),
    },
    {
      title: "Story",
      links: [
        {
          label: "Relationships",
          href: `${base}/relationships`,
          count: world.counts.relationships,
        },
        {
          label: "Timeline",
          href: `${base}/timeline`,
          count: world.counts.events,
        },
        { label: "Lore", href: `${base}/lore`, count: world.counts.lore },
        {
          label: "Storyboard",
          href: `${base}/storyboard`,
          count: world.counts.plotlines + world.counts.works,
        },
      ].filter((link) => link.count > 0),
    },
  ].filter((group) => group.links.length > 0);
}

function WikiNav({
  world,
  onNavigate,
  query,
}: {
  world: WikiShellWorld;
  onNavigate?: () => void;
  query: URLSearchParams | null;
}) {
  const pathname = useDecodedPathname();

  const isActive = (link: NavLink) => {
    const path = link.href.split("?")[0];
    if (pathname !== path) return false;
    if (!link.match) return true;
    if (!query) return false;
    return Object.entries(link.match).every(
      ([key, value]) => query.get(key) === value,
    );
  };

  return (
    <nav aria-label={`${world.name} wiki`} className="space-y-7">
      {navGroups(world).map((group) => (
        <div key={group.title}>
          <p className="eyebrow text-muted-foreground">{group.title}</p>
          <ul className="mt-2.5 space-y-0.5 border-l">
            {group.links.map((link) => {
              const active = isActive(link);
              return (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "-ml-px flex items-center gap-2 border-l py-1.5 pl-3.5 text-sm transition-colors",
                      active
                        ? "border-signal font-medium text-foreground"
                        : "border-transparent text-muted-foreground hover:border-foreground/30 hover:text-foreground",
                    )}
                  >
                    <span className="truncate">{link.label}</span>
                    {active && <SignalDot />}
                    {link.count !== undefined && (
                      <span className="ml-auto font-mono text-[11px] tabular-nums text-muted-foreground">
                        {link.count}
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function WikiNavWithQuery(props: {
  world: WikiShellWorld;
  onNavigate?: () => void;
}) {
  const query = useSearchParams();
  return <WikiNav {...props} query={new URLSearchParams(query.toString())} />;
}

/** Search params mark the active entry type; until they resolve, nothing is marked. */
function Nav(props: { world: WikiShellWorld; onNavigate?: () => void }) {
  return (
    <Suspense fallback={<WikiNav {...props} query={null} />}>
      <WikiNavWithQuery {...props} />
    </Suspense>
  );
}

export function WikiShell({
  world,
  children,
}: {
  world: WikiShellWorld;
  children: React.ReactNode;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [menuUsed, setMenuUsed] = useState(false);
  const [searchUsed, setSearchUsed] = useState(false);
  const { sections, activeId } = usePageSections("[data-wiki-article]");

  const openMenu = () => {
    setMenuUsed(true);
    setMenuOpen(true);
  };
  const openSearch = () => {
    setSearchUsed(true);
    setSearchOpen(true);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // The relationship map handles / itself, to focus its own search.
      if (event.defaultPrevented) return;
      const shortcut =
        (event.key === "k" && (event.metaKey || event.ctrlKey)) ||
        (event.key === "/" && !isTypingTarget(event.target));
      if (shortcut) {
        event.preventDefault();
        setSearchUsed(true);
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <SearchIndexProvider worldSlug={world.slug}>
      <div className="mx-auto w-full max-w-[90rem] px-4 sm:px-6 lg:px-8">
        {/* Mobile: one bar for the menu, the current section, and search. */}
        <div className="sticky top-14 z-30 -mx-4 flex h-11 items-center gap-3 border-b bg-background/90 px-4 backdrop-blur sm:-mx-6 sm:px-6 lg:hidden">
          <button
            type="button"
            onClick={openMenu}
            aria-label="Open wiki menu"
            className="flex shrink-0 items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
          >
            <Menu className="size-4" />
          </button>
          <span aria-hidden className="h-4 w-px shrink-0 bg-border" />
          <div className="min-w-0 flex-1">
            {sections.length > 0 ? (
              <SectionSwitcher sections={sections} activeId={activeId} />
            ) : (
              <span className="truncate text-sm font-medium">{world.name}</span>
            )}
          </div>
          <button
            type="button"
            onClick={openSearch}
            aria-label="Search this world"
            className="shrink-0 text-muted-foreground hover:text-foreground"
          >
            <Search className="size-4" />
          </button>
        </div>

        {menuUsed && (
          <WikiMenuSheet
            open={menuOpen}
            onOpenChange={setMenuOpen}
            title={world.name}
          >
            <WorldByline credit={world.credit} className="mb-6 text-xs" />
            <Nav world={world} onNavigate={() => setMenuOpen(false)} />
          </WikiMenuSheet>
        )}

        <div className="grid gap-10 lg:grid-cols-[15rem_minmax(0,1fr)] xl:grid-cols-[15rem_minmax(0,1fr)_13rem] xl:gap-12">
          <aside className="hidden lg:block">
            <div className="sticky top-14 max-h-[calc(100svh-3.5rem)] overflow-y-auto py-10 pr-2">
              <Link
                href={`/worlds/${world.slug}`}
                className="block font-display text-lg font-semibold tracking-[-0.02em]"
              >
                {world.name}
              </Link>
              <WorldByline credit={world.credit} className="mt-1.5 text-xs" />
              <SearchTrigger onOpen={openSearch} className="mt-4" />
              <div className="mt-7">
                <Nav world={world} />
              </div>
            </div>
          </aside>

          <div data-wiki-article className="min-w-0 py-8 lg:py-12">
            {children}
          </div>

          <aside className="hidden xl:block">
            <div className="sticky top-14 py-12">
              <OnThisPage sections={sections} activeId={activeId} />
            </div>
          </aside>
        </div>
      </div>

      {searchUsed && (
        <WikiSearch open={searchOpen} onOpenChange={setSearchOpen} />
      )}
    </SearchIndexProvider>
  );
}
