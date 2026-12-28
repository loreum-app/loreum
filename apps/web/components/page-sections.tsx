"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { ChevronDown } from "lucide-react";
import dynamic from "next/dynamic";
import { cn } from "@/lib/utils";

// Only needed once someone opens the section list on a small screen.
const SectionSheet = dynamic(
  () => import("./section-sheet").then((m) => m.SectionSheet),
  { ssr: false },
);

export interface PageSection {
  id: string;
  text: string;
  level: 2 | 3;
}

/**
 * Reads the h2/h3 anchors inside `containerSelector` and reports which one is
 * in view. The page is server-rendered, so headings come from the DOM instead
 * of being duplicated as nav data. The container is watched for changes, so
 * the list follows any content swap: a new path, a new query string on the
 * same path (e.g. ?type=LOCATION), or content that streams in late.
 */
export function usePageSections(containerSelector: string) {
  const pathname = usePathname();
  const [sections, setSections] = useState<PageSection[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);

  useEffect(() => {
    // Null until the first scan, so a page without headings clears the
    // sections of the one before it.
    let signature: string | null = null;
    let frame = 0;
    const intersection = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActiveId(visible[0].target.id);
      },
      { rootMargin: "-112px 0px -65% 0px" },
    );

    const scan = () => {
      const nodes = Array.from(
        document.querySelectorAll<HTMLHeadingElement>(
          `${containerSelector} h2[id], ${containerSelector} h3[id]`,
        ),
      );
      const next = nodes.map((node) => ({
        id: node.id,
        text: node.textContent ?? "",
        level: (node.tagName === "H3" ? 3 : 2) as 2 | 3,
      }));
      const nextSignature = next
        .map((s) => `${s.level}:${s.id}:${s.text}`)
        .join("|");
      if (nextSignature === signature) return;
      signature = nextSignature;
      intersection.disconnect();
      nodes.forEach((node) => intersection.observe(node));
      setSections(next);
      setActiveId(next[0]?.id ?? null);
    };

    const scheduleScan = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(scan);
    };

    // Watch the body, not the container: the container element itself can be
    // replaced when the page swaps. Scans are batched per frame and only
    // update state when the headings actually differ.
    const mutations = new MutationObserver(scheduleScan);
    mutations.observe(document.body, { childList: true, subtree: true });
    scheduleScan();

    return () => {
      cancelAnimationFrame(frame);
      mutations.disconnect();
      intersection.disconnect();
    };
  }, [pathname, containerSelector]);

  return { sections, activeId };
}

function SectionLinks({
  sections,
  activeId,
  onNavigate,
}: {
  sections: PageSection[];
  activeId: string | null;
  onNavigate?: () => void;
}) {
  return (
    <ul className="space-y-1.5 text-sm">
      {sections.map((section) => (
        <li key={section.id} className={section.level === 3 ? "pl-3" : ""}>
          <a
            href={`#${section.id}`}
            onClick={onNavigate}
            aria-current={activeId === section.id ? "location" : undefined}
            className={cn(
              "flex items-center gap-2 py-0.5 transition-colors",
              activeId === section.id
                ? "text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <span
              aria-hidden
              className={cn(
                "size-1 shrink-0 rounded-full",
                activeId === section.id ? "bg-signal" : "bg-transparent",
              )}
            />
            {section.text}
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Desktop right-hand list. */
export function OnThisPage({
  sections,
  activeId,
}: {
  sections: PageSection[];
  activeId: string | null;
}) {
  if (sections.length === 0) return null;
  return (
    <nav aria-label="On this page">
      <p className="eyebrow text-muted-foreground">On this page</p>
      <div className="mt-3">
        <SectionLinks sections={sections} activeId={activeId} />
      </div>
    </nav>
  );
}

/**
 * Mobile replacement for the right-hand list: shows the section being read
 * and opens a sheet of all sections. Jumps are plain anchor links.
 */
export function SectionSwitcher({
  sections,
  activeId,
}: {
  sections: PageSection[];
  activeId: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [used, setUsed] = useState(false);
  if (sections.length === 0) return null;
  const current = sections.find((s) => s.id === activeId) ?? sections[0];

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setUsed(true);
          setOpen(true);
        }}
        className="flex min-w-0 items-center gap-1.5 text-sm"
        aria-label={`On this page: ${current?.text ?? ""}. Show all sections`}
      >
        <span className="truncate font-medium">{current?.text}</span>
        <ChevronDown
          aria-hidden
          className="size-3.5 shrink-0 text-muted-foreground"
        />
      </button>
      {used && (
        <SectionSheet open={open} onOpenChange={setOpen}>
          <SectionLinks
            sections={sections}
            activeId={activeId}
            onNavigate={() => setOpen(false)}
          />
        </SectionSheet>
      )}
    </>
  );
}
