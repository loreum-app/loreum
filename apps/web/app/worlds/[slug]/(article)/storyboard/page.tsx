import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { type WikiOverview, type WikiStoryboard } from "@loreum/types";
import { wikiGet } from "@/lib/wiki-api";
import { StoryOverview } from "@/components/storyboard/story-view";
import { WikiPageHeader } from "@/components/wiki/parts";
import { wikiStorySurface } from "@/components/wiki/story-surface";
import { decodeRouteParams } from "@/lib/route-params";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = decodeRouteParams(await params);
  const world = await wikiGet<WikiOverview>(`/worlds/${slug}`);
  if (!world) return {};
  return {
    title: "Storyboard",
    description: `Plotlines and works set in ${world.name}.`,
  };
}

export default async function StoryboardPage({ params }: Props) {
  const { slug } = decodeRouteParams(await params);
  const [world, storyboard] = await Promise.all([
    wikiGet<WikiOverview>(`/worlds/${slug}`),
    wikiGet<WikiStoryboard>(`/worlds/${slug}/storyboard`),
  ]);
  if (!world || !storyboard) notFound();

  return (
    <>
      <WikiPageHeader
        trail={[
          { label: world.name, href: `/worlds/${slug}` },
          { label: "Storyboard" },
        ]}
        title="Storyboard"
        lede="The arcs that drive the story and the works that tell it."
      />

      <StoryOverview storyboard={storyboard} surface={wikiStorySurface(slug)} />
    </>
  );
}
