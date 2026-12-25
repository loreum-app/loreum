import type { Metadata } from "next";
import { referenceWords } from "@/lib/article-outline";
import { ageText } from "@loreum/references";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import {
  partNouns,
  type WikiEntityArticle,
  type WikiEntityRef,
  type WikiOverview,
  type WikiSceneRef,
} from "@loreum/types";
import {
  plotPointPath,
  plotlinePath,
  scenePath,
  wikiGet,
  workPath,
} from "@/lib/wiki-api";
import { familyTreePath, isFamilyTie } from "@/lib/family-tree/graph";
import { EntityLink } from "@/components/wiki/entity-link";
import { WikiComments } from "@/components/comments/wiki-comments";
import { EntityThumb } from "@/components/wiki/entity-image";
import { InfoboxGallery } from "@/components/wiki/infobox-gallery";
import { StatusHistory } from "@/components/wiki/status-history";
import { RichText } from "@/components/wiki/rich-text";
import { RelationshipChart } from "@/components/wiki/relationship-chart";
import {
  compareByStart,
  hasPeriod,
  OTHER_CONNECTIONS,
  sentenceParts,
  sideRows,
  type SideRow,
} from "@/components/relationships/relationship-text";
import { sizedImageUrl } from "@/lib/images";
import {
  TagList,
  TYPE_SINGULAR,
  WikiPageHeader,
  WikiSection,
  CustomFieldSheet,
  customFieldRows,
  filledSheetFields,
  type InfoboxRow,
} from "@/components/wiki/parts";
import {
  CHARACTER_ROLE_OPTIONS,
  CHARACTER_SPECIES_OPTIONS,
  LOCATION_CONDITION_OPTIONS,
  optionLabel,
} from "@/lib/entity-options";
import { decodeRouteParams } from "@/lib/route-params";
import { namePeriod } from "@/lib/entity-names";
import type { TimelineConfig } from "@/lib/timeline-dates";

type Props = { params: Promise<{ slug: string; entitySlug: string }> };

async function load(slug: string, entitySlug: string) {
  return Promise.all([
    wikiGet<WikiOverview>(`/worlds/${slug}`),
    wikiGet<WikiEntityArticle>(`/worlds/${slug}/entities/${entitySlug}`),
  ]);
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, entitySlug } = decodeRouteParams(await params);
  const [world, entity] = await load(slug, entitySlug);
  if (!world || !entity) return {};
  const name = shownName(entity);
  const description = entity.summary
    ? referenceWords(entity.summary)
    : `${name}, from the ${world.name} wiki.`;
  return {
    title: name,
    description,
    openGraph: {
      title: `${name} · ${world.name}`,
      description,
      type: "article",
      // Link previews show images up to about 1200 pixels wide.
      ...(entity.imageUrl
        ? { images: [{ url: sizedImageUrl(entity.imageUrl, 1600) }] }
        : {}),
    },
  };
}

/**
 * The name the page leads with: the one that applies at the wiki's cutoff,
 * so a later name doesn't give the story away, or the main name.
 */
function shownName(entity: WikiEntityArticle) {
  return entity.asOf?.displayName ?? entity.name;
}

function typeLabel(entity: WikiEntityArticle) {
  return entity.item?.itemType?.name ?? TYPE_SINGULAR[entity.type];
}

function sceneLabel(scene: WikiSceneRef) {
  return scene.title ?? `Scene ${scene.sequenceNumber}`;
}

function RefRow({
  entity,
  children,
}: {
  entity: WikiEntityRef;
  children?: React.ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 py-2.5">
      <EntityThumb
        imageUrl={entity.imageUrl}
        imageCrop={entity.imageCrop}
        type={entity.type}
        size="xs"
      />
      <div className="min-w-0 flex-1">
        <EntityLink
          slug={entity.slug}
          className="font-medium underline decoration-signal/60 decoration-[1.5px] underline-offset-[3px] hover:decoration-signal"
        >
          {entity.name}
        </EntityLink>
        {children}
      </div>
    </li>
  );
}

