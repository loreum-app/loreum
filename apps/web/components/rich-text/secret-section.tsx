"use client";

import { createContext, useContext, type ReactNode } from "react";
import { Lock } from "lucide-react";
import { cn } from "@/lib/utils";
import "./secret-section.css";

/** What the "Who knows this?" control for a saved section receives. */
export interface SectionKnowledgeProps {
  projectSlug: string;
  sectionId: string;
  /** How many grants the section had when its record loaded. */
  grantCount: number;
}

/**
 * Renders the control a section's chip shows, given once for the whole workspace. It
 * saves each change itself, since a section can be shared from the page as
 * well as from the editor. Null shows a plain label.
 */
const SectionKnowledgeContext = createContext<
  ((props: SectionKnowledgeProps) => ReactNode) | null
>(null);

export const SectionKnowledgeProvider = SectionKnowledgeContext.Provider;

/**
 * How many people know each secret section of a text that is written
 * together, by the section's id. That text doesn't hold it itself.
 */
export const SectionGrantsContext = createContext<ReadonlyMap<
  string,
  number
> | null>(null);

/**
 * Set around a text that only the world's authors read, such as an entity's
 * notes. Its sections can't be shared, so nothing offers it.
 */
export const OnlyAuthorsReadContext = createContext(false);

/** States who knows a section, and opens the control that changes it. */
export function SectionChip({
  projectSlug,
  sectionId,
  grantCount: ownGrantCount,
}: {
  projectSlug: string;
  sectionId: string;
  /** Null until the section is saved. */
  grantCount: number | null;
}) {
  const renderKnowledge = useContext(SectionKnowledgeContext);
  const onlyAuthorsRead = useContext(OnlyAuthorsReadContext);
  const grants = useContext(SectionGrantsContext);
  const grantCount = ownGrantCount ?? grants?.get(sectionId) ?? null;
  if (grantCount !== null && renderKnowledge && !onlyAuthorsRead) {
    return renderKnowledge({ projectSlug, sectionId, grantCount });
  }
  return (
    <span className="inline-flex min-w-0 items-center gap-1">
      <Lock aria-hidden className="size-3 shrink-0" />
      {onlyAuthorsRead
        ? "Secret"
        : grantCount === null
          ? grants
            ? "Secret. You can share it once you are done writing."
            : "Secret. You can share it after saving."
          : grantCount > 0
            ? "Secret, shared"
            : "Secret"}
    </span>
  );
}

export const MISSING_SECTION_TEXT =
  "The text of this secret section is missing.";

/** A secret section on the page, as its authors see it. */
export function SecretSectionFrame({
  projectSlug,
  sectionId,
  section,
  children,
  className,
}: {
  projectSlug: string;
  sectionId: string;
  /** Null when the record has no text for the section's marker. */
  section: { grantCount: number | null } | null;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label="Secret section"
      className={cn("secret-section", className)}
    >
      {section ? (
        <>
          <div className="secret-section-bar">
            <SectionChip
              projectSlug={projectSlug}
              sectionId={sectionId}
              grantCount={section.grantCount}
            />
          </div>
          {children}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{MISSING_SECTION_TEXT}</p>
      )}
    </div>
  );
}
