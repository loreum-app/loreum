import { ageText } from "@loreum/references";
import Link from "next/link";
import {
  partNouns,
  WORK_FORMAT_RULES,
  type WikiEntityRef,
  type WikiPlotlineArticle,
  type WikiStoryboard,
  type WikiWorkArticle,
} from "@loreum/types";
import { EntityThumb } from "@/components/wiki/entity-image";
import { WikiSection } from "@/components/wiki/parts";

/*
 * What a storyboard page shows, for the public wiki and for the workspace of
 * a world whose players or readers may open the storyboard. The two differ
 * only in where their links lead and what draws their texts.
 */
export interface StorySurface {
  /** Draws a text with its [[links]]. */
  text: (
    markdown: string,
    options?: { className?: string; idPrefix?: string },
  ) => React.ReactNode;
  entity: (
    entity: Pick<WikiEntityRef, "slug" | "type">,
    label: React.ReactNode,
    className: string,
  ) => React.ReactNode;
  plotline: (plotlineSlug: string) => string;
  plotPoint: (plotlineSlug: string, plotPointId: string) => string;
  work: (workSlug: string) => string;
  chapter: (workSlug: string, chapterNumber: number) => string;
  scene: (workSlug: string, sceneId: string) => string;
  event: (eventId: string) => string;
}

const STATUS: Record<string, string> = {
  concept: "Concept",
  outlining: "Outlining",
  drafting: "Drafting",
  revision: "In revision",
  complete: "Complete",
};

const linkClass =
  "underline decoration-signal/60 decoration-[1.5px] underline-offset-[3px] hover:decoration-signal";

function StoryEntity({
  surface,
  entity,
  children,
}: {
  surface: StorySurface;
  entity: Pick<WikiEntityRef, "slug" | "type">;
  children: React.ReactNode;
}) {
  return surface.entity(entity, children, linkClass);
}

/** Every plotline with its plot points, and every work with its scenes. */
export function StoryOverview({
  storyboard: { plotlines, works },
  surface,
}: {
  storyboard: WikiStoryboard;
  surface: StorySurface;
}) {
  return (
    <>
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
                    href={surface.plotline(plotline.slug)}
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
                {plotline.description &&
                  surface.text(plotline.description, {
                    className:
                      "mt-2 max-w-3xl text-sm leading-relaxed text-muted-foreground",
                  })}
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
                              href={surface.plotPoint(plotline.slug, point.id)}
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
                          {point.description &&
                            surface.text(point.description, {
                              className:
                                "mt-1 leading-relaxed text-muted-foreground",
                            })}
                          {point.entities.length > 0 && (
                            <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
                              {point.entities.map(({ entity }) => (
                                <StoryEntity
                                  key={entity.id}
                                  surface={surface}
                                  entity={entity}
                                >
                                  {entity.name}
                                </StoryEntity>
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
                    <Link href={surface.work(work.slug)} className={linkClass}>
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
                            href={surface.chapter(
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
                                    href={surface.scene(work.slug, scene.id)}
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
                                        <StoryEntity
                                          surface={surface}
                                          entity={entity}
                                        >
                                          {entity.name}
                                        </StoryEntity>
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
                                        <StoryEntity
                                          surface={surface}
                                          entity={location}
                                        >
                                          {location.name}
                                        </StoryEntity>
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

/** A plotline's plot points, and the plotlines around it. */
export function StoryPlotline({
  plotline,
  surface,
}: {
  plotline: WikiPlotlineArticle;
  surface: StorySurface;
}) {
  return (
    <>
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
                  {point.label && point.label !== point.title && (
                    <p className="eyebrow mt-1 text-muted-foreground">
                      {point.label}
                    </p>
                  )}
                  {point.description &&
                    surface.text(point.description, {
                      className:
                        "mt-2 max-w-3xl leading-relaxed text-muted-foreground",
                    })}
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
                          <StoryEntity surface={surface} entity={entity}>
                            {entity.name}
                          </StoryEntity>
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
                            <StoryEntity
                              surface={surface}
                              entity={point.location}
                            >
                              {point.location.name}
                            </StoryEntity>
                          </dd>
                        </>
                      )}
                      {point.scene && (
                        <>
                          <dt className="text-muted-foreground">Scene</dt>
                          <dd>
                            <Link
                              href={surface.scene(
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
                              in {point.scene.chapter.work.title},{" "}
                              {partNouns(point.scene.chapter.work.format).one}{" "}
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
                              href={surface.event(point.timelineEvent.id)}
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
                  href={surface.plotline(plotline.parentPlotline.slug)}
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
                  href={surface.plotline(child.slug)}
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

/** The chapters whose text the work publishes; none when it doesn't. */
function publishedChapters(work: WikiWorkArticle) {
  // Prose is only in the response when the author published the manuscript.
  return work.publishManuscript
    ? work.chapters
        .map((chapter) => ({
          ...chapter,
          scenes: chapter.scenes.filter((scene) => scene.content?.trim()),
        }))
        .filter((chapter) => chapter.scenes.length > 0)
    : [];
}

/** The line of facts under a work's title. */
export function StoryWorkFacts({ work }: { work: WikiWorkArticle }) {
  const { label: formatLabel } = WORK_FORMAT_RULES[work.format];
  const nouns = partNouns(work.format);
  const sceneCount = work.chapters.reduce(
    (total, chapter) => total + chapter.scenes.length,
    0,
  );
  return (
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
      {publishedChapters(work).length > 0 && (
        <a href="#manuscript" className={linkClass}>
          Read the manuscript
        </a>
      )}
    </p>
  );
}

/** A work's chapters and scenes, and its text once it is published. */
export function StoryWork({
  work,
  surface,
}: {
  work: WikiWorkArticle;
  surface: StorySurface;
}) {
  const { part } = WORK_FORMAT_RULES[work.format];
  const nouns = partNouns(work.format);
  const manuscript = publishedChapters(work);
  const manuscriptWords = manuscript.reduce(
    (total, chapter) =>
      total +
      chapter.scenes.reduce((sum, scene) => sum + (scene.wordCount ?? 0), 0),
    0,
  );

  return (
    <>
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
                      {scene.description &&
                        surface.text(scene.description, {
                          className:
                            "mt-2 max-w-3xl leading-relaxed text-muted-foreground",
                        })}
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
                                  <StoryEntity
                                    surface={surface}
                                    entity={entity}
                                  >
                                    {entity.displayName ?? entity.name}
                                  </StoryEntity>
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
                            <dt className="text-muted-foreground">
                              {pov.length > 0 ? "Also here" : "Characters"}
                            </dt>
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
                                  <StoryEntity
                                    surface={surface}
                                    entity={entity}
                                  >
                                    {entity.displayName ?? entity.name}
                                  </StoryEntity>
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
                                <StoryEntity
                                  key={location.id}
                                  surface={surface}
                                  entity={location}
                                >
                                  {location.name}
                                </StoryEntity>
                              ))}
                            </dd>
                          </>
                        )}
                        {scene.timelineEvent && (
                          <>
                            <dt className="text-muted-foreground">When</dt>
                            <dd>
                              <Link
                                href={surface.event(scene.timelineEvent.id)}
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
                                  href={surface.plotline(plotline.slug)}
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
                    {surface.text(scene.content!, {
                      idPrefix: `manuscript-${scene.id}`,
                    })}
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
