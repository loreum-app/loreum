"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, ArrowRight, Menu, Search } from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@loreum/ui/sheet";
import { cn } from "@/lib/utils";
import { SignalDot } from "@/components/signal-panel";
import { docSections, neighbours, type DocSection } from "./nav";

function DocsNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const [query, setQuery] = useState("");

  const sections: DocSection[] = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return docSections;
    return docSections
      .map((section) => ({
        ...section,
        pages: section.pages.filter((page) =>
          `${page.title} ${page.summary} ${section.title}`
            .toLowerCase()
            .includes(q),
        ),
      }))
      .filter((section) => section.pages.length > 0);
  }, [query]);

  return (
    <nav aria-label="Documentation">
      <label className="relative block">
        <span className="sr-only">Filter documentation</span>
        <Search
          aria-hidden
          className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter pages"
          className="h-9 w-full rounded-lg border bg-card pl-8 pr-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40"
        />
      </label>

      {sections.length === 0 ? (
        <p className="mt-6 text-sm text-muted-foreground">
          No pages match &ldquo;{query}&rdquo;.
        </p>
      ) : (
        <div className="mt-6 space-y-7">
          {sections.map((section) => (
            <div key={section.title}>
              <p className="eyebrow text-muted-foreground">{section.title}</p>
              <ul className="mt-2.5 space-y-0.5 border-l">
                {section.pages.map((page) => {
                  const active = pathname === page.href;
                  return (
                    <li key={page.href}>
                      <Link
                        href={page.href}
                        onClick={onNavigate}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "-ml-px flex items-center gap-2 border-l py-1.5 pl-3.5 text-sm transition-colors",
                          active
                            ? "border-signal font-medium text-foreground"
                            : "border-transparent text-muted-foreground hover:border-foreground/30 hover:text-foreground",
                        )}
                      >
                        {page.title}
                        {active && <SignalDot className="ml-auto" />}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </nav>
  );
}

interface Heading {
  id: string;
  text: string;
  level: 2 | 3;
}

/** Lists the h2/h3 anchors of the current article and marks the one in view. */
function OnThisPage() {
  const pathname = usePathname();
  const [headings, setHeadings] = useState<Heading[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActiveId(visible[0].target.id);
      },
      { rootMargin: "-80px 0px -65% 0px" },
    );

    // The article is server-rendered, so its headings are read from the DOM
    // once the new route has painted rather than duplicated in nav data.
    const frame = requestAnimationFrame(() => {
      const nodes = Array.from(
        document.querySelectorAll<HTMLHeadingElement>(
          "[data-docs-article] h2[id], [data-docs-article] h3[id]",
        ),
      );
      setHeadings(
        nodes.map((node) => ({
          id: node.id,
          text: node.textContent ?? "",
          level: node.tagName === "H3" ? 3 : 2,
        })),
      );
      setActiveId(nodes[0]?.id ?? null);
      nodes.forEach((node) => observer.observe(node));
    });

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [pathname]);

  if (headings.length === 0) return null;

  return (
    <nav aria-label="On this page">
      <p className="eyebrow text-muted-foreground">On this page</p>
      <ul className="mt-3 space-y-1.5 text-sm">
        {headings.map((heading) => (
          <li key={heading.id} className={heading.level === 3 ? "pl-3" : ""}>
            <a
              href={`#${heading.id}`}
              className={cn(
                "flex items-center gap-2 transition-colors",
                activeId === heading.id
                  ? "text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "size-1 shrink-0 rounded-full",
                  activeId === heading.id ? "bg-signal" : "bg-transparent",
                )}
              />
              {heading.text}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function PrevNext() {
  const pathname = usePathname();
  const { prev, next } = neighbours(pathname);
  if (!prev && !next) return null;

  return (
    <div className="mt-16 grid gap-3 border-t pt-8 sm:grid-cols-2">
      {prev ? (
        <Link
          href={prev.href}
          className="group rounded-xl border bg-card p-4 transition-colors hover:border-signal/60"
        >
          <span className="eyebrow flex items-center gap-1.5 text-muted-foreground">
            <ArrowLeft className="size-3" /> Previous
          </span>
          <span className="mt-1.5 block font-display font-semibold">
            {prev.title}
          </span>
        </Link>
      ) : (
        <span />
      )}
      {next && (
        <Link
          href={next.href}
          className="group rounded-xl border bg-card p-4 text-right transition-colors hover:border-signal/60"
        >
          <span className="eyebrow flex items-center justify-end gap-1.5 text-muted-foreground">
            Next <ArrowRight className="size-3" />
          </span>
          <span className="mt-1.5 block font-display font-semibold">
            {next.title}
          </span>
        </Link>
      )}
    </div>
  );
}

export function DocsShell({ children }: { children: React.ReactNode }) {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <div className="mx-auto w-full max-w-[90rem] px-4 sm:px-6 lg:px-8">
      <div className="sticky top-14 z-30 -mx-4 flex items-center border-b bg-background/90 px-4 py-2.5 backdrop-blur sm:-mx-6 sm:px-6 lg:hidden">
        <button
          type="button"
          onClick={() => setMenuOpen(true)}
          className="flex items-center gap-2 rounded-md text-sm text-muted-foreground hover:text-foreground"
        >
          <Menu className="size-4" />
          Documentation menu
        </button>
      </div>

      <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
        <SheetContent side="left" className="w-80 overflow-y-auto p-5">
          <SheetHeader className="p-0">
            <SheetTitle>Documentation</SheetTitle>
          </SheetHeader>
          <DocsNav onNavigate={() => setMenuOpen(false)} />
        </SheetContent>
      </Sheet>

      <div className="grid gap-10 lg:grid-cols-[15rem_minmax(0,1fr)] xl:grid-cols-[15rem_minmax(0,1fr)_13rem] xl:gap-12">
        <aside className="hidden lg:block">
          <div className="sticky top-14 max-h-[calc(100svh-3.5rem)] overflow-y-auto py-10 pr-2">
            <DocsNav />
          </div>
        </aside>

        <div className="min-w-0 py-10 lg:py-12">
          <article data-docs-article className="max-w-[72ch]">
            {children}
          </article>
          <div className="max-w-[72ch]">
            <PrevNext />
          </div>
        </div>

        <aside className="hidden xl:block">
          <div className="sticky top-14 py-12">
            <OnThisPage />
          </div>
        </aside>
      </div>
    </div>
  );
}
