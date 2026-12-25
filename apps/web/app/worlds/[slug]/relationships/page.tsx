import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type {
  GalaxyPayload,
  WikiOverview,
  WikiRelationship,
} from "@loreum/types";
import { isFamilyTie } from "@/lib/family-tree/graph";
import { wikiGet } from "@/lib/wiki-api";
import { WikiPageHeader } from "@/components/wiki/parts";
import { WikiGalaxyView } from "@/components/wiki/wiki-galaxy-view";
import { WikiRelationshipList } from "@/components/wiki/wiki-relationship-list";
import { decodeRouteParams } from "@/lib/route-params";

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

/**
 * The galaxy payload, null for a world the wiki doesn't show, or
 * "unavailable" when the endpoint fails. The list doesn't depend on the map,
 * so a failure here leaves the list on the page and is logged.
 */
async function loadGalaxy(
  slug: string,
): Promise<GalaxyPayload | null | "unavailable"> {
  try {
    return await wikiGet<GalaxyPayload>(`/worlds/${slug}/galaxy`);
  } catch (error) {
    console.error(`The relationship map couldn't load for "${slug}":`, error);
    return "unavailable";
  }
}

/**
 * The relationship galaxy, full screen below the wiki header, with the list
 * after it. The list is in the server HTML in both views, for search engines
 * and readers without WebGL, and stays when the map's data fails to load.
 * The galaxy endpoint applies the wiki's secrecy rules, and the wiki shows
 * no editing controls.
 */
export default async function RelationshipsPage({ params }: Props) {
  const { slug } = decodeRouteParams(await params);
  const [world, payload, relationships] = await Promise.all([
    wikiGet<WikiOverview>(`/worlds/${slug}`),
    loadGalaxy(slug),
    wikiGet<WikiRelationship[]>(`/worlds/${slug}/relationships`),
  ]);
  if (!world || payload === null || !relationships) notFound();

  return (
    <WikiGalaxyView
      payload={payload === "unavailable" ? null : payload}
      worldSlug={slug}
      hasFamilies={relationships.some((rel) =>
        isFamilyTie({
          ...rel,
          sourceType: rel.sourceEntity.type,
          targetType: rel.targetEntity.type,
        }),
      )}
      list={
        <>
          <WikiPageHeader
            trail={[
              { label: world.name, href: `/worlds/${slug}` },
              { label: "Relationships" },
            ]}
            title="Relationships"
            lede={`${relationships.length} ${relationships.length === 1 ? "connection" : "connections"} between the people, places, and groups of ${world.name}.`}
          />
          <WikiRelationshipList relationships={relationships} />
        </>
      }
    />
  );
}
