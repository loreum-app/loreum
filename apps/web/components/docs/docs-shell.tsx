"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, ArrowRight, Menu, Search } from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@loreum/ui/sheet";
import { cn } from "@/lib/utils";
import { SignalDot } from "@/components/signal-panel";
import {
  OnThisPage,
  SectionSwitcher,
  usePageSections,
} from "@/components/page-sections";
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
  const { sections, activeId } = usePageSections("[data-docs-article]");

  return (
    <div className="mx-auto w-full max-w-[90rem] px-4 sm:px-6 lg:px-8">
      <div className="sticky top-14 z-30 -mx-4 flex h-11 items-center gap-3 border-b bg-background/90 px-4 backdrop-blur sm:-mx-6 sm:px-6 lg:hidden">
        <button
          type="button"
          onClick={() => setMenuOpen(true)}
          aria-label="Open documentation menu"
          className="flex shrink-0 items-center gap-2 rounded-md text-sm text-muted-foreground hover:text-foreground"
        >
          <Menu className="size-4" />
          {sections.length === 0 && "Documentation menu"}
        </button>
        {sections.length > 0 && (
          <>
            <span aria-hidden className="h-4 w-px shrink-0 bg-border" />
            <div className="min-w-0 flex-1">
              <SectionSwitcher sections={sections} activeId={activeId} />
            </div>
          </>
        )}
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
            <OnThisPage sections={sections} activeId={activeId} />
          </div>
        </aside>
      </div>
    </div>
  );
}
