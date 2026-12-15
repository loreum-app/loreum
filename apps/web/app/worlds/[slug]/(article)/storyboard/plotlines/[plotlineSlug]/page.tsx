import type { Metadata } from "next";
import { referenceWords } from "@/lib/article-outline";
import { RichText } from "@/components/wiki/rich-text";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { WikiOverview, WikiPlotlineArticle } from "@loreum/types";
import { plotlinePath, scenePath, wikiGet, worldPath } from "@/lib/wiki-api";
import { EntityLink } from "@/components/wiki/entity-link";
import { EntityThumb } from "@/components/wiki/entity-image";
import { WikiPageHeader, WikiSection } from "@/components/wiki/parts";
import { decodeRouteParams } from "@/lib/route-params";

/** Rendered on first visit and then served from cache (see WIKI_REVALIDATE_SECONDS). */
export function generateStaticParams() {
  return [];
}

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

const linkClass =
  "underline decoration-signal/60 decoration-[1.5px] underline-offset-[3px] hover:decoration-signal";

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

      <WikiSection
        id="plot-points"
        title="Plot points"
        meta={`${plotline.plotPoints.length}`}
      >
        {plotline.plotPoints.length === 0 ? (
          <p className="text-muted-foreground">No plot points yet.</p>
        ) : (
          <ol className="divide-y rounded-xl border">
            {plotline.plotPoints.map((point) => (
              <li key={point.id} className="flex gap-4 p-5">
                <span className="font-mono text-xs tabular-nums text-muted-foreground">
                  {String(point.sequenceNumber).padStart(2, "0")}
                </span>
                <div className="min-w-0 flex-1">
                  <h3
                    id={`point-${point.id}`}
                    className="scroll-mt-28 text-base tracking-[-0.02em]"
                  >
                    {point.title}
                  </h3>
                  {point.label && (
                    <p className="eyebrow mt-1 text-muted-foreground">
                      {point.label}
                    </p>
                  )}
                  {point.description && (
                    <RichText
                      worldSlug={slug}
                      className="mt-2 max-w-3xl leading-relaxed text-muted-foreground"
                    >
                      {point.description}
                    </RichText>
                  )}
                  {point.entities.length > 0 && (
                    <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-sm">
                      {point.entities.map(({ entity }) => (
                        <li key={entity.id} className="flex items-center gap-2">
                          <EntityThumb
                            imageUrl={entity.imageUrl}
                            imageCrop={entity.imageCrop}
                            type={entity.type}
                            size="xs"
                          />
                          <EntityLink slug={entity.slug} className={linkClass}>
                            {entity.name}
                          </EntityLink>
                        </li>
                      ))}
                    </ul>
                  )}
                  {(point.location || point.scene || point.timelineEvent) && (
                    <dl className="mt-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
                      {point.location && (
                        <>
                          <dt className="text-muted-foreground">Where</dt>
                          <dd>
                            <EntityLink
                              slug={point.location.slug}
                              className={linkClass}
                            >
                              {point.location.name}
                            </EntityLink>
                          </dd>
                        </>
                      )}
                      {point.scene && (
                        <>
                          <dt className="text-muted-foreground">Scene</dt>
                          <dd>
                            <Link
                              href={scenePath(
                                slug,
                                point.scene.chapter.work.slug,
                                point.scene.id,
                              )}
                              className={linkClass}
                            >
                              {point.scene.title ??
                                `Scene ${point.scene.sequenceNumber}`}
                            </Link>
                            <span className="text-muted-foreground">
                              {" "}
                              in {point.scene.chapter.work.title}, chapter{" "}
                              {point.scene.chapter.sequenceNumber}
                            </span>
                          </dd>
                        </>
                      )}
                      {point.timelineEvent && (
                        <>
                          <dt className="text-muted-foreground">When</dt>
                          <dd>
                            <Link
                              href={worldPath(
                                slug,
                                `/timeline#event-${point.timelineEvent.id}`,
                              )}
                              className={linkClass}
                            >
                              {point.timelineEvent.name}
                            </Link>
                            <span className="text-muted-foreground">
                              {" "}
                              ({point.timelineEvent.date})
                            </span>
                          </dd>
                        </>
                      )}
                    </dl>
                  )}
                </div>
              </li>
            ))}
          </ol>
        )}
      </WikiSection>

      {(plotline.parentPlotline || plotline.childPlotlines.length > 0) && (
        <WikiSection id="related-plotlines" title="Related plotlines">
          <ul className="divide-y">
            {plotline.parentPlotline && (
              <li className="flex items-baseline gap-3 py-2.5 text-sm">
                <span className="w-24 shrink-0 text-muted-foreground">
                  Part of
                </span>
                <Link
                  href={plotlinePath(slug, plotline.parentPlotline.slug)}
                  className={`font-medium ${linkClass}`}
                >
                  {plotline.parentPlotline.name}
                </Link>
              </li>
            )}
            {plotline.childPlotlines.map((child) => (
              <li
                key={child.slug}
                className="flex items-baseline gap-3 py-2.5 text-sm"
              >
                <span className="w-24 shrink-0 text-muted-foreground">
                  Subplot
                </span>
                <Link
                  href={plotlinePath(slug, child.slug)}
                  className={`font-medium ${linkClass}`}
                >
                  {child.name}
                </Link>
              </li>
            ))}
          </ul>
        </WikiSection>
      )}
    </>
  );
}
