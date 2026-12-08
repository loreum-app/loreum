import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ArrowRight } from "lucide-react";
import type { WikiOverview, WikiRelationship } from "@loreum/types";
import { sameLabel } from "@loreum/references";
import { wikiGet } from "@/lib/wiki-api";
import { EntityLink } from "@/components/wiki/entity-link";
import { EntityThumb } from "@/components/wiki/entity-image";
import { WikiPageHeader, WikiSection } from "@/components/wiki/parts";
import { headingId } from "@/components/wiki/rich-text";
import { decodeRouteParams } from "@/lib/route-params";
import { namePeriod } from "@/lib/entity-names";

/** Both sides' labels, "Father of / Son of", or one label when they match or the target has none. */
function bothLabels(relationship: WikiRelationship): string {
  const { label, targetLabel } = relationship;
  return targetLabel === null || sameLabel(label, targetLabel)
    ? label
    : `${label} / ${targetLabel}`;
}

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = decodeRouteParams(await params);
  const world = await wikiGet<WikiOverview>(`/worlds/${slug}`);
  if (!world) return {};
  return {
    title: "Relationships",
    description: `Who is connected to whom in ${world.name}.`,
  };
}

export default async function RelationshipsPage({ params }: Props) {
  const { slug } = decodeRouteParams(await params);
  const [world, relationships] = await Promise.all([
    wikiGet<WikiOverview>(`/worlds/${slug}`),
    wikiGet<WikiRelationship[]>(`/worlds/${slug}/relationships`),
  ]);
  if (!world || !relationships) notFound();

  const byLabel = new Map<string, WikiRelationship[]>();
  for (const relationship of relationships) {
    byLabel.set(relationship.label, [
      ...(byLabel.get(relationship.label) ?? []),
      relationship,
    ]);
  }

  const side = (entity: WikiRelationship["sourceEntity"]) => (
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

  // This page is outside the article grid, so the map can fill the page
  // below the wiki header; the list keeps a centered column of its own.
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 lg:px-8 lg:py-12">
      <WikiPageHeader
        trail={[
          { label: world.name, href: `/worlds/${slug}` },
          { label: "Relationships" },
        ]}
        title="Relationships"
        lede={`${relationships.length} ${relationships.length === 1 ? "connection" : "connections"} between the people, places, and groups of ${world.name}.`}
      />
      {relationships.length === 0 ? (
        <p className="py-10 text-muted-foreground">No relationships yet.</p>
      ) : (
        [...byLabel.entries()].map(([label, list]) => (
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
                      {side(relationship.sourceEntity)}{" "}
                      <span className="flex items-center gap-2 text-muted-foreground">
                        <ArrowRight aria-hidden className="size-3.5 shrink-0" />
                        {bothLabels(relationship)}
                        <ArrowRight aria-hidden className="size-3.5 shrink-0" />
                      </span>{" "}
                      <span className="flex min-w-0 items-center">
                        {side(relationship.targetEntity)}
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
        ))
      )}
    </div>
  );
}
