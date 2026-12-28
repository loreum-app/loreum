import type { Metadata } from "next";
import { referenceWords } from "@/lib/article-outline";
import { notFound } from "next/navigation";
import { type WikiOverview, type WikiWorkArticle } from "@loreum/types";
import { wikiGet, worldPath } from "@/lib/wiki-api";
import { StoryWork, StoryWorkFacts } from "@/components/storyboard/story-view";
import { WikiPageHeader } from "@/components/wiki/parts";
import { RichText } from "@/components/wiki/rich-text";
import { wikiStorySurface } from "@/components/wiki/story-surface";
import { decodeRouteParams } from "@/lib/route-params";

type Props = { params: Promise<{ slug: string; workSlug: string }> };

async function load(slug: string, workSlug: string) {
  return Promise.all([
    wikiGet<WikiOverview>(`/worlds/${slug}`),
    wikiGet<WikiWorkArticle>(`/worlds/${slug}/works/${workSlug}`),
  ]);
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, workSlug } = decodeRouteParams(await params);
  const [world, work] = await load(slug, workSlug);
  if (!world || !work) return {};
  const description = work.synopsis
    ? referenceWords(work.synopsis)
    : `${work.title}, set in ${world.name}.`;
  return {
    title: work.title,
    description,
    openGraph: {
      title: `${work.title} · ${world.name}`,
      description,
      type: "article",
    },
  };
}

export default async function WorkPage({ params }: Props) {
  const { slug, workSlug } = decodeRouteParams(await params);
  const [world, work] = await load(slug, workSlug);
  if (!world || !work) notFound();

  return (
    <>
      <WikiPageHeader
        trail={[
          { label: world.name, href: worldPath(slug) },
          { label: "Storyboard", href: worldPath(slug, "/storyboard") },
          { label: work.title },
        ]}
        title={work.title}
        lede={
          work.synopsis && <RichText worldSlug={slug}>{work.synopsis}</RichText>
        }
      >
        <StoryWorkFacts work={work} />
      </WikiPageHeader>

      <StoryWork work={work} surface={wikiStorySurface(slug)} />
    </>
  );
}
