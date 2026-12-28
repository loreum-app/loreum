"use client";

import {
  createContext,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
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
  type PageSection,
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
        { label: "Maps", href: `${base}/maps`, count: world.counts.maps },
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

interface WikiShellState {
  world: WikiShellWorld;
  openSearch: () => void;
  sections: PageSection[];
  activeId: string | null;
}

const WikiShellContext = createContext<WikiShellState | null>(null);

function useWikiShell(): WikiShellState {
  const shell = useContext(WikiShellContext);
  if (!shell)
    throw new Error("WikiArticleGrid must be rendered inside WikiShell");
  return shell;
}

/**
 * The wiki's frame for every page of a world: the search index, the menu and
 * search bar, the menu sheet, and the search dialog. Article pages add
 * WikiArticleGrid inside it.
 *
 * The relationship map fills the page below the header and has no nav aside,
 * so on that route the menu and search bar shows at every width; elsewhere
 * the aside replaces it on wide screens. The rule reads the path because the
 * world layout that renders this shell can't tell which page is inside it.
 * Comparing with world.slug is safe because the wiki API finds a world only
 * by its exact slug (worlds have no former slugs), so the address always
 * spells the slug the way world.slug does.
 */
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
  const pathname = useDecodedPathname();
  // The relationship map, the family tree, and maps fill the window below
  // the bar.
  const onRelationshipMap =
    pathname === `/worlds/${world.slug}/relationships` ||
    pathname === `/worlds/${world.slug}/relationships/family` ||
    pathname.startsWith(`/worlds/${world.slug}/maps/`);

  const openMenu = () => {
    setMenuUsed(true);
    setMenuOpen(true);
  };
  const openSearch = useCallback(() => {
    setSearchUsed(true);
    setSearchOpen(true);
  }, []);

  const shell = useMemo(
    () => ({ world, openSearch, sections, activeId }),
    [world, openSearch, sections, activeId],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // The relationship map handles / itself, to focus its own search.
      if (event.defaultPrevented) return;
      const shortcut =
        (event.key === "k" && (event.metaKey || event.ctrlKey)) ||
        (event.key === "/" && !isTypingTarget(event.target));
      if (shortcut) {
        event.preventDefault();
        openSearch();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openSearch]);

  return (
    <SearchIndexProvider worldSlug={world.slug}>
      <WikiShellContext.Provider value={shell}>
        {/* One bar for the menu, the current section, and search. */}
        <div
          className={cn(
            "sticky top-(--app-bar-height) z-30 h-(--wiki-bar-height) border-b bg-background/90 backdrop-blur",
            !onRelationshipMap && "lg:hidden",
          )}
        >
          <div
            className={cn(
              "flex h-full items-center gap-3",
              // Beside the map the bar shows on wide screens too, so its ends
              // line up with the site header's logo and actions, using the
              // header's own container. Elsewhere it lines up with the article.
              onRelationshipMap
                ? "mx-auto max-w-7xl px-4"
                : "px-4 sm:px-6 lg:px-8",
            )}
          >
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
                <span className="truncate text-sm font-medium">
                  {world.name}
                </span>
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

        {children}
      </WikiShellContext.Provider>

      {searchUsed && (
        <WikiSearch open={searchOpen} onOpenChange={setSearchOpen} />
      )}
    </SearchIndexProvider>
  );
}

/**
 * The article layout inside WikiShell: the wiki nav on wide screens, the
 * article column (whose headings feed the section list), and On this page.
 * On this page takes a column only when the article has headings for it to
 * list; otherwise the article uses that width.
 */
export function WikiArticleGrid({ children }: { children: React.ReactNode }) {
  const { world, openSearch, sections, activeId } = useWikiShell();

  return (
    <div className="mx-auto w-full max-w-[90rem] px-4 sm:px-6 lg:px-8">
      <div className="grid gap-10 lg:grid-cols-[15rem_minmax(0,1fr)] xl:gap-12 xl:wiki-has-sections:grid-cols-[15rem_minmax(0,1fr)_13rem]">
        <aside className="hidden lg:block">
          <div className="sticky top-(--app-bar-height) max-h-[calc(100svh-var(--app-bar-height))] overflow-y-auto py-10 pr-2">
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

        <aside className="hidden xl:after-wiki-sections:block">
          <div className="sticky top-(--app-bar-height) py-12">
            <OnThisPage sections={sections} activeId={activeId} />
          </div>
        </aside>
      </div>
    </div>
  );
}
