import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { MapView, WikiOverview } from "@loreum/types";
import { wikiGet } from "@/lib/wiki-api";
import { WikiMapView } from "@/components/maps/wiki-map-view";
import { decodeRouteParams } from "@/lib/route-params";

type Props = { params: Promise<{ slug: string; mapSlug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, mapSlug } = decodeRouteParams(await params);
  const [world, view] = await Promise.all([
    wikiGet<WikiOverview>(`/worlds/${slug}`),
    wikiGet<MapView>(`/worlds/${slug}/maps/${encodeURIComponent(mapSlug)}`),
  ]);
  if (!world || !view) return {};
  return {
    title: view.map.name,
    description: `${view.map.name}: places, events, and travels in ${world.name}.`,
  };
}

/**
 * A public map, filling the window below the wiki bar. The API applies the
 * wiki's rules (the story cutoff, no secret status changes); the page shows
 * no editing controls.
 */
export default async function WikiMapPage({ params }: Props) {
  const { slug, mapSlug } = decodeRouteParams(await params);
  const view = await wikiGet<MapView>(
    `/worlds/${slug}/maps/${encodeURIComponent(mapSlug)}`,
  );
  if (!view) notFound();
  return <WikiMapView view={view} worldSlug={slug} />;
}
