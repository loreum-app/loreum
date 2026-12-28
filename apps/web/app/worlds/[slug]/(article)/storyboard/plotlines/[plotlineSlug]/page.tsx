import type { Metadata } from "next";
import { referenceWords } from "@/lib/article-outline";
import { RichText } from "@/components/wiki/rich-text";
import { notFound } from "next/navigation";
import { type WikiOverview, type WikiPlotlineArticle } from "@loreum/types";
import { wikiGet, worldPath } from "@/lib/wiki-api";
import { StoryPlotline } from "@/components/storyboard/story-view";
import { WikiPageHeader } from "@/components/wiki/parts";
import { wikiStorySurface } from "@/components/wiki/story-surface";
import { decodeRouteParams } from "@/lib/route-params";

type Props = { params: Promise<{ slug: string; plotlineSlug: string }> };

async function load(slug: string, plotlineSlug: string) {
  return Promise.all([
    wikiGet<WikiOverview>(`/worlds/${slug}`),
    wikiGet<WikiPlotlineArticle>(`/worlds/${slug}/plotlines/${plotlineSlug}`),
  ]);
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, plotlineSlug } = decodeRouteParams(await params);
  const [world, plotline] = await load(slug, plotlineSlug);
  if (!world || !plotline) return {};
  const description = plotline.description
    ? referenceWords(plotline.description)
    : `${plotline.name}, a plotline in ${world.name}.`;
  return {
    title: plotline.name,
    description,
    openGraph: {
      title: `${plotline.name} · ${world.name}`,
      description,
      type: "article",
    },
  };
}

export default async function PlotlinePage({ params }: Props) {
  const { slug, plotlineSlug } = decodeRouteParams(await params);
  const [world, plotline] = await load(slug, plotlineSlug);
  if (!world || !plotline) notFound();

  const storyboard = worldPath(slug, "/storyboard");

  return (
    <>
      <WikiPageHeader
        trail={[
          { label: world.name, href: worldPath(slug) },
          { label: "Storyboard", href: storyboard },
          { label: plotline.name },
        ]}
        title={plotline.name}
        lede={
          plotline.description && (
            <RichText worldSlug={slug}>{plotline.description}</RichText>
          )
        }
      >
        <p className="eyebrow mt-4 text-muted-foreground">Plotline</p>
        {plotline.thematicStatement && (
          <p className="mt-4 max-w-3xl border-l-2 border-signal/60 pl-3 italic text-muted-foreground">
            {plotline.thematicStatement}
          </p>
        )}
      </WikiPageHeader>

      <StoryPlotline plotline={plotline} surface={wikiStorySurface(slug)} />
    </>
  );
}
