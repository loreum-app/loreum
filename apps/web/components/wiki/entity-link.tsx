"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { WikiSearchEntry } from "@loreum/types";
import { cn } from "@/lib/utils";
import { EntityThumb } from "./entity-image";
import { useSearchIndex } from "./search-index";

type EntityEntry = Extract<WikiSearchEntry, { kind: "entity" }>;

const TYPE_LABEL = {
  CHARACTER: "Character",
  LOCATION: "Location",
  ORGANIZATION: "Organization",
  ITEM: "Item",
} as const;

const OPEN_DELAY_MS = 300;

/**
 * Link to another entity's article. With a mouse or keyboard focus, a short
 * pause shows a preview card (picture, type, summary) from the world's search
 * index; touch taps navigate straight away.
 */
export function EntityLink({
  slug,
  children,
  className,
}: {
  slug: string;
  children: React.ReactNode;
  className?: string;
}) {
  const { worldSlug, load } = useSearchIndex();
  const [preview, setPreview] = useState<EntityEntry | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancel = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };

  const schedule = () => {
    cancel();
    timer.current = setTimeout(() => {
      load()
        .then((entries) => {
          const match = entries.find(
            (entry): entry is EntityEntry =>
              entry.kind === "entity" && entry.slug === slug,
          );
          if (match) setPreview(match);
        })
        .catch(() => {
          // A preview is a nicety; the link itself still works.
        });
    }, OPEN_DELAY_MS);
  };

  const close = () => {
    cancel();
    setPreview(null);
  };

  useEffect(() => cancel, []);

  return (
    <span
      className="relative inline-block"
      onPointerLeave={close}
      onBlur={close}
    >
      <Link
        href={`/worlds/${worldSlug}/entities/${slug}`}
        className={className}
        onPointerEnter={(event) => {
          if (event.pointerType === "mouse") schedule();
        }}
        onFocus={schedule}
        onKeyDown={(event) => {
          if (event.key === "Escape") close();
        }}
      >
        {children}
      </Link>
      {preview && (
        <span
          role="tooltip"
          className={cn(
            "absolute left-0 top-full z-40 mt-2 flex w-72 gap-3 rounded-xl border bg-popover p-3 text-left shadow-[0_18px_50px_-20px_color-mix(in_oklch,var(--signal)_40%,transparent)]",
          )}
        >
          <EntityThumb
            imageUrl={preview.imageUrl}
            type={preview.entityType}
            size="md"
          />
          <span className="min-w-0">
            <span className="block font-display text-sm font-semibold">
              {preview.title}
            </span>
            <span className="eyebrow mt-0.5 block text-muted-foreground">
              {preview.label ?? TYPE_LABEL[preview.entityType]}
            </span>
            {preview.summary && (
              <span className="mt-1.5 line-clamp-3 block text-xs leading-relaxed text-muted-foreground">
                {preview.summary}
              </span>
            )}
          </span>
        </span>
      )}
    </span>
  );
}
