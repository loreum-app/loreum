"use client";

import { Fragment } from "react";
import { Lock } from "lucide-react";
import type { DraftSection } from "@loreum/rich-text/section-markers";
import { textParts } from "@/lib/text-sections";
import { SecretSectionFrame } from "@/components/rich-text/secret-section";
import { InlineReferences } from "./inline-references";

/**
 * InlineReferences for a text that may hold secret sections, such as an
 * event's description. Each section is tinted, with its chip.
 */
export function SectionedReferences({
  projectSlug,
  text,
  sections,
  className,
}: {
  projectSlug: string;
  text: string;
  /** Absent for a reader who isn't an author. */
  sections?: readonly DraftSection[];
  className?: string;
}) {
  return textParts(text, sections).map((part, i) => {
    if (part.kind === "text") {
      return (
        <p key={i} className={className}>
          <InlineReferences projectSlug={projectSlug} text={part.text} />
        </p>
      );
    }
    if (!sections) return null;
    return (
      <SecretSectionFrame
        key={i}
        projectSlug={projectSlug}
        sectionId={part.id}
        section={part.section}
        className="my-0"
      >
        <p className={className}>
          <InlineReferences
            projectSlug={projectSlug}
            text={part.section?.body ?? ""}
          />
        </p>
      </SecretSectionFrame>
    );
  });
}

/** The same in one run of text, for a row that shows only its first lines. */
export function SectionedReferencesPreview({
  projectSlug,
  text,
  sections,
}: {
  projectSlug: string;
  text: string;
  sections?: readonly DraftSection[];
}) {
  return textParts(text, sections).map((part, i) => {
    const shown = part.kind === "text" ? part.text : part.section?.body;
    if (!shown) return null;
    const words = <InlineReferences projectSlug={projectSlug} text={shown} />;
    return (
      <Fragment key={i}>
        {i > 0 && " "}
        {part.kind === "text" ? (
          words
        ) : (
          <span className="secret-section-inline">
            <Lock
              role="img"
              aria-label="Secret:"
              className="mr-1 inline size-3 align-[-0.1em]"
            />
            {words}
          </span>
        )}
      </Fragment>
    );
  });
}
