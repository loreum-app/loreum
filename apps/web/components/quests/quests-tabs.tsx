"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import {
  conversationsHref,
  questsHref,
  scriptSheetsHref,
  storyCheckerHref,
  storyFactsHref,
} from "@/lib/quests/api";
import { cn } from "@/lib/utils";

const TABS = [
  { id: "quests", label: "Quests", href: questsHref },
  { id: "conversations", label: "Conversations", href: conversationsHref },
  { id: "facts", label: "Story facts", href: storyFactsHref },
  { id: "checker", label: "Story checker", href: storyCheckerHref },
  { id: "sheets", label: "Voice and translation", href: scriptSheetsHref },
] as const;

/** The pages of the Quests section, for authors. */
export function QuestsTabs({
  projectSlug,
  tab,
}: {
  projectSlug: string;
  tab: (typeof TABS)[number]["id"];
}) {
  const current = useRef<HTMLAnchorElement>(null);

  // On a narrow screen the row scrolls, and could hide the page's own tab.
  useEffect(() => {
    const row = current.current?.parentElement;
    if (row) row.scrollLeft = current.current!.offsetLeft - row.offsetLeft;
  }, [tab]);

  return (
    <nav
      aria-label="Quests section"
      className="mt-6 flex gap-6 overflow-x-auto border-b"
    >
      {TABS.map(({ id, label, href }) => (
        <Link
          key={id}
          ref={id === tab ? current : undefined}
          href={href(projectSlug)}
          aria-current={id === tab ? "page" : undefined}
          className={cn(
            "flex h-10 shrink-0 items-center border-b-2 px-0.5 text-sm font-medium transition-colors",
            id === tab
              ? "border-primary text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
