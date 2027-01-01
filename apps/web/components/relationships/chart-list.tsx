"use client";

import Link from "next/link";
import type { Relationship } from "@loreum/types";
import { RecordPicture } from "@/components/relationships/record-picture";
import { SecretBadge } from "@/components/secret-controls";
import { entityPath } from "@/lib/references";
import { readingOrder, type RelationshipChart } from "@/lib/relationship-chart";
import { MEANING_LABELS } from "@/lib/relationship-meaning";

/** Each record's lines, by the record's id. */
function linesById(chart: RelationshipChart): Map<string, Relationship[]> {
  const byId = new Map<string, Relationship[]>();
  for (const rel of chart.lines) {
    for (const id of [rel.sourceEntityId, rel.targetEntityId]) {
      const lines = byId.get(id);
      if (lines) lines.push(rel);
      else byId.set(id, [rel]);
    }
  }
  return byId;
}

/** A record's lines, grouped by what they say of it. */
function groupsOf(own: readonly Relationship[], id: string) {
  const { needs, strong_against } = MEANING_LABELS;
  const lines = (meaning: Relationship["meaning"], side: "source" | "target") =>
    own
      .filter((rel) => rel.meaning === meaning && rel[`${side}EntityId`] === id)
      .map((rel) => ({
        rel,
        name: (side === "source" ? rel.targetEntity : rel.sourceEntity).name,
      }));
  return [
    { label: needs.label, lines: lines("needs", "source") },
    { label: needs.targetLabel, lines: lines("needs", "target") },
    { label: strong_against.label, lines: lines("strong_against", "source") },
    {
      label: strong_against.targetLabel,
      lines: lines("strong_against", "target"),
    },
  ].filter((group) => group.lines.length > 0);
}

/**
 * The tree as a list, for narrow screens and for reading it in order: what
 * is needed comes before what needs it.
 */
export function ChartList({
  projectSlug,
  label,
  chart,
  requirements,
  onOpenLine,
}: {
  projectSlug: string;
  label: string;
  chart: RelationshipChart;
  /** What records need because of level lines, by id, such as "level 10". */
  requirements: ReadonlyMap<string, string>;
  /** Opens a line for editing. Without it, the other records are plain text. */
  onOpenLine?: (relationship: Relationship) => void;
}) {
  const lines = linesById(chart);
  return (
    <ul aria-label={label} className="divide-y rounded-xl border bg-card">
      {readingOrder(chart).map(({ entity }) => (
        <li key={entity.id} className="space-y-1.5 px-4 py-3">
          <div className="flex items-center gap-2">
            <RecordPicture entity={entity} size="xs" />
            <Link
              href={entityPath(
                projectSlug,
                entity.type,
                entity.item?.itemType?.slug ?? null,
                entity.slug,
              )}
              className="min-w-0 truncate font-medium hover:underline"
            >
              {entity.name}
            </Link>
            {entity.secret && <SecretBadge />}
          </div>
          {requirements.has(entity.id) && (
            <p className="text-sm">Needs {requirements.get(entity.id)}</p>
          )}
          {groupsOf(lines.get(entity.id) ?? [], entity.id).map((group) => (
            <p
              key={group.label}
              className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm"
            >
              <span className="text-muted-foreground">{group.label}</span>{" "}
              {group.lines.map(({ rel, name }) =>
                onOpenLine ? (
                  <button
                    key={rel.id}
                    type="button"
                    aria-label={`${group.label} ${name}, edit`}
                    onClick={() => onOpenLine(rel)}
                    className="rounded-md border px-2 py-0.5 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:py-2"
                  >
                    {name}
                  </button>
                ) : (
                  <span key={rel.id} className="rounded-md border px-2 py-0.5">
                    {name}
                  </span>
                ),
              )}
            </p>
          ))}
        </li>
      ))}
    </ul>
  );
}
