import Link from "next/link";
import { notFound } from "next/navigation";
import type {
  WikiEntityListItem,
  WikiLoreListItem,
  WikiOverview,
} from "@loreum/types";
import { wikiGet } from "@/lib/wiki-api";
import {
  EntityRow,
  builtInTypeColors,
  WikiPageHeader,
  WikiSection,
} from "@/components/wiki/parts";
import { headingId } from "@/components/wiki/rich-text";
import { WorldByline } from "@/components/world-byline";
import { decodeRouteParams } from "@/lib/route-params";

const PREVIEW_ROWS = 6;

type Params = { params: Promise<{ slug: string }> };

export default async function WorldOverviewPage({ params }: Params) {
  const { slug } = decodeRouteParams(await params);
  const [world, entities, lore] = await Promise.all([
    wikiGet<WikiOverview>(`/worlds/${slug}`),
    wikiGet<WikiEntityListItem[]>(`/worlds/${slug}/entities`),
    wikiGet<WikiLoreListItem[]>(`/worlds/${slug}/lore`),
  ]);
  if (!world || !entities || !lore) notFound();
  const typeColors = builtInTypeColors(world.types);

  const base = `/worlds/${slug}`;
  const stats = [
    ...world.types
      .filter((type) => type.count > 0)
      .map((type) => {
        const query = new URLSearchParams({ type: type.type });
        if (type.itemTypeSlug) query.set("itemType", type.itemTypeSlug);
        return {
          label: type.label,
          count: type.count,
          href: `${base}/entities?${query}`,
        };
      }),
    {
      label: "Relationships",
      count: world.counts.relationships,
      href: `${base}/relationships`,
    },
    { label: "Events", count: world.counts.events, href: `${base}/timeline` },
    { label: "Lore articles", count: world.counts.lore, href: `${base}/lore` },
  ].filter((stat) => stat.count > 0);

  const groups = world.types
    .filter((type) => type.count > 0)
    .map((type) => {
      const members = entities.filter((entity) => {
        if (entity.type !== type.type) return false;
        if (type.type !== "ITEM") return true;
        const itemTypeSlug = entity.item?.itemType?.slug ?? "none";
        return itemTypeSlug === type.itemTypeSlug;
      });
      const query = new URLSearchParams({ type: type.type });
      if (type.itemTypeSlug) query.set("itemType", type.itemTypeSlug);
      return { ...type, members, href: `${base}/entities?${query}` };
    });

  return (
    <>
      <WikiPageHeader
        trail={[{ label: "Worlds", href: "/worlds" }, { label: world.name }]}
        title={world.name}
        lede={world.description}
      >
        <WorldByline credit={world.credit} className="mt-5" />
        {world.publicUntil && (
          <p className="mt-3 text-sm text-muted-foreground">
            This wiki covers the story up to {world.publicUntil}.
          </p>
        )}
        {stats.length > 0 && (
          <ul className="mt-8 grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-3 lg:grid-cols-4">
            {stats.map((stat) => (
              <li key={stat.label} className="bg-card">
                <Link
                  href={stat.href}
                  className="block p-4 transition-colors hover:bg-muted/50"
                >
                  <span className="block font-display text-2xl font-semibold tabular-nums tracking-[-0.03em]">
                    {stat.count}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {stat.label}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </WikiPageHeader>

      {groups.length === 0 && lore.length === 0 && (
        <p className="py-10 text-muted-foreground">
          This world has no entries yet.
        </p>
      )}

      {groups.map((group) => (
        <WikiSection
          key={group.href}
          id={headingId(group.label)}
          title={group.label}
          meta={
            group.members.length > PREVIEW_ROWS ? (
              <Link
                href={group.href}
                className="font-medium text-foreground underline decoration-signal decoration-2 underline-offset-4"
              >
                All {group.members.length}
              </Link>
            ) : undefined
          }
        >
          <ul className="divide-y">
            {group.members.slice(0, PREVIEW_ROWS).map((entity) => (
              <EntityRow
                key={entity.id}
                worldSlug={slug}
                entity={entity}
                typeColors={typeColors}
              />
            ))}
          </ul>
        </WikiSection>
      ))}

      {lore.length > 0 && (
        <WikiSection
          id="lore"
          title="Lore"
          meta={
            lore.length > PREVIEW_ROWS ? (
              <Link
                href={`${base}/lore`}
                className="font-medium text-foreground underline decoration-signal decoration-2 underline-offset-4"
              >
                All {lore.length}
              </Link>
            ) : undefined
          }
        >
          <ul className="divide-y">
            {lore.slice(0, PREVIEW_ROWS).map((article) => (
              <li key={article.id}>
                <Link
                  href={`${base}/lore/${article.slug}`}
                  className="group block py-3.5"
                >
                  <p className="font-medium group-hover:underline group-hover:decoration-signal group-hover:underline-offset-4">
                    {article.title}
                  </p>
                  {article.excerpt && (
                    <p className="mt-0.5 line-clamp-1 text-sm text-muted-foreground">
                      {article.excerpt}
                    </p>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </WikiSection>
      )}
    </>
  );
}
