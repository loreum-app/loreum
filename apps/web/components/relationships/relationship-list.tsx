"use client";

import type { Relationship } from "@loreum/types";
import { TriangleAlert } from "lucide-react";
import { namePeriod } from "@/lib/entity-names";
import {
  overlappingMembershipIds,
  relationshipFlags,
} from "./relationship-text";
import { SecretBadge } from "@/components/secret-controls";

/*
 * The {" "} between the children of flex containers below has no effect on
 * layout, since flex drops whitespace-only text, and keeps the parts of a row
 * apart in its text content, which tests and screen readers read.
 */

/** What the author should fix about a relationship, from relationshipFlags. */
export function RelationshipFlags({ flags }: { flags: readonly string[] }) {
  if (flags.length === 0) return null;
  return (
    <span className="mt-1.5 flex flex-col gap-0.5">
      {flags.map((flag) => (
        <span
          key={flag}
          className="flex items-center gap-1.5 text-xs text-signal-text"
        >
          {" "}
          <TriangleAlert aria-hidden className="size-3 shrink-0" />
          {flag}
        </span>
      ))}
    </span>
  );
}

/**
 * Every relationship of a world, each as "source → label / target label →
 * target" with its period and what the author should fix. Clicking a row
 * hands its relationship to `onEdit`; without it the rows are plain text.
 */
export function RelationshipList({
  relationships,
  onEdit,
}: {
  relationships: Relationship[];
  onEdit?: (relationship: Relationship) => void;
}) {
  const overlaps = overlappingMembershipIds(relationships);
  return (
    <ul aria-label="Relationships" className="divide-y rounded-xl border">
      {relationships.map((rel) => {
        const period = namePeriod(rel);
        const content = (
          <>
            <span>
              <span className="font-medium">{rel.sourceEntity.name}</span>{" "}
              <span aria-hidden className="text-muted-foreground">
                →
              </span>{" "}
              <span className="font-mono text-xs">{rel.label}</span>
              {rel.targetLabel !== null && (
                <>
                  {" "}
                  <span className="text-muted-foreground">/</span>{" "}
                  <span className="font-mono text-xs">{rel.targetLabel}</span>
                </>
              )}{" "}
              <span aria-hidden className="text-muted-foreground">
                →
              </span>{" "}
              <span className="font-medium">{rel.targetEntity.name}</span>
            </span>
            {period && (
              <>
                {" "}
                <span className="mt-0.5 text-xs text-muted-foreground">
                  {period}
                </span>
              </>
            )}
            {rel.description && (
              <>
                {" "}
                <span className="mt-1 line-clamp-2 text-xs text-muted-foreground">
                  {rel.description}
                </span>
              </>
            )}
            {rel.secret && <SecretBadge className="mt-1 self-start" />}
            <RelationshipFlags flags={relationshipFlags(rel, overlaps)} />
          </>
        );
        const rowClass = "flex w-full flex-col px-4 py-3 text-left text-sm";
        return (
          <li key={rel.id}>
            {onEdit ? (
              <button
                type="button"
                onClick={() => onEdit(rel)}
                className={`${rowClass} transition-colors hover:bg-muted/50`}
              >
                {content}
              </button>
            ) : (
              <div className={rowClass}>{content}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
