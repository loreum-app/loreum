import type { Metadata } from "next";
import { RichText } from "@/components/wiki/rich-text";
import Link from "next/link";
import { ageText } from "@loreum/references";
import { notFound } from "next/navigation";
import type {
  WikiEra,
  WikiOverview,
  WikiTimelineEvent,
  WikiTimelineLore,
} from "@loreum/types";
import { cn } from "@/lib/utils";
import { customDateLabel } from "@/lib/timeline-dates";
import { wikiGet, worldPath } from "@/lib/wiki-api";
import { EntityLink } from "@/components/wiki/entity-link";
import { WikiPageHeader, WikiSection } from "@/components/wiki/parts";
import { decodeRouteParams } from "@/lib/route-params";

type Props = { params: Promise<{ slug: string }> };

const SIGNIFICANCE: Record<string, string> = {
  minor: "Minor",
  moderate: "Moderate",
  major: "Major",
  critical: "Critical",
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = decodeRouteParams(await params);
  const world = await wikiGet<WikiOverview>(`/worlds/${slug}`);
  if (!world) return {};
  return {
    title: "Timeline",
    description: `The history of ${world.name}, era by era.`,
  };
}

export default async function TimelinePage({ params }: Props) {
  const { slug } = decodeRouteParams(await params);
  const [world, events, eras] = await Promise.all([
    wikiGet<WikiOverview>(`/worlds/${slug}`),
    wikiGet<WikiTimelineEvent[]>(`/worlds/${slug}/timeline`),
    wikiGet<WikiEra[]>(`/worlds/${slug}/eras`),
  ]);
  if (!world || !events || !eras) notFound();

  // Custom-calendar dates are labeled from their values, so they follow the
  // world's current labels (such as "19 BBY"); other dates show as stored.
  const custom = world.calendar.mode === "custom";
  const labels = {
    timelineLabelPrefix: world.calendar.prefix,
    timelineLabelSuffix: world.calendar.suffix,
    timelineBeforeZeroPrefix: world.calendar.beforeZeroPrefix,
    timelineBeforeZeroSuffix: world.calendar.beforeZeroSuffix,
    timelineZeroSide: world.calendar.zeroSide,
  };
  const eventDates = (event: WikiTimelineEvent) => {
    const start =
      custom && event.dateValue != null
        ? customDateLabel(event.dateValue, labels)
        : event.date;
    const end =
      custom && event.endDateValue != null
        ? customDateLabel(event.endDateValue, labels)
        : event.endDate;
    return end && end !== start ? `${start} to ${end}` : start;
  };
  const eraRange = (era: WikiEra) =>
    custom
      ? era.endDate === null
        ? `From ${customDateLabel(era.startDate, labels)} · `
        : `${customDateLabel(era.startDate, labels)} to ${customDateLabel(era.endDate, labels)} · `
      : "";

  const sections = [
    ...eras.map((era) => ({
      id: `era-${era.slug}`,
      title: era.name,
      range: eraRange(era),
      description: era.description,
      loreArticles: era.loreArticles,
      color: era.color,
      events: events.filter((event) => event.era?.id === era.id),
    })),
    {
      id: "other-events",
      title: eras.length > 0 ? "Outside any era" : "Events",
      range: "",
      description: null,
      loreArticles: [],
      color: null,
      events: events.filter((event) => !event.era),
    },
  ].filter((section) => section.events.length > 0);

  return (
    <>
      <WikiPageHeader
        trail={[
          { label: world.name, href: `/worlds/${slug}` },
          { label: "Timeline" },
        ]}
        title="Timeline"
        lede={`${events.length} ${events.length === 1 ? "event" : "events"}${eras.length > 0 ? ` across ${eras.length} ${eras.length === 1 ? "era" : "eras"}` : ""}.`}
      />
      {sections.length === 0 ? (
        <p className="py-10 text-muted-foreground">No events yet.</p>
      ) : (
        sections.map((section) => (
          <WikiSection
            key={section.id}
            id={section.id}
            title={section.title}
            meta={`${section.range}${section.events.length}`}
          >
            {section.description && (
              <RichText
                worldSlug={slug}
                className="-mt-2 mb-5 max-w-3xl text-sm text-muted-foreground"
              >
                {section.description}
              </RichText>
            )}
            <LoreLinks
              slug={slug}
              articles={section.loreArticles}
              className="-mt-2 mb-5"
            />
            <ol
              className="relative space-y-6 border-l pl-6"
              style={
                section.color
                  ? {
                      borderColor: `color-mix(in oklch, ${section.color} 55%, transparent)`,
                    }
                  : undefined
              }
            >
              {section.events.map((event) => {
                const important =
                  event.significance === "major" ||
                  event.significance === "critical";
                return (
                  <li
                    key={event.id}
                    id={`event-${event.id}`}
                    className="relative scroll-mt-28"
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "absolute -left-[1.85rem] top-1.5 size-2.5 rounded-full border-2 border-background",
                        important
                          ? "bg-signal shadow-[0_0_10px_var(--signal)]"
                          : "bg-muted-foreground/60",
                      )}
                    />
                    <p className="font-mono text-xs text-muted-foreground">
                      {eventDates(event)}
                      {" · "}
                      {SIGNIFICANCE[event.significance] ?? event.significance}
                    </p>
                    <h3 className="mt-1 text-base tracking-[-0.015em]">
                      {event.name}
                    </h3>
                    {event.description && (
                      <RichText
                        worldSlug={slug}
                        className="mt-1 max-w-3xl text-sm leading-relaxed text-muted-foreground"
                      >
                        {event.description}
                      </RichText>
                    )}
                    {event.entities.length > 0 && (
                      <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-sm">
                        {event.entities.map(({ entity }) => (
                          <span key={entity.id}>
                            <EntityLink
                              slug={entity.slug}
                              className="underline decoration-signal/60 underline-offset-[3px]"
                            >
                              {entity.displayName ?? entity.name}
                            </EntityLink>
                            {entity.age && (
                              <span className="text-muted-foreground">
                                {" "}
                                ({ageText(entity.age)})
                              </span>
                            )}
                          </span>
                        ))}
                      </p>
                    )}
                    <LoreLinks
                      slug={slug}
                      articles={event.loreArticles}
                      className="mt-2"
                    />
                    {event.statusChanges.length > 0 && (
                      <ul className="mt-2 space-y-0.5 text-sm">
                        {event.statusChanges.map((change) => (
                          <li key={change.id}>
                            <EntityLink
                              slug={change.entity.slug}
                              className="underline decoration-signal/60 underline-offset-[3px]"
                            >
                              {change.entity.name}
                            </EntityLink>
                            <span className="text-muted-foreground">: </span>
                            {change.status}
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ol>
          </WikiSection>
        ))
      )}
    </>
  );
}

/** Lore articles about an event or era, as a line of links. */
function LoreLinks({
  slug,
  articles,
  className,
}: {
  slug: string;
  articles: WikiTimelineLore[];
  className?: string;
}) {
  if (articles.length === 0) return null;
  return (
    <p className={cn("flex flex-wrap gap-x-3 gap-y-1 text-sm", className)}>
      <span className="text-muted-foreground">Lore:</span>
      {articles.map((article) => (
        <Link
          key={article.id}
          href={worldPath(slug, `/lore/${article.slug}`)}
          className="underline decoration-signal/60 underline-offset-[3px]"
        >
          {article.title}
        </Link>
      ))}
    </p>
  );
}
