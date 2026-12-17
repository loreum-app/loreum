import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { MapSummary, WikiOverview } from "@loreum/types";
import { wikiGet } from "@/lib/wiki-api";
import { WikiPageHeader } from "@/components/wiki/parts";
import { MapTileGrid } from "@/components/maps/map-tile-grid";
import { decodeRouteParams } from "@/lib/route-params";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = decodeRouteParams(await params);
  const world = await wikiGet<WikiOverview>(`/worlds/${slug}`);
  if (!world) return {};
  return {
    title: "Maps",
    description: `Maps of ${world.name} and the story set on them.`,
  };
}

export default async function MapsListPage({ params }: Props) {
  const { slug } = decodeRouteParams(await params);
  const [world, maps] = await Promise.all([
    wikiGet<WikiOverview>(`/worlds/${slug}`),
    wikiGet<MapSummary[]>(`/worlds/${slug}/maps`),
  ]);
  if (!world || !maps) notFound();

  return (
    <>
      <WikiPageHeader
        trail={[
          { label: world.name, href: `/worlds/${slug}` },
          { label: "Maps" },
        ]}
        title="Maps"
        lede={`${maps.length} ${maps.length === 1 ? "map" : "maps"} of ${world.name}, with the places, events, and travels set on them.`}
      />
      {maps.length === 0 ? (
        <p className="py-10 text-muted-foreground">No maps yet.</p>
      ) : (
        <div className="py-6">
          <MapTileGrid
            maps={maps}
            href={(map) =>
              `/worlds/${slug}/maps/${encodeURIComponent(map.slug)}`
            }
          />
        </div>
      )}
    </>
  );
}
