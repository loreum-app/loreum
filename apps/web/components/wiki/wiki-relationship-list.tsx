import { ArrowRight } from "lucide-react";
import type { WikiRelationship } from "@loreum/types";
import { sameLabel } from "@loreum/references";
import { namePeriod } from "@/lib/entity-names";
import { EntityLink } from "./entity-link";
import { EntityThumb } from "./entity-image";
import { WikiSection } from "./parts";
import { headingId } from "./rich-text";

/** Both sides' labels, "Father of / Son of", or one label when they match or the target has none. */
function bothLabels(relationship: WikiRelationship): string {
  const { label, targetLabel } = relationship;
  return targetLabel === null || sameLabel(label, targetLabel)
    ? label
    : `${label} / ${targetLabel}`;
}

function Side({ entity }: { entity: WikiRelationship["sourceEntity"] }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <EntityThumb
        imageUrl={entity.imageUrl}
        imageCrop={entity.imageCrop}
        type={entity.type}
        size="xs"
      />
      <EntityLink
        slug={entity.slug}
        className="truncate font-medium underline decoration-signal/60 underline-offset-[3px]"
      >
        {entity.name}
      </EntityLink>
    </span>
  );
}

/**
 * The wiki's relationships as a list, one section per source label with a
 * row for each relationship: both sides, both labels, and the period.
 */
export function WikiRelationshipList({
  relationships,
}: {
  relationships: WikiRelationship[];
}) {
  if (relationships.length === 0) {
    return <p className="py-10 text-muted-foreground">No relationships yet.</p>;
  }

  const byLabel = new Map<string, WikiRelationship[]>();
  for (const relationship of relationships) {
    byLabel.set(relationship.label, [
      ...(byLabel.get(relationship.label) ?? []),
      relationship,
    ]);
  }

  return [...byLabel.entries()].map(([label, list]) => (
    <WikiSection
      key={label}
      id={headingId(label)}
      title={label}
      meta={`${list.length}`}
      className="py-7"
    >
      <ul className="divide-y">
        {list.map((relationship) => {
          const period = namePeriod(relationship);
          return (
            <li key={relationship.id} className="py-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
                <Side entity={relationship.sourceEntity} />{" "}
                <span className="flex items-center gap-2 text-muted-foreground">
                  <ArrowRight aria-hidden className="size-3.5 shrink-0" />
                  {bothLabels(relationship)}
                  <ArrowRight aria-hidden className="size-3.5 shrink-0" />
                </span>{" "}
                <span className="flex min-w-0 items-center">
                  <Side entity={relationship.targetEntity} />
                  {period && (
                    <span className="shrink-0 text-muted-foreground">
                      , {period}
                    </span>
                  )}
                </span>
              </div>
              {relationship.description && (
                <p className="mt-1.5 max-w-3xl text-sm text-muted-foreground">
                  {relationship.description}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </WikiSection>
  ));
}
