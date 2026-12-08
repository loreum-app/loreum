import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type {
  GalaxyPayload,
  WikiOverview,
  WikiRelationship,
} from "@loreum/types";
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
 * The relationship galaxy, full screen below the wiki header, with the list
 * after it. The list is in the server HTML in both views, for search engines
 * and readers without WebGL. The galaxy endpoint applies the wiki's secrecy
 * rules, and the wiki shows no editing controls.
 */
export default async function RelationshipsPage({ params }: Props) {
  const { slug } = decodeRouteParams(await params);
  const [world, payload, relationships] = await Promise.all([
    wikiGet<WikiOverview>(`/worlds/${slug}`),
    wikiGet<GalaxyPayload>(`/worlds/${slug}/galaxy`),
    wikiGet<WikiRelationship[]>(`/worlds/${slug}/relationships`),
  ]);
  if (!world || !payload || !relationships) notFound();

  return (
    <WikiGalaxyView
      payload={payload}
      worldSlug={slug}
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
