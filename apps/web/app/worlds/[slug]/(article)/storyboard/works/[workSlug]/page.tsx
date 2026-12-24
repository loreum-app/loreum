import type { Metadata } from "next";
import { referenceWords } from "@/lib/article-outline";
import { ageText } from "@loreum/references";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  partNouns,
  WORK_FORMAT_RULES,
  type WikiOverview,
  type WikiWorkArticle,
} from "@loreum/types";
import { plotlinePath, wikiGet, worldPath } from "@/lib/wiki-api";
import { EntityLink } from "@/components/wiki/entity-link";
import { EntityThumb } from "@/components/wiki/entity-image";
import { WikiPageHeader, WikiSection } from "@/components/wiki/parts";
import { RichText } from "@/components/wiki/rich-text";
import { decodeRouteParams } from "@/lib/route-params";

type Props = { params: Promise<{ slug: string; workSlug: string }> };

const STATUS: Record<string, string> = {
  concept: "Concept",
  outlining: "Outlining",
  drafting: "Drafting",
  revision: "In revision",
  complete: "Complete",
};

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

const linkClass =
  "underline decoration-signal/60 decoration-[1.5px] underline-offset-[3px] hover:decoration-signal";

export default async function WorkPage({ params }: Props) {
  const { slug, workSlug } = decodeRouteParams(await params);
  const [world, work] = await load(slug, workSlug);
  if (!world || !work) notFound();

  const { label: formatLabel, part } = WORK_FORMAT_RULES[work.format];
  const nouns = partNouns(work.format);
  const sceneCount = work.chapters.reduce(
    (total, chapter) => total + chapter.scenes.length,
    0,
  );
  // Prose is only in the response when the author published the manuscript.
  const manuscript = work.publishManuscript
    ? work.chapters
        .map((chapter) => ({
          ...chapter,
          scenes: chapter.scenes.filter((scene) => scene.content?.trim()),
        }))
        .filter((chapter) => chapter.scenes.length > 0)
    : [];
  const manuscriptWords = manuscript.reduce(
    (total, chapter) =>
      total +
      chapter.scenes.reduce((sum, scene) => sum + (scene.wordCount ?? 0), 0),
    0,
  );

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
        <p className="eyebrow mt-4 flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
          <span>{formatLabel}</span>
          <span>{STATUS[work.status] ?? work.status}</span>
          <span>Release order {work.releaseOrder}</span>
          <span>Chronological order {work.chronologicalOrder}</span>
          <span>
            {work.chapters.length}{" "}
            {work.chapters.length === 1 ? nouns.one : nouns.many}, {sceneCount}{" "}
            {sceneCount === 1 ? "scene" : "scenes"}
          </span>
          {manuscript.length > 0 && (
            <a href="#manuscript" className={linkClass}>
              Read the manuscript
            </a>
          )}
        </p>
      </WikiPageHeader>

      {work.chapters.length === 0 && (
        <p className="py-10 text-muted-foreground">No {nouns.many} yet.</p>
      )}

      {work.chapters.map((chapter) => (
        <WikiSection
          key={chapter.id}
          id={`chapter-${chapter.sequenceNumber}`}
          title={`${part} ${chapter.sequenceNumber}: ${chapter.title}`}
          meta={`${chapter.scenes.length} ${chapter.scenes.length === 1 ? "scene" : "scenes"}`}
        >
          {chapter.scenes.length === 0 ? (
            <p className="text-sm text-muted-foreground">No scenes yet.</p>
          ) : (
            <ol className="divide-y rounded-xl border">
              {chapter.scenes.map((scene) => {
                const pov = scene.characters.filter((c) => c.isPov);
                const cast = scene.characters.filter((c) => !c.isPov);
                return (
                  <li key={scene.id} className="flex gap-4 p-5">
                    <span className="font-mono text-xs tabular-nums text-muted-foreground">
                      {String(scene.sequenceNumber).padStart(2, "0")}
                    </span>
                    <div className="min-w-0 flex-1">
                      <h3
                        id={`scene-${scene.id}`}
                        className="scroll-mt-28 text-base tracking-[-0.02em]"
                      >
                        {scene.title ?? `Scene ${scene.sequenceNumber}`}
                      </h3>
                      {scene.description && (
                        <RichText
                          worldSlug={slug}
                          className="mt-2 max-w-3xl leading-relaxed text-muted-foreground"
                        >
                          {scene.description}
                        </RichText>
                      )}
                      <dl className="mt-3 grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-[auto_1fr]">
                        {pov.length > 0 && (
                          <>
                            <dt className="text-muted-foreground">
                              Point of view
                            </dt>
                            <dd className="flex flex-wrap gap-x-4 gap-y-1">
                              {pov.map(({ entity }) => (
                                <span
                                  key={entity.id}
                                  className="flex items-center gap-2"
                                >
                                  <EntityThumb
                                    imageUrl={entity.imageUrl}
                                    imageCrop={entity.imageCrop}
                                    type={entity.type}
                                    size="xs"
                                  />
                                  <EntityLink
                                    slug={entity.slug}
                                    className={linkClass}
                                  >
                                    {entity.displayName ?? entity.name}
                                  </EntityLink>
                                  {entity.age && (
                                    <span className="text-muted-foreground">
                                      {ageText(entity.age)}
                                    </span>
                                  )}
                                </span>
                              ))}
                            </dd>
                          </>
                        )}
                        {cast.length > 0 && (
                          <>
                            <dt className="text-muted-foreground">Also here</dt>
                            <dd className="flex flex-wrap gap-x-4 gap-y-1">
                              {cast.map(({ entity, role }) => (
                                <span
                                  key={entity.id}
                                  className="flex items-center gap-2"
                                >
                                  <EntityThumb
                                    imageUrl={entity.imageUrl}
                                    imageCrop={entity.imageCrop}
                                    type={entity.type}
                                    size="xs"
                                  />
                                  <EntityLink
                                    slug={entity.slug}
                                    className={linkClass}
                                  >
                                    {entity.displayName ?? entity.name}
                                  </EntityLink>
                                  {entity.age && (
                                    <span className="text-muted-foreground">
                                      {ageText(entity.age)}
                                    </span>
                                  )}
                                  {role && (
                                    <span className="text-muted-foreground">
                                      {role}
                                    </span>
                                  )}
                                </span>
                              ))}
                            </dd>
                          </>
                        )}
                        {scene.locations.length > 0 && (
                          <>
                            <dt className="text-muted-foreground">Where</dt>
                            <dd className="flex flex-wrap gap-x-4 gap-y-1">
                              {scene.locations.map((location) => (
                                <EntityLink
                                  key={location.id}
                                  slug={location.slug}
                                  className={linkClass}
                                >
                                  {location.name}
                                </EntityLink>
                              ))}
                            </dd>
                          </>
                        )}
                        {scene.timelineEvent && (
                          <>
                            <dt className="text-muted-foreground">When</dt>
                            <dd>
                              <Link
                                href={worldPath(
                                  slug,
                                  `/timeline#event-${scene.timelineEvent.id}`,
                                )}
                                className={linkClass}
                              >
                                {scene.timelineEvent.name}
                              </Link>
                              <span className="text-muted-foreground">
                                {" "}
                                ({scene.timelineEvent.date})
                              </span>
                            </dd>
                          </>
                        )}
                        {scene.plotlines.length > 0 && (
                          <>
                            <dt className="text-muted-foreground">
                              {scene.plotlines.length === 1
                                ? "Plotline"
                                : "Plotlines"}
                            </dt>
                            <dd className="flex flex-wrap gap-x-4 gap-y-1">
                              {scene.plotlines.map((plotline) => (
                                <Link
                                  key={plotline.slug}
                                  href={plotlinePath(slug, plotline.slug)}
                                  className={linkClass}
                                >
                                  {plotline.name}
                                </Link>
                              ))}
                            </dd>
                          </>
                        )}
                      </dl>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </WikiSection>
      ))}

      {manuscript.length > 0 && (
        <WikiSection
          id="manuscript"
          title="Manuscript"
          meta={`${manuscriptWords.toLocaleString("en-US")} ${manuscriptWords === 1 ? "word" : "words"}`}
        >
          <div className="max-w-[72ch]">
            {manuscript.map((chapter) => (
              <section key={chapter.id} className="mb-14">
                <h3 className="mb-6 text-xl tracking-[-0.02em]">
                  {part} {chapter.sequenceNumber}: {chapter.title}
                </h3>
                {chapter.scenes.map((scene, i) => (
                  <div key={scene.id}>
                    {i > 0 && (
                      <p
                        aria-hidden
                        className="my-8 text-center tracking-[0.6em] text-muted-foreground"
                      >
                        * * *
                      </p>
                    )}
                    <RichText
                      worldSlug={slug}
                      idPrefix={`manuscript-${scene.id}`}
                    >
                      {scene.content!}
                    </RichText>
                  </div>
                ))}
              </section>
            ))}
          </div>
        </WikiSection>
      )}
    </>
  );
}