/**
 * One relationship as a sentence from this entry's side, with the other
 * entity's name linked. A membership with an end is marked as former.
 */
function RelationshipRow({
  row,
  former = false,
}: {
  row: SideRow<WikiEntityRef>;
  former?: boolean;
}) {
  const { before, name, after } = sentenceParts(row);
  return (
    <li className="flex items-center gap-3 py-2.5">
      <EntityThumb
        imageUrl={row.other.imageUrl}
        imageCrop={row.other.imageCrop}
        type={row.other.type}
        size="xs"
      />
      <div className="min-w-0 flex-1">
        <p className="text-sm">
          {before}
          <EntityLink
            slug={row.other.slug}
            className="font-medium underline decoration-signal/60 decoration-[1.5px] underline-offset-[3px] hover:decoration-signal"
          >
            {name}
          </EntityLink>
          <span className="text-muted-foreground">{after}</span>
          {former && (
            <>
              {" "}
              <span className="ml-1 rounded-full border px-2 py-px align-middle text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                Former
              </span>
            </>
          )}
        </p>
        {row.description && (
          <p className="truncate text-xs text-muted-foreground">
            {referenceWords(row.description)}
          </p>
        )}
      </div>
    </li>
  );
}

export default async function EntityArticlePage({ params }: Props) {
  const { slug, entitySlug } = decodeRouteParams(await params);
  const [world, entity] = await load(slug, entitySlug);
  if (!world || !entity) notFound();
  // The API also finds an entity by a former slug or by the slug form of one
  // of its other names; those addresses move to the current one. The
  // redirect is temporary because the address can later lead elsewhere (an
  // undone rename gives a slug back), and browsers keep permanent redirects.
  if (entity.slug !== entitySlug) {
    redirect(
      `/worlds/${encodeURIComponent(slug)}/entities/${encodeURIComponent(entity.slug)}`,
    );
  }

  const base = `/worlds/${slug}`;
  const listQuery = new URLSearchParams({ type: entity.type });
  if (entity.type === "ITEM") {
    listQuery.set("itemType", entity.item?.itemType?.slug ?? "none");
  }
  const listLabel =
    world.types.find(
      (t) =>
        t.type === entity.type &&
        (entity.type !== "ITEM" ||
          t.itemTypeSlug === (entity.item?.itemType?.slug ?? "none")),
    )?.label ?? typeLabel(entity);

  // Infobox rows: the type's built-in fields, then custom fields in display
  // order, grouped into their sections.
  const builtIn: InfoboxRow[] = [];
  const push = (label: string, value: string | null | undefined) => {
    if (value) builtIn.push({ label, value });
  };
  push("Gender", entity.character?.gender);
  // The API sends null while the world doesn't use pronouns.
  push("Pronouns", entity.character?.pronouns);
  push("Role", optionLabel(CHARACTER_ROLE_OPTIONS, entity.character?.role));
  push(
    "Species",
    optionLabel(CHARACTER_SPECIES_OPTIONS, entity.character?.species),
  );
  push("Age", entity.character?.age);
  if (entity.statuses.length > 0) {
    builtIn.push({
      label: "Status",
      value: <StatusHistory worldSlug={slug} statuses={entity.statuses} />,
    });
  }
  push("Region", entity.location?.region);
  push(
    "Condition",
    optionLabel(LOCATION_CONDITION_OPTIONS, entity.location?.condition),
  );
  push("Ideology", entity.organization?.ideology);
  push("Territory", entity.organization?.territory);
  if (entity.organization?.parentOrg) {
    builtIn.push({
      label: "Part of",
      value: (
        <EntityLink
          slug={entity.organization.parentOrg.entity.slug}
          className="underline decoration-signal/60 underline-offset-2"
        >
          {entity.organization.parentOrg.entity.name}
        </EntityLink>
      ),
    });
  }
  const customValues =
    entity.character?.customFields ??
    entity.location?.customFields ??
    entity.organization?.customFields ??
    entity.item?.fields;
  // Sheet fields show in the article column, so a full character sheet
  // doesn't make the infobox one long column of numbers.
  const sheetFields = filledSheetFields(
    entity.fieldSchema,
    customValues,
    entity.fieldEntities,
    entity.calculated,
  );
  const sheetTitle = entity.type === "CHARACTER" ? "Character sheet" : "Sheet";
  const infobox = [
    ...builtIn,
    ...customFieldRows(
      entity.fieldSchema,
      customValues,
      entity.fieldEntities,
      entity.calculated,
    ),
  ];
  // Consecutive rows that share a section form one group under its name.
  const infoboxGroups: { section?: string; rows: InfoboxRow[] }[] = [];
  for (const row of infobox) {
    const last = infoboxGroups.at(-1);
    if (last && last.section === row.section) last.rows.push(row);
    else infoboxGroups.push({ section: row.section, rows: [row] });
  }
  const tags = entity.entityTags.map(({ tag }) => tag);
  // An infobox with nothing but the name would repeat the title, so the
  // article takes the full width instead.
  const hasInfobox =
    entity.gallery.length > 0 ||
    Boolean(entity.imageUrl) ||
    infobox.length > 0 ||
    tags.length > 0;

  // Relationships read from this entity's side. Memberships get their own
  // sections; the chart covers every relationship with a period.
  // Relationships where this entity has no label of its own are listed last,
  // under Other connections.
  const relationships = sideRows(entity);
  const general = relationships.filter((row) => row.kind === "general");
  const hasFamily =
    entity.sourceRelationships.some((rel) =>
      isFamilyTie({
        ...rel,
        sourceType: entity.type,
        targetType: rel.targetEntity.type,
      }),
    ) ||
    entity.targetRelationships.some((rel) =>
      isFamilyTie({
        ...rel,
        sourceType: rel.sourceEntity.type,
        targetType: entity.type,
      }),
    );
  const ownGeneral = general.filter((row) => !row.oneWay);
  const otherConnections = general.filter((row) => row.oneWay);
  const timedRelationships = ownGeneral.filter(hasPeriod).sort(compareByStart);
  const lastingRelationships = ownGeneral.filter((row) => !hasPeriod(row));
  const memberships = relationships.filter(
    (row) => row.kind === "membership" && row.side === "source",
  );
  const members = relationships.filter(
    (row) => row.kind === "membership" && row.side === "target",
  );
  // "Throughout the story" only means something next to relationships that
  // have a period; without any, the list needs no heading.
  const anyPeriod = relationships.some(hasPeriod);
  const timelineConfig: TimelineConfig = {
    timelineMode: world.calendar.mode,
    timelineStart: world.calendar.start,
    timelineEnd: world.calendar.end,
    timelineLabelPrefix: world.calendar.prefix,
    timelineLabelSuffix: world.calendar.suffix,
    timelineBeforeZeroPrefix: world.calendar.beforeZeroPrefix,
    timelineBeforeZeroSuffix: world.calendar.beforeZeroSuffix,
    timelineZeroSide: world.calendar.zeroSide,
  };
  const charted = relationships.filter(
    (row) => row.period.start !== null || row.period.end !== null,
  );

  const childOrgs = entity.organization?.childOrgs ?? [];
  const appearances = [
    ...entity.sceneCharacters.map((link) => ({
      scene: link.scene,
      pov: link.isPov,
    })),
    ...entity.locationScenes.map((scene) => ({ scene, pov: false })),
  ];
  const events = [...entity.timelineEventEntities]
    .map((link) => link.timelineEvent)
    .sort((a, b) => (a.dateValue ?? 0) - (b.dateValue ?? 0));

  // The infobox has a fixed width and spans the full height beside the header
  // and article on wide screens, as on Wikipedia; the article takes the rest.
  // On phones the infobox sits between the header and text. The article row
  // takes any height the infobox adds, so the header row keeps its own height
  // and the article starts right under it.
  return (
    <div
      className={
        hasInfobox
          ? "grid gap-x-8 md:grid-cols-[minmax(0,1fr)_16rem] md:grid-rows-[auto_1fr] xl:grid-cols-[minmax(0,1fr)_18rem]"
          : "grid"
      }
    >
      <div className="order-1 min-w-0 md:order-none md:col-start-1 md:row-start-1">
        <WikiPageHeader
          trail={[
            { label: world.name, href: base },
            { label: listLabel, href: `${base}/entities?${listQuery}` },
            { label: shownName(entity) },
          ]}
          title={shownName(entity)}
          subtitle={
            entity.names.length > 0 && (
              <p className="mt-2 text-base leading-relaxed">
                <span className="text-muted-foreground">Also known as </span>
                {entity.names.map((name, index) => {
                  const period = namePeriod(name);
                  return (
                    <span key={name.id}>
                      <span className="font-medium">{name.name}</span>
                      {period && (
                        <span className="text-muted-foreground">
                          {" "}
                          ({period})
                        </span>
                      )}
                      {index < entity.names.length - 1 && (
                        <span className="text-muted-foreground">, </span>
                      )}
                    </span>
                  );
                })}
              </p>
            )
          }
          lede={
            entity.summary && (
              <RichText worldSlug={slug}>{entity.summary}</RichText>
            )
          }
        >
          <p className="eyebrow mt-4 text-muted-foreground">
            {typeLabel(entity)}
            {entity.kind && ` · ${entity.kind}`}
          </p>
          {entity.asOf && (
            <p className="mt-2 text-sm text-muted-foreground">
              As of {entity.asOf.date}
              {entity.asOf.age && `: ${ageText(entity.asOf.age)}`}
            </p>
          )}
        </WikiPageHeader>
      </div>

      <div className="order-3 min-w-0 pt-8 md:order-none md:col-start-1 md:row-start-2">
        {entity.description && (
          <WikiSection id="overview" title="Overview" className="pt-0">
            <RichText worldSlug={slug} idPrefix="overview">
              {entity.description}
            </RichText>
          </WikiSection>
        )}
        {customValues && sheetFields.length > 0 && (
          <WikiSection
            id="sheet"
            title={sheetTitle}
            className={entity.description ? undefined : "pt-0"}
          >
            <CustomFieldSheet
              fields={sheetFields}
              values={customValues}
              fieldEntities={entity.fieldEntities}
              calculated={entity.calculated}
            />
          </WikiSection>
        )}
        {entity.backstory && (
          <WikiSection id="backstory" title="Backstory">
            <RichText worldSlug={slug} idPrefix="backstory">
              {entity.backstory}
            </RichText>
          </WikiSection>
        )}
        {entity.notes && (
          <WikiSection id="notes" title="Notes">
            <RichText worldSlug={slug} idPrefix="notes">
              {entity.notes}
            </RichText>
          </WikiSection>
        )}

        {(general.length > 0 || charted.length > 0) && (
          <WikiSection
            id="relationships"
            title="Relationships"
            meta={
              hasFamily && (
                <Link
                  href={familyTreePath(`/worlds/${slug}`, entity.slug)}
                  className="underline decoration-border underline-offset-4 hover:decoration-signal"
                >
                  Family tree
                </Link>
              )
            }
          >
            {timedRelationships.length > 0 && (
              <ul className="divide-y">
                {timedRelationships.map((row) => (
                  <RelationshipRow key={row.id} row={row} />
                ))}
              </ul>
            )}
            {lastingRelationships.length > 0 && (
              <>
                {anyPeriod && (
                  <h3 className="eyebrow mt-6 text-muted-foreground first:mt-0">
                    Throughout the story
                  </h3>
                )}
                <ul className={anyPeriod ? "mt-1 divide-y" : "divide-y"}>
                  {lastingRelationships.map((row) => (
                    <RelationshipRow key={row.id} row={row} />
                  ))}
                </ul>
              </>
            )}
            {otherConnections.length > 0 && (
              <>
                <h3 className="eyebrow mt-6 text-muted-foreground first:mt-0">
                  {OTHER_CONNECTIONS}
                </h3>
                <ul className="mt-1 divide-y">
                  {otherConnections.map((row) => (
                    <RelationshipRow key={row.id} row={row} />
                  ))}
                </ul>
              </>
            )}
            {charted.length > 0 && (
              <>
                <h3 className="eyebrow mt-8 mb-3 text-muted-foreground first:mt-0">
                  Over time
                </h3>
                <RelationshipChart
                  rows={charted}
                  config={timelineConfig}
                  worldSlug={slug}
                />
              </>
            )}
          </WikiSection>
        )}

        {memberships.length > 0 && (
          <WikiSection id="memberships" title="Memberships">
            <ul className="divide-y">
              {memberships.map((row) => (
                <RelationshipRow key={row.id} row={row} />
              ))}
            </ul>
          </WikiSection>
        )}

        {(members.length > 0 || childOrgs.length > 0) && (
          <WikiSection id="members" title="Members">
            <ul className="divide-y">
              {members.map((row) => (
                <RelationshipRow
                  key={row.id}
                  row={row}
                  former={row.end !== null}
                />
              ))}
              {childOrgs.map((child) => (
                <RefRow key={child.entity.id} entity={child.entity}>
                  <p className="text-xs text-muted-foreground">
                    Suborganization
                  </p>
                </RefRow>
              ))}
            </ul>
          </WikiSection>
        )}

        {appearances.length > 0 && (
          <WikiSection
            id="appearances"
            title="Appearances"
            meta={`${appearances.length}`}
          >
            <ul className="divide-y">
              {appearances.map(({ scene, pov }) => (
                <li
                  key={scene.id}
                  className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2.5 text-sm"
                >
                  <Link
                    href={scenePath(slug, scene.chapter.work.slug, scene.id)}
                    className="font-medium underline decoration-signal/60 underline-offset-[3px]"
                  >
                    {sceneLabel(scene)}
                  </Link>
                  <span className="text-muted-foreground">
                    <Link
                      href={workPath(slug, scene.chapter.work.slug)}
                      className="underline decoration-signal/40 underline-offset-[3px] hover:text-foreground"
                    >
                      {scene.chapter.work.title}
                    </Link>
                    , {partNouns(scene.chapter.work.format).one}{" "}
                    {scene.chapter.sequenceNumber}: {scene.chapter.title}
                  </span>
                  {pov && (
                    <span className="rounded-full border border-signal/60 px-2 py-px text-[10px] font-medium uppercase tracking-wider">
                      Point of view
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </WikiSection>
        )}

        {entity.plotPointEntities.length > 0 && (
          <WikiSection id="plot" title="In the plot">
            <ul className="divide-y">
              {entity.plotPointEntities.map(({ plotPoint }) => (
                <li
                  key={plotPoint.id}
                  className="flex items-baseline gap-3 py-2.5 text-sm"
                >
                  <span className="font-mono text-xs text-muted-foreground">
                    {String(plotPoint.sequenceNumber).padStart(2, "0")}
                  </span>
                  <div className="min-w-0">
                    <Link
                      href={plotPointPath(
                        slug,
                        plotPoint.plotline.slug,
                        plotPoint.id,
                      )}
                      className="font-medium underline decoration-signal/60 underline-offset-[3px]"
                    >
                      {plotPoint.title}
                    </Link>
                    <span className="text-muted-foreground">
                      {" "}
                      in{" "}
                      <Link
                        href={plotlinePath(slug, plotPoint.plotline.slug)}
                        className="underline decoration-signal/40 underline-offset-[3px] hover:text-foreground"
                      >
                        {plotPoint.plotline.name}
                      </Link>
                      {plotPoint.label ? ` (${plotPoint.label})` : ""}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </WikiSection>
        )}

        {events.length > 0 && (
          <WikiSection id="timeline" title="Timeline">
            <ol className="relative space-y-4 border-l pl-5">
              {events.map((event) => (
                <li key={event.id} className="relative">
                  <span
                    aria-hidden
                    className="absolute -left-[1.4rem] top-1.5 size-2 rounded-full border-2 border-background bg-signal"
                  />
                  <p className="font-mono text-xs text-muted-foreground">
                    {event.date}
                    {event.era ? ` · ${event.era.name}` : ""}
                  </p>
                  <Link
                    href={`${base}/timeline#event-${event.id}`}
                    className="text-sm font-medium underline decoration-signal/60 underline-offset-[3px]"
                  >
                    {event.name}
                  </Link>
                </li>
              ))}
            </ol>
          </WikiSection>
        )}

        {entity.loreArticleEntities.length > 0 && (
          <WikiSection id="lore" title="Lore">
            <ul className="divide-y">
              {entity.loreArticleEntities.map(({ loreArticle }) => (
                <li
                  key={loreArticle.id}
                  className="flex items-baseline justify-between gap-3 py-2.5 text-sm"
                >
                  <Link
                    href={`${base}/lore/${loreArticle.slug}`}
                    className="font-medium underline decoration-signal/60 underline-offset-[3px]"
                  >
                    {loreArticle.title}
                  </Link>
                  {loreArticle.category && (
                    <span className="text-xs text-muted-foreground">
                      {loreArticle.category}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </WikiSection>
        )}

        {!entity.description &&
          sheetFields.length === 0 &&
          !entity.backstory &&
          !entity.notes &&
          relationships.length === 0 &&
          appearances.length === 0 &&
          events.length === 0 && (
            <p className="pb-10 text-muted-foreground">
              There&apos;s nothing more about {entity.name} in this wiki yet.
            </p>
          )}

        <WikiComments
          worldSlug={slug}
          targetModel="Entity"
          targetId={entity.id}
        />
      </div>

      {hasInfobox && (
        <aside
          aria-label={`${entity.name} at a glance`}
          className="order-2 mt-8 w-full self-start overflow-hidden md:order-none rounded-xl border bg-card md:col-start-2 md:row-span-2 md:row-start-1 md:mt-0"
        >
          <InfoboxGallery
            gallery={entity.gallery}
            imageUrl={entity.imageUrl}
            imageCrop={entity.imageCrop}
            name={entity.name}
          />
          <p className="p-4 font-display font-semibold tracking-[-0.02em]">
            {entity.name}
          </p>
          {infoboxGroups.map((group, index) => (
            <div key={group.section ?? `group-${index}`} className="border-t">
              {group.section && (
                <p className="eyebrow bg-muted/40 px-4 py-1.5 text-muted-foreground">
                  {group.section}
                </p>
              )}
              <dl className="divide-y text-sm">
                {group.rows.map((row) =>
                  row.block ? (
                    <div key={row.label} className="px-4 py-2">
                      <dt className="text-muted-foreground">{row.label}</dt>
                      <dd className="mt-1 whitespace-pre-line break-words">
                        {row.value}
                      </dd>
                    </div>
                  ) : (
                    <div
                      key={row.label}
                      className="grid grid-cols-[6.5rem_1fr] gap-3 px-4 py-2"
                    >
                      <dt className="text-muted-foreground">{row.label}</dt>
                      <dd className="min-w-0 break-words">{row.value}</dd>
                    </div>
                  ),
                )}
              </dl>
            </div>
          ))}
          {tags.length > 0 && (
            <div className="border-t p-4">
              <TagList tags={tags} />
            </div>
          )}
        </aside>
      )}
    </div>
  );
}
