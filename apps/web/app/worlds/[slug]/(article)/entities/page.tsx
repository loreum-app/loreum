import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { WikiEntityListItem, WikiOverview, WikiTag } from "@loreum/types";
import { cn } from "@/lib/utils";
import { wikiGet, wikiGetForVisitor } from "@/lib/wiki-api";
import {
  EntityRow,
  OtherNameRow,
  builtInTypeColors,
  WikiPageHeader,
  WikiSection,
} from "@/components/wiki/parts";
import { decodeRouteParams } from "@/lib/route-params";
import { nameEntries, type NameEntry } from "@/lib/entity-names";

/**
 * Sorting and filtering come from the query string, so this page renders per
 * request. The world is cached and shared (see WIKI_REVALIDATE_SECONDS); the
 * filtered list is fetched for the visitor, whose query string decides it.
 */
export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;
type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<SearchParams>;
};

function one(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

async function load(slug: string, searchParams: SearchParams) {
  const type = one(searchParams.type);
  const itemType = one(searchParams.itemType);
  const query = new URLSearchParams();
  if (type) query.set("type", type);
  if (itemType) query.set("itemType", itemType);

  const [world, entities] = await Promise.all([
    wikiGet<WikiOverview>(`/worlds/${slug}`),
    wikiGetForVisitor<WikiEntityListItem[]>(
      `/worlds/${slug}/entities?${query}`,
    ),
  ]);
  const nav = world?.types.find(
    (t) =>
      t.type === type &&
      (t.itemTypeSlug ?? undefined) === (itemType ?? undefined),
  );
  return {
    world,
    entities,
    type,
    itemType,
    label: nav?.label ?? "All entries",
  };
}

export async function generateMetadata({
  params,
  searchParams,
}: Props): Promise<Metadata> {
  const { slug } = decodeRouteParams(await params);
  const { world, label } = await load(slug, await searchParams);
  if (!world) return {};
  return {
    title: label,
    description: `${label} in the ${world.name} wiki.`,
  };
}

export default async function EntityListPage({ params, searchParams }: Props) {
  const { slug } = decodeRouteParams(await params);
  const raw = await searchParams;
  const { world, entities, type, itemType, label } = await load(slug, raw);
  if (!world || !entities) notFound();
  const typeColors = builtInTypeColors(world.types);

  const sort = one(raw.sort) === "updated" ? "updated" : "name";
  const tagFilter = one(raw.tag);

  const tags = new Map<string, WikiTag>();
  for (const entity of entities) {
    for (const { tag } of entity.entityTags) tags.set(tag.id, tag);
  }

  const visible = entities
    .filter(
      (entity) =>
        !tagFilter ||
        entity.entityTags.some(({ tag }) => tag.name === tagFilter),
    )
    .sort((a, b) =>
      sort === "updated"
        ? b.updatedAt.localeCompare(a.updatedAt)
        : a.name.localeCompare(b.name),
    );

  const hrefWith = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams();
    if (type) next.set("type", type);
    if (itemType) next.set("itemType", itemType);
    if (sort === "updated") next.set("sort", "updated");
    if (tagFilter) next.set("tag", tagFilter);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) next.delete(key);
      else next.set(key, value);
    }
    return `/worlds/${slug}/entities?${next}`;
  };

  // Alphabetical sort gets one section per initial, which "On this page"
  // turns into an A to Z index. Each other name gets an entry under its own
  // initial that leads to its entity.
  type Entry = NameEntry<WikiEntityListItem>;
  const groups: [string, Entry[]][] =
    sort === "name"
      ? Object.entries(
          nameEntries(visible).reduce<Record<string, Entry[]>>((acc, entry) => {
            const initial = /[a-z]/i.test(entry.name[0] ?? "")
              ? entry.name[0]!.toUpperCase()
              : "#";
            (acc[initial] ??= []).push(entry);
            return acc;
          }, {}),
        )
      : [
          [
            "Recently updated",
            visible.map((entity): Entry => ({
              kind: "main",
              key: entity.id,
              name: entity.name,
              entity,
            })),
          ],
        ];

  const chip = (active: boolean) =>
    cn(
      "rounded-full border px-3 py-1 text-xs transition-colors",
      active
        ? "border-signal/70 bg-signal/10 text-foreground"
        : "text-muted-foreground hover:border-foreground/30 hover:text-foreground",
    );

  return (
    <>
      <WikiPageHeader
        trail={[{ label: world.name, href: `/worlds/${slug}` }, { label }]}
        title={label}
        lede={`${visible.length} ${visible.length === 1 ? "entry" : "entries"}${tagFilter ? ` tagged ${tagFilter}` : ""}.`}
      >
        <div className="mt-6 flex flex-wrap items-center gap-2">
          <span className="eyebrow mr-1 text-muted-foreground">Sort</span>
          <Link
            href={hrefWith({ sort: null })}
            className={chip(sort === "name")}
          >
            Name
          </Link>
          <Link
            href={hrefWith({ sort: "updated" })}
            className={chip(sort === "updated")}
          >
            Recently updated
          </Link>
          {tags.size > 0 && (
            <>
              <span className="eyebrow ml-3 mr-1 text-muted-foreground">
                Tag
              </span>
              <Link href={hrefWith({ tag: null })} className={chip(!tagFilter)}>
                Any
              </Link>
              {[...tags.values()]
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((tag) => (
                  <Link
                    key={tag.id}
                    href={hrefWith({ tag: tag.name })}
                    className={chip(tagFilter === tag.name)}
                  >
                    {tag.name}
                  </Link>
                ))}
            </>
          )}
        </div>
      </WikiPageHeader>

      {visible.length === 0 ? (
        <p className="py-10 text-muted-foreground">No entries match.</p>
      ) : (
        groups.map(([heading, members]) => (
          <WikiSection
            key={heading}
            id={
              heading === "#"
                ? "other"
                : heading.toLowerCase().replace(/\s+/g, "-")
            }
            title={heading}
            className="py-6"
          >
            <ul className="divide-y">
              {members.map((entry) =>
                entry.kind === "main" ? (
                  <EntityRow
                    key={entry.key}
                    worldSlug={slug}
                    entity={entry.entity}
                    typeColors={typeColors}
                  />
                ) : (
                  <OtherNameRow
                    key={entry.key}
                    worldSlug={slug}
                    name={entry.name}
                    entity={entry.entity}
                    typeColors={typeColors}
                  />
                ),
              )}
            </ul>
          </WikiSection>
        ))
      )}
    </>
  );
}
