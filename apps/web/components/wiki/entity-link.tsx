"use client";

import { referenceWords } from "@/lib/article-outline";
import { useState } from "react";
import Link from "next/link";
import type { WikiSearchEntry } from "@loreum/types";
import {
  PreviewCard,
  PreviewCardContent,
  PreviewCardTrigger,
} from "@loreum/ui/preview-card";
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
// Long enough to move the pointer from the link onto the card.
const CLOSE_DELAY_MS = 200;

/**
 * Link to another entity's article. With a mouse or keyboard focus, a short
 * pause shows a preview card (picture, type, summary) from the world's search
 * index. The card stays open while the pointer is over it, so its text can be
 * selected and its links followed; touch taps navigate straight away.
 */
export function EntityLink({
  slug,
  children,
  className,
  prefetch,
}: {
  slug: string;
  children: React.ReactNode;
  className?: string;
  /**
   * Passed to Next's Link. A long list turns it off: each prefetching link
   * is watched for entering the viewport, which thousands of links make
   * costly on every frame of an animated page.
   */
  prefetch?: boolean;
}) {
  const { worldSlug, load } = useSearchIndex();
  const [preview, setPreview] = useState<EntityEntry | null>(null);
  const href = `/worlds/${worldSlug}/entities/${slug}`;

  const loadPreview = () => {
    if (preview) return;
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
  };

  return (
    <PreviewCard
      onOpenChange={(open) => {
        if (open) loadPreview();
      }}
    >
      <PreviewCardTrigger
        delay={OPEN_DELAY_MS}
        closeDelay={CLOSE_DELAY_MS}
        render={<Link href={href} className={className} prefetch={prefetch} />}
      >
        {children}
      </PreviewCardTrigger>
      {preview && (
        <PreviewCardContent className="flex gap-3 text-left shadow-[0_18px_50px_-20px_color-mix(in_oklch,var(--signal)_40%,transparent)]">
          <EntityThumb
            imageUrl={preview.imageUrl}
            imageCrop={preview.imageCrop}
            type={preview.entityType}
            size="md"
          />
          <div className="min-w-0 select-text">
            <Link
              href={href}
              className="block w-fit font-display text-sm font-semibold underline-offset-2 hover:underline"
            >
              {preview.title}
            </Link>
            <p className="eyebrow mt-0.5 text-muted-foreground">
              {preview.label ?? TYPE_LABEL[preview.entityType]}
            </p>
            {preview.summary && (
              <p className="mt-1.5 line-clamp-4 text-xs leading-relaxed text-muted-foreground">
                {referenceWords(preview.summary)}
              </p>
            )}
          </div>
        </PreviewCardContent>
      )}
    </PreviewCard>
  );
}
