import type { Metadata } from "next";
import { RichText } from "@/components/wiki/rich-text";
import { notFound } from "next/navigation";
import {
  WORK_FORMAT_RULES,
  type WikiOverview,
  type WikiStoryboard,
} from "@loreum/types";
import Link from "next/link";
import {
  chapterPath,
  plotPointPath,
  plotlinePath,
  scenePath,
  wikiGet,
  workPath,
} from "@/lib/wiki-api";
import { EntityLink } from "@/components/wiki/entity-link";
import { WikiPageHeader, WikiSection } from "@/components/wiki/parts";
import { decodeRouteParams } from "@/lib/route-params";

type Props = { params: Promise<{ slug: string }> };

const STATUS: Record<string, string> = {
  concept: "Concept",
  outlining: "Outlining",
  drafting: "Drafting",
  revision: "In revision",
  complete: "Complete",
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = decodeRouteParams(await params);
  const world = await wikiGet<WikiOverview>(`/worlds/${slug}`);
  if (!world) return {};
  return {
    title: "Storyboard",
    description: `Plotlines and works set in ${world.name}.`,
  };
}

const linkClass = "underline decoration-signal/60 underline-offset-[3px]";

export default async function StoryboardPage({ params }: Props) {
  const { slug } = decodeRouteParams(await params);
  const [world, storyboard] = await Promise.all([
    wikiGet<WikiOverview>(`/worlds/${slug}`),
    wikiGet<WikiStoryboard>(`/worlds/${slug}/storyboard`),
  ]);
  if (!world || !storyboard) notFound();
  const { plotlines, works } = storyboard;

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

      {plotlines.length === 0 && works.length === 0 && (
        <p className="py-10 text-muted-foreground">
          No plotlines or works yet.
        </p>
      )}

      {plotlines.length > 0 && (
        <WikiSection
          id="plotlines"
          title="Plotlines"
          meta={`${plotlines.length}`}
        >
          <div className="space-y-10">
            {plotlines.map((plotline) => (
              <article
                key={plotline.id}
                id={`plotline-${plotline.slug}`}
                className="scroll-mt-28"
              >
                <h3 className="text-lg tracking-[-0.02em]">
                  <Link
                    href={plotlinePath(slug, plotline.slug)}
                    className={linkClass}
                  >
                    {plotline.name}
                  </Link>
                </h3>
                {plotline.thematicStatement && (
                  <p className="mt-1 border-l-2 border-signal/60 pl-3 text-sm italic text-muted-foreground">
                    {plotline.thematicStatement}
                  </p>
                )}
                {plotline.description && (
                  <RichText
                    worldSlug={slug}
                    className="mt-2 max-w-3xl text-sm leading-relaxed text-muted-foreground"
                  >
                    {plotline.description}
                  </RichText>
                )}
                {plotline.plotPoints.length > 0 && (
                  <ol className="mt-4 divide-y rounded-xl border">
                    {plotline.plotPoints.map((point) => (
                      <li key={point.id} className="flex gap-4 p-4">
                        <span className="font-mono text-xs tabular-nums text-muted-foreground">
                          {String(point.sequenceNumber).padStart(2, "0")}
                        </span>
                        <div className="min-w-0 text-sm">
                          <p className="font-medium">
                            <Link
                              href={plotPointPath(
                                slug,
                                plotline.slug,
                                point.id,
                              )}
                              className={linkClass}
                            >
                              {point.title}
                            </Link>
                            {point.label && point.label !== point.title && (
                              <span className="ml-2 text-xs font-normal text-muted-foreground">
                                {point.label}
                              </span>
                            )}
                          </p>
                          {point.description && (
                            <RichText
                              worldSlug={slug}
                              className="mt-1 leading-relaxed text-muted-foreground"
                            >
                              {point.description}
                            </RichText>
                          )}
                          {point.entities.length > 0 && (
                            <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
                              {point.entities.map(({ entity }) => (
                                <EntityLink
                                  key={entity.id}
                                  slug={entity.slug}
                                  className={linkClass}
                                >
                                  {entity.name}
                                </EntityLink>
                              ))}
                            </p>
                          )}
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </article>
            ))}
          </div>
        </WikiSection>
      )}

      {works.length > 0 && (
        <WikiSection id="works" title="Works" meta={`${works.length}`}>
          <div className="space-y-10">
            {works.map((work) => (
              <article
                key={work.id}
                id={`work-${work.slug}`}
                className="scroll-mt-28"
              >
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <h3 className="text-lg tracking-[-0.02em]">
                    <Link
                      href={workPath(slug, work.slug)}
                      className={linkClass}
                    >
                      {work.title}
                    </Link>
                  </h3>
                  <span className="eyebrow text-muted-foreground">
                    {STATUS[work.status] ?? work.status}
                  </span>
                </div>
                {work.synopsis && (
                  <p className="mt-2 max-w-3xl text-sm leading-relaxed text-muted-foreground">
                    {work.synopsis}
                  </p>
                )}
                {work.chapters.length > 0 && (
                  <ol className="mt-4 space-y-4">
                    {work.chapters.map((chapter) => (
                      <li key={chapter.id} className="rounded-xl border">
                        <p className="border-b px-4 py-2.5 text-sm font-medium">
                          <Link
                            href={chapterPath(
                              slug,
                              work.slug,
                              chapter.sequenceNumber,
                            )}
                            className="hover:underline"
                          >
                            <span className="mr-2 font-mono text-xs text-muted-foreground">
                              {WORK_FORMAT_RULES[work.format].part}{" "}
                              {chapter.sequenceNumber}
                            </span>
                            {chapter.title}
                          </Link>
                        </p>
                        {chapter.scenes.length > 0 && (
                          <ol className="divide-y">
                            {chapter.scenes.map((scene) => (
                              <li
                                key={scene.id}
                                className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-4 py-2.5 text-sm"
                              >
                                <span className="min-w-0 flex-1">
                                  <Link
                                    href={scenePath(slug, work.slug, scene.id)}
                                    className={linkClass}
                                  >
                                    {scene.title ??
                                      `Scene ${scene.sequenceNumber}`}
                                  </Link>
                                </span>
                                {scene.characters.length > 0 && (
                                  <span className="text-xs text-muted-foreground">
                                    POV{" "}
                                    {scene.characters.map(({ entity }, i) => (
                                      <span key={entity.id}>
                                        {i > 0 && ", "}
                                        <EntityLink
                                          slug={entity.slug}
                                          className={linkClass}
                                        >
                                          {entity.name}
                                        </EntityLink>
                                      </span>
                                    ))}
                                  </span>
                                )}
                                {scene.locations.length > 0 && (
                                  <span className="text-xs text-muted-foreground">
                                    at{" "}
                                    {scene.locations.map((location, i) => (
                                      <span key={location.id}>
                                        {i > 0 && ", "}
                                        <EntityLink
                                          slug={location.slug}
                                          className={linkClass}
                                        >
                                          {location.name}
                                        </EntityLink>
                                      </span>
                                    ))}
                                  </span>
                                )}
                              </li>
                            ))}
                          </ol>
                        )}
                      </li>
                    ))}
                  </ol>
                )}
              </article>
            ))}
          </div>
        </WikiSection>
      )}
    </>
  );
}
