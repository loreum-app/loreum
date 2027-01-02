import { calculatedValues } from "@loreum/references";
import { partNouns } from "@loreum/types";
import { loadLinkedRecords } from "../entity-field-schemas/linked-records";
import { visiblePronouns } from "../entities/pronouns";
import {
  hides,
  openEventEnd,
  settingUpTo,
  showAsOf,
  shownNumber,
  shownRelationships,
  cutoffMoment,
  type StoryCutoff,
} from "./story-cutoff";
import { ageAt } from "../entities/entity-life";
import { withCastNamesAndAges } from "../entities/entity-moments";
import { Injectable, NotFoundException } from "@nestjs/common";
import type { EntityType, Prisma } from "../../generated/prisma/client";
import {
  loadHiddenForReader,
  PUBLIC_READER,
  Visibility,
} from "../world-access/visibility";
import { withoutMarkers } from "../sections/section-text";
import { PrismaService } from "../prisma/prisma.service";
import { ancestorsOf } from "../lore/lore.service";
import { infoboxOf } from "../lore/infobox";
import { ProjectsService } from "./projects.service";
import { withShortSummaries } from "./linked-summaries";
import { linkedIds } from "../entity-field-schemas/field-schema";
import {
  charactersOfSpecies,
  withSpeciesNames,
} from "../entities/species-link";
import { entitySheetSeenBy } from "../entity-field-schemas/wiki-sheet";
import { EntityImageUrls } from "../images/entity-image-urls";
import { cropOf, galleryInclude } from "../images/gallery-view";
import { worldCredit, worldCreditSelect } from "../profiles/profile-rules";
import {
  publicEntityNamesInclude,
  publicEntityNameView,
} from "../entities/entity-names";
import {
  loadStatusCalendar,
  publicEntityStatusesInclude,
  publicStatusChangeViews,
} from "../entities/entity-statuses";
import { loadEntityLives } from "../entities/entity-life";
import {
  relationshipCore,
  relationshipCoreSelect,
  relationshipEntityIds,
} from "../relationships/relationship-view";
import {
  eventDatesSelect,
  eventReference,
  statusCalendarOf,
  withShownDate,
} from "../timeline/era-calendar";

/*
 * Read models for the public wiki. Everything here is readable by anyone with
 * the world's URL, so every select is an explicit allow-list: entity
 * `secrets`, secret other names, secret status changes, the deprecated
 * `status` fields, character `voiceNotes`, scene style notes,
 * chapter notes, and project settings never leave this file. Scene prose leaves it only for a
 * work whose author turned on `publishManuscript`. The owner appears only as
 * the world's resolved credit, built from their public profile.
 */

const BUILT_IN_TYPES: { type: EntityType; label: string }[] = [
  { type: "CHARACTER", label: "Characters" },
  { type: "LOCATION", label: "Locations" },
  { type: "ORGANIZATION", label: "Organizations" },
];

const entityRef = {
  id: true,
  name: true,
  slug: true,
  type: true,
  summary: true,
  imageUrl: true,
} as const;

const relationshipOrder: Prisma.RelationshipOrderByWithRelationInput[] = [
  { createdAt: "asc" },
  { id: "asc" },
];

const entityListSelect = {
  ...entityRef,
  updatedAt: true,
  kind: true,
  character: { select: { species: true, role: true, customFields: true } },
  location: { select: { region: true, condition: true } },
  organization: { select: { territory: true } },
  item: {
    select: {
      itemType: {
        select: { name: true, slug: true, icon: true, color: true },
      },
    },
  },
  entityTags: {
    select: { tag: { select: { id: true, name: true, color: true } } },
  },
  names: {
    where: { secret: false },
    orderBy: { position: "asc" },
    select: { id: true, name: true },
  },
} as const;

const sceneRef = {
  id: true,
  title: true,
  sequenceNumber: true,
  chapter: {
    select: {
      id: true,
      title: true,
      sequenceNumber: true,
      work: { select: { title: true, slug: true, format: true } },
    },
  },
} as const;

const entityArticleSelect = {
  ...entityListSelect,
  names: publicEntityNamesInclude,
  statuses: publicEntityStatusesInclude,
  description: true,
  backstory: true,
  createdAt: true,
  gallery: {
    orderBy: galleryInclude.orderBy,
    select: {
      imageId: true,
      label: true,
      caption: true,
      isProfile: true,
      cropX: true,
      cropY: true,
      image: { select: { width: true, height: true } },
    },
  },
  character: {
    select: {
      species: true,
      age: true,
      gender: true,
      pronouns: true,
      role: true,
      customFields: true,
    },
  },
  location: {
    select: { region: true, condition: true, customFields: true },
  },
  organization: {
    select: {
      ideology: true,
      territory: true,
      customFields: true,
      parentOrg: { select: { entity: { select: entityRef } } },
      childOrgs: { select: { entity: { select: entityRef } } },
    },
  },
  item: {
    select: {
      fields: true,
      itemType: {
        select: {
          name: true,
          slug: true,
          icon: true,
          color: true,
          fieldSchema: true,
          showSheetOnWiki: true,
        },
      },
    },
  },
  sourceRelationships: {
    orderBy: relationshipOrder,
    select: {
      ...relationshipCoreSelect,
      sourceEntity: { select: { type: true } },
      targetEntity: { select: entityRef },
    },
  },
  targetRelationships: {
    orderBy: relationshipOrder,
    select: {
      ...relationshipCoreSelect,
      sourceEntity: { select: entityRef },
      targetEntity: { select: { type: true } },
    },
  },
  timelineEventEntities: {
    select: {
      timelineEvent: {
        select: {
          id: true,
          name: true,
          date: true,
          dateValue: true,
          dateWritten: true,
          significance: true,
          era: { select: { name: true, color: true } },
        },
      },
    },
  },
  loreArticleEntities: {
    select: {
      loreArticle: {
        select: {
          id: true,
          title: true,
          slug: true,
          category: { select: { name: true } },
        },
      },
    },
  },
  sceneCharacters: {
    select: { isPov: true, role: true, scene: { select: sceneRef } },
  },
  locationScenes: { select: sceneRef },
  // Scenes that take place here besides their main location.
  sceneSettings: { select: { scene: { select: sceneRef } } },
  plotPointEntities: {
    select: {
      plotPoint: {
        select: {
          id: true,
          title: true,
          label: true,
          sequenceNumber: true,
          plotline: { select: { name: true, slug: true } },
        },
      },
    },
  },
} as const;

/**
 * How much of a body excerpt() reads once code blocks are removed. The
 * preview keeps under 200 characters, so 8 KB leaves room for long image
 * links before the prose while keeping the work per row small whatever the
 * body's size.
 */
const EXCERPT_SOURCE_MAX = 8_000;

/** A link or image destination with at most one level of parentheses. */
const DESTINATION = String.raw`\((?:[^()]|\([^()]*\))*\)`;
const MARKDOWN_IMAGE = new RegExp(String.raw`!\[[^[\]]*\]${DESTINATION}`, "g");
const MARKDOWN_LINK = new RegExp(String.raw`\[([^[\]]*)\]${DESTINATION}`, "g");

/**
 * Drops a code block that is still open once paired fences are gone, as
 * Markdown runs such a block to the end of the document.
 */
function withoutUnclosedFence(text: string): string {
  const open = text.indexOf("```");
  return open === -1 ? text : text.slice(0, open);
}

/**
 * Plain-text preview of a markdown body, for list rows and search.
 *
 * The public wiki calls this for anonymous requests, so every pattern must
 * run in linear time. Link and image text excludes "[", and a destination
 * holds at most one level of parentheses, as in .../Tatooine_(planet), so
 * each match attempt stops at the next bracket or unbalanced "("; with
 * `[^\]]*` a body of many "[" without "]" took seconds.
 */
export function excerpt(markdown: string | null | undefined, max = 180) {
  if (!markdown) return null;
  // Code blocks go before the cut, so a long block at the start does not
  // fill the preview. The lazy fence pattern is linear: after each match the
  // search resumes past the closing fence, and only the last fence can be
  // left open.
  // Markers of secret sections go first, while they can still be told apart.
  const open = withoutMarkers(markdown);
  const text = withoutUnclosedFence(open.replace(/```[\s\S]*?```/g, " "))
    .slice(0, EXCERPT_SOURCE_MAX)
    .replace(MARKDOWN_IMAGE, " ")
    .replace(MARKDOWN_LINK, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_`>~|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

export interface EntityListFilter {
  type?: string;
  /** A custom type slug, or "none" for items without a custom type. */
  itemType?: string;
}

/** A plotline or work by its slug, or by its id. */
export type StoryAddress = { slug: string } | { id: string };

const PLOT_POINT_ORDER = [
  { sequenceNumber: "asc" as const },
  { id: "asc" as const },
];

/**
 * The plot points of one plotline, in order, that readers see. They are
 * numbered from 1 without the hidden ones, so a gap in the numbers doesn't
 * show that there are others.
 */
function shownPlotPoints<P extends { id: string; sequenceNumber: number }>(
  points: P[],
  cutoff: StoryCutoff | null,
): P[] {
  return points
    .filter((point) => !hides(cutoff, "plotPoints", point.id))
    .map((point, index) => ({ ...point, sequenceNumber: index + 1 }));
}

/**
 * A work's chapters and scenes that readers see. What is left is numbered
 * without gaps when the page is redacted (see StoryCutoff.numberOf).
 */
function shownChapters<C extends { id: string; scenes: { id: string }[] }>(
  chapters: C[],
  cutoff: StoryCutoff | null,
): (Omit<C, "scenes"> & { scenes: C["scenes"] })[] {
  return chapters
    .filter((chapter) => !hides(cutoff, "chapters", chapter.id))
    .map((chapter) => ({
      ...chapter,
      scenes: chapter.scenes.filter(
        (scene) => !hides(cutoff, "scenes", scene.id),
      ),
    }));
}

@Injectable()
export class PublicWikiService {
  constructor(
    private prisma: PrismaService,
    private projects: ProjectsService,
    private imageUrls: EntityImageUrls,
  ) {}

  /** World identity plus everything the wiki's navigation needs. */
  async overview(slug: string) {
    const project = await this.projects.findPublicBySlug(slug);
    const projectId = project.id;

    // Every count leaves out the entities the cutoff hides.
    const cutoff = await loadHiddenForReader(
      this.prisma,
      projectId,
      PUBLIC_READER,
    );
    const hiddenEntities = [...(cutoff?.entities ?? [])];
    const [
      creditSource,
      byType,
      builtInLooks,
      itemTypes,
      untypedItems,
      counts,
    ] = await Promise.all([
      this.prisma.project.findUniqueOrThrow({
        where: { id: projectId },
        select: worldCreditSelect,
      }),
      // Waypoints are minor places on maps, left out of the lists of places.
      this.prisma.entity.groupBy({
        by: ["type"],
        where: {
          projectId,
          id: { notIn: hiddenEntities },
          NOT: { location: { is: { waypoint: true } } },
        },
        _count: { _all: true },
      }),
      this.prisma.builtInTypeAppearance.findMany({
        where: { projectId },
        select: { entityType: true, color: true },
      }),
      this.prisma.itemType.findMany({
        where: { projectId },
        orderBy: { name: "asc" },
        select: {
          name: true,
          slug: true,
          color: true,
          _count: {
            select: {
              items: { where: { entityId: { notIn: hiddenEntities } } },
            },
          },
        },
      }),
      this.prisma.item.count({
        where: {
          itemTypeId: null,
          entity: { projectId },
          entityId: { notIn: hiddenEntities },
        },
      }),
      Promise.all([
        this.prisma.loreArticle.count({ where: { projectId } }),
        this.prisma.timelineEvent.count({ where: { projectId } }),
        this.prisma.era.count({ where: { projectId } }),
        this.prisma.relationship.count({ where: { projectId } }),
        this.prisma.plotline.count({ where: { projectId } }),
        this.prisma.work.count({ where: { projectId } }),
        // A map of a place the cutoff hides isn't published yet.
        this.prisma.map.count({
          where: {
            projectId,
            OR: [
              { locationId: null },
              { locationId: { notIn: hiddenEntities } },
            ],
          },
        }),
      ]),
    ]);

    const countFor = (type: EntityType) =>
      byType.find((row) => row.type === type)?._count._all ?? 0;

    const types = [
      ...BUILT_IN_TYPES.map(({ type, label }) => ({
        type,
        label,
        itemTypeSlug: null as string | null,
        color:
          builtInLooks.find((look) => look.entityType === type)?.color ?? null,
        count: countFor(type),
      })),
      // Without the types whose items are all hidden: a type's name could
      // describe them.
      ...itemTypes
        .filter((itemType) => itemType._count.items > 0)
        .map((itemType) => ({
          type: "ITEM" as EntityType,
          label: itemType.name,
          itemTypeSlug: itemType.slug,
          color: itemType.color,
          count: itemType._count.items,
        })),
      ...(untypedItems > 0
        ? [
            {
              type: "ITEM" as EntityType,
              label: "Items",
              itemTypeSlug: "none",
              color: null,
              count: untypedItems,
            },
          ]
        : []),
    ];

    const [lore, events, eras, relationships, plotlines, works, maps] = counts;
    const calendar = statusCalendarOf(project);
    return {
      id: project.id,
      name: project.name,
      slug: project.slug,
      description: project.description,
      visibility: project.visibility,
      theme: project.theme,
      updatedAt: project.updatedAt,
      credit: worldCredit(creditSource, (id) => this.imageUrls.urlFor(id)),
      types,
      counts: {
        lore: lore - (cutoff?.lore.size ?? 0),
        events: events - (cutoff?.events.size ?? 0),
        eras: eras - (cutoff?.eras.size ?? 0),
        relationships: cutoff
          ? await this.prisma.relationship.count({
              where: {
                projectId,
                id: { notIn: [...cutoff.relationships] },
                sourceEntityId: { notIn: [...cutoff.entities] },
                targetEntityId: { notIn: [...cutoff.entities] },
              },
            })
          : relationships,
        plotlines,
        works,
        maps,
      },
      // The date up to which the wiki shows the story, as the world writes
      // dates, or null when it shows everything.
      publicUntil: cutoff.label || null,
      publicUntilAt: cutoff.at,
      // The wiki labels custom-calendar dates from their values, so they
      // follow the calendar's current labels.
      calendar: {
        mode: calendar.mode,
        ...calendar.labels,
        timelineCalendar: calendar.months,
        start: project.timelineStart,
        // The range stops at the cutoff, so it doesn't show how far the
        // story runs.
        end: settingUpTo(project.timelineEnd, cutoff),
      },
    };
  }

  async listEntities(slug: string, filter: EntityListFilter) {
    const project = await this.projects.findPublicBySlug(slug);
    const entities = await this.prisma.entity.findMany({
      where: {
        projectId: project.id,
        // Waypoints are drawn on maps but left out of the lists of places.
        NOT: { location: { is: { waypoint: true } } },
        ...(filter.type ? { type: filter.type as EntityType } : {}),
        ...(filter.itemType
          ? filter.itemType === "none"
            ? { item: { itemTypeId: null } }
            : { item: { itemType: { slug: filter.itemType } } }
          : {}),
      },
      orderBy: { name: "asc" },
      select: entityListSelect,
    });
    const reader = await Visibility.load(
      this.prisma,
      project.id,
      PUBLIC_READER,
    );
    const cutoff = reader.hidden!;
    const withSpecies = await withSpeciesNames(
      this.prisma,
      project.id,
      entities,
      reader,
    );
    // In the order of the names entities go by at the cutoff.
    return this.imageUrls.resolve(
      showAsOf(
        cutoff,
        withSpecies.map(({ character, ...entity }) => ({
          ...entity,
          character: character && {
            species: character.species,
            role: character.role,
          },
          names: entity.names
            .filter((n) => !hides(cutoff, "names", n.id))
            .map(({ name }) => ({ name })),
        })),
      ).sort((a, b) => (cutoff ? a.name.localeCompare(b.name) : 0)),
    );
  }

  /**
   * An entity's article. A former slug or the slug form of a public other
   * name also finds it (see resolveEntityAddress); `slug` in the result is the
   * current one, which the wiki redirects to.
   */
  async entityArticle(slug: string, entitySlug: string) {
    const project = await this.projects.findPublicBySlug(slug);
    const reader = await Visibility.load(
      this.prisma,
      project.id,
      PUBLIC_READER,
    );
    const cutoff = reader.hidden!;
    // The same address rule as players and MCP (resolveEntityAddress).
    const id = await reader.resolveEntityAddress(
      this.prisma,
      project.id,
      entitySlug,
    );
    const entity =
      id &&
      (await this.prisma.entity.findUnique({
        where: { id },
        select: entityArticleSelect,
      }));
    if (!entity) throw new NotFoundException("Entity not found");

    // Built-in types keep their custom field definitions per project; items
    // carry theirs on the custom type.
    const builtInSchema =
      entity.type === "ITEM"
        ? null
        : await this.prisma.entityFieldSchema.findUnique({
            where: {
              projectId_entityType: {
                projectId: project.id,
                entityType: entity.type,
              },
            },
            select: { fieldSchema: true, showSheetOnWiki: true },
          });

    // Fields of another kind, and values kept from one, aren't shown. With
    // the type's wiki switch off, only the summary fields are.
    const sheet = entitySheetSeenBy(entity, builtInSchema, reader);
    const { fields: fieldSchema, values: fieldValues } = sheet;
    // Link values are stored as ids; the infobox and sheet name them. A
    // record the cutoff hides isn't loaded, so its link shows as empty and
    // formulas that read through it treat it as empty (the cutoff
    // interceptor also blanks its id in the response).
    const { links, entities: linkedEntities } = await loadLinkedRecords(
      this.prisma,
      project.id,
      fieldSchema,
      linkedIds(fieldSchema, fieldValues),
      reader,
    );
    const fieldEntities = [...linkedEntities.values()];

    const shown = shownAsOfCutoff(entity, cutoff);
    const {
      gallery,
      names,
      statuses,
      sourceRelationships,
      targetRelationships,
      sceneSettings,
      ...rest
    } = shown;
    const pointNumbers = await this.plotPointNumbers(
      project.id,
      shown.plotPointEntities.map(({ plotPoint }) => plotPoint.plotline.slug),
      cutoff,
    );
    const [withSpecies] = await withSpeciesNames(
      this.prisma,
      project.id,
      [entity],
      reader,
    );
    const calendar = await loadStatusCalendar(this.prisma, project.id);
    const lives = await loadEntityLives(
      this.prisma,
      project.id,
      [
        ...new Set([
          entity.id,
          ...relationshipEntityIds([
            ...sourceRelationships,
            ...targetRelationships,
          ]),
        ]),
      ],
      { includeSecret: false, calendar, hiddenStatuses: cutoff?.statuses },
    );
    return this.imageUrls.resolve({
      ...rest,
      // The entity as of the cutoff: the name that applies then, and its age
      // then. Null when the wiki shows the whole story.
      asOf: cutoff.label
        ? {
            date: cutoff.label,
            displayName: cutoff.asOf.get(entity.id)?.name ?? null,
            age: ageAt(
              lives.get(entity.id),
              entity.type,
              cutoffMoment(project),
              calendar,
            ),
          }
        : null,
      sourceRelationships: sourceRelationships.map((row) => ({
        ...relationshipCore(row, calendar, lives),
        targetEntity: withShortSummaries(row.targetEntity),
      })),
      targetRelationships: targetRelationships.map((row) => ({
        ...relationshipCore(row, calendar, lives),
        sourceEntity: withShortSummaries(row.sourceEntity),
      })),
      names: names.map((row) => publicEntityNameView(row, calendar)),
      statuses: publicStatusChangeViews(statuses, calendar),
      // Scenes set here as the main location or one of the others.
      locationScenes: [
        ...shown.locationScenes,
        ...sceneSettings.map((setting) => setting.scene),
      ],
      gallery: gallery.map(({ image, cropX, cropY, ...entry }) => ({
        ...entry,
        crop: cropOf({ cropX, cropY }),
        url: this.imageUrls.urlFor(entry.imageId),
        width: image.width,
        height: image.height,
      })),
      plotPointEntities: shown.plotPointEntities.map(({ plotPoint }) => ({
        plotPoint: {
          ...plotPoint,
          sequenceNumber: pointNumbers.get(plotPoint.id)!,
        },
      })),
      timelineEventEntities: shown.timelineEventEntities.map(
        ({ timelineEvent }) => ({
          timelineEvent: withShownDate(timelineEvent, calendar),
        }),
      ),
      loreArticleEntities: shown.loreArticleEntities.map((link) => ({
        loreArticle: {
          ...link.loreArticle,
          category: link.loreArticle.category?.name ?? null,
        },
      })),
      character: entity.character && {
        ...entity.character,
        species: withSpecies!.character!.species,
        pronouns: visiblePronouns(
          project.usePronouns,
          entity.character.pronouns,
        ),
        customFields: fieldValues,
      },
      location: entity.location && {
        ...entity.location,
        customFields: fieldValues,
      },
      organization: entity.organization && {
        ...entity.organization,
        customFields: fieldValues,
      },
      item: entity.item && {
        fields: fieldValues,
        itemType: entity.item.itemType && {
          name: entity.item.itemType.name,
          slug: entity.item.itemType.slug,
          icon: entity.item.itemType.icon,
          color: entity.item.itemType.color,
          fieldSchema,
        },
      },
      fieldSchema,
      fieldEntities,
      speciesCharacters: await charactersOfSpecies(
        this.prisma,
        project.id,
        entity.id,
        reader,
      ),
      calculated: sheet.whole
        ? calculatedValues(fieldSchema, fieldValues, { links })
        : {},
    });
  }

  /** More characters of a species; see charactersOfSpecies. */
  async speciesCharacters(slug: string, entitySlug: string, offset: number) {
    const project = await this.projects.findPublicBySlug(slug);
    const reader = await Visibility.load(
      this.prisma,
      project.id,
      PUBLIC_READER,
    );
    const id = await reader.resolveEntityAddress(
      this.prisma,
      project.id,
      entitySlug,
    );
    if (!id) throw new NotFoundException("Entity not found");
    const found = await charactersOfSpecies(
      this.prisma,
      project.id,
      id,
      reader,
      offset,
    );
    return this.imageUrls.resolve(found ?? { total: 0, characters: [] });
  }

  /** The number readers see on each shown plot point of these plotlines. */
  private async plotPointNumbers(
    projectId: string,
    plotlineSlugs: string[],
    cutoff: StoryCutoff,
  ): Promise<Map<string, number>> {
    if (!plotlineSlugs.length) return new Map();
    const plotlines = await this.prisma.plotline.findMany({
      where: { projectId, slug: { in: plotlineSlugs } },
      select: {
        plotPoints: {
          orderBy: PLOT_POINT_ORDER,
          select: { id: true, sequenceNumber: true },
        },
      },
    });
    return new Map(
      plotlines.flatMap(({ plotPoints }) =>
        shownPlotPoints(plotPoints, cutoff).map(
          (point) => [point.id, point.sequenceNumber] as const,
        ),
      ),
    );
  }

  /**
   * A world's relationships by label, with ages from public status changes
   * only.
   */
  async listRelationships(slug: string) {
    const project = await this.projects.findPublicBySlug(slug);
    const rows = await this.prisma.relationship.findMany({
      where: { projectId: project.id },
      orderBy: [{ label: "asc" }, { id: "asc" }],
      select: {
        ...relationshipCoreSelect,
        sourceEntity: { select: entityRef },
        targetEntity: { select: entityRef },
      },
    });
    // Every relationship's entities, so the world's lives in one read
    // rather than a list of ids as long as the world.
    const calendar = await loadStatusCalendar(this.prisma, project.id);
    const cutoff = await loadHiddenForReader(
      this.prisma,
      project.id,
      PUBLIC_READER,
    );
    const lives = await loadEntityLives(this.prisma, project.id, "all", {
      includeSecret: false,
      calendar,
      hiddenStatuses: cutoff?.statuses,
    });
    return this.imageUrls.resolve(
      withShortSummaries(
        shownRelationships(rows, cutoff).map((row) => ({
          ...relationshipCore(row, calendar, lives),
          sourceEntity: row.sourceEntity,
          targetEntity: row.targetEntity,
        })),
      ),
    );
  }

  async listLore(slug: string) {
    const project = await this.projects.findPublicBySlug(slug);
    const cutoff = await loadHiddenForReader(
      this.prisma,
      project.id,
      PUBLIC_READER,
    );
    const articles = await this.prisma.loreArticle.findMany({
      where: { projectId: project.id },
      orderBy: { title: "asc" },
      select: {
        id: true,
        title: true,
        slug: true,
        categoryId: true,
        category: { select: { name: true } },
        content: true,
        createdAt: true,
        updatedAt: true,
        parentArticleId: true,
        parentArticle: { select: { title: true, slug: true } },
        loreArticleTags: {
          select: { tag: { select: { id: true, name: true, color: true } } },
        },
        // Counted without the entities the cutoff hides.
        _count: {
          select: {
            entities: {
              where: { entityId: { notIn: [...(cutoff?.entities ?? [])] } },
            },
          },
        },
      },
    });
    return articles
      .filter((article) => !hides(cutoff, "lore", article.id))
      .map(({ content, category, ...article }) => ({
        ...article,
        ...(hides(cutoff, "lore", article.parentArticleId) && {
          parentArticleId: null,
          parentArticle: null,
        }),
        category: category?.name ?? null,
        excerpt: excerpt(content),
      }));
  }

  /**
   * The categories that order a public world's lore index: those that hold
   * an article the wiki shows. The name of another could describe the
   * articles hidden in it.
   */
  async listLoreCategories(slug: string) {
    const project = await this.projects.findPublicBySlug(slug);
    const cutoff = await loadHiddenForReader(
      this.prisma,
      project.id,
      PUBLIC_READER,
    );
    return this.prisma.loreCategory.findMany({
      where: {
        projectId: project.id,
        articles: { some: { id: { notIn: [...(cutoff?.lore ?? [])] } } },
      },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true, sortOrder: true },
    });
  }

  async loreArticle(slug: string, loreSlug: string) {
    const project = await this.projects.findPublicBySlug(slug);
    const article = await this.prisma.loreArticle.findUnique({
      where: { projectId_slug: { projectId: project.id, slug: loreSlug } },
      select: {
        id: true,
        title: true,
        slug: true,
        category: { select: { name: true } },
        content: true,
        infobox: true,
        createdAt: true,
        updatedAt: true,
        parentArticleId: true,
        parentArticle: { select: { title: true, slug: true } },
        timelineEvent: {
          select: {
            id: true,
            name: true,
            date: true,
            dateValue: true,
            dateWritten: true,
          },
        },
        era: { select: { id: true, name: true, slug: true } },
        childArticles: {
          orderBy: { title: "asc" },
          select: {
            id: true,
            title: true,
            slug: true,
            category: { select: { name: true } },
          },
        },
        loreArticleTags: {
          select: { tag: { select: { id: true, name: true, color: true } } },
        },
        entities: { select: { entity: { select: entityRef } } },
      },
    });
    const cutoff = await loadHiddenForReader(
      this.prisma,
      project.id,
      PUBLIC_READER,
    );
    if (!article || hides(cutoff, "lore", article.id)) {
      throw new NotFoundException("Lore article not found");
    }
    const { parentArticleId, category, infobox, childArticles, ...rest } =
      article;
    // A hidden article in the chain ends it there, so its title stays hidden.
    const ancestors = await ancestorsOf(this.prisma, parentArticleId);
    let firstShown = 0;
    ancestors.forEach((ancestor, index) => {
      if (hides(cutoff, "lore", ancestor.id)) firstShown = index + 1;
    });
    const shownAncestors = ancestors.slice(firstShown);
    return this.imageUrls.resolve({
      ...rest,
      parentArticle: hides(cutoff, "lore", parentArticleId)
        ? null
        : rest.parentArticle,
      timelineEvent:
        rest.timelineEvent &&
        openEventEnd(
          withShownDate(rest.timelineEvent, statusCalendarOf(project)),
          cutoff,
        ),
      category: category?.name ?? null,
      infobox: infoboxOf(infobox),
      ancestors: shownAncestors.map(({ title, slug }) => ({ title, slug })),
      childArticles: childArticles
        .filter((child) => !hides(cutoff, "lore", child.id))
        .map(({ title, slug, category }) => ({
          title,
          slug,
          category: category?.name ?? null,
        })),
    });
  }

  async storyboard(slug: string) {
    const project = await this.projects.findPublicBySlug(slug);
    return this.storyboardOf(project.id);
  }

  /**
   * The storyboard page of any world. The world needn't be published: the
   * workspace shows this to its players and readers (see ReaderStoryService).
   */
  async storyboardOf(projectId: string) {
    const [plotlines, works] = await Promise.all([
      this.prisma.plotline.findMany({
        where: { projectId },
        orderBy: { sortOrder: "asc" },
        select: {
          id: true,
          name: true,
          slug: true,
          description: true,
          thematicStatement: true,
          plotPoints: {
            orderBy: PLOT_POINT_ORDER,
            select: {
              id: true,
              title: true,
              label: true,
              description: true,
              sequenceNumber: true,
              entities: { select: { entity: { select: entityRef } } },
            },
          },
        },
      }),
      this.prisma.work.findMany({
        where: { projectId },
        orderBy: { releaseOrder: "asc" },
        select: {
          id: true,
          title: true,
          slug: true,
          synopsis: true,
          status: true,
          format: true,
          chronologicalOrder: true,
          releaseOrder: true,
          chapters: {
            orderBy: { sequenceNumber: "asc" },
            select: {
              id: true,
              title: true,
              sequenceNumber: true,
              scenes: {
                orderBy: { sequenceNumber: "asc" },
                select: {
                  id: true,
                  title: true,
                  sequenceNumber: true,
                  characters: {
                    where: { isPov: true },
                    select: { entity: { select: entityRef } },
                  },
                  location: { select: entityRef },
                  settings: {
                    orderBy: { position: "asc" },
                    select: { entity: { select: entityRef } },
                  },
                },
              },
            },
          },
        },
      }),
    ]);
    const cutoff = await loadHiddenForReader(
      this.prisma,
      projectId,
      PUBLIC_READER,
    );
    return this.imageUrls.resolve(
      withShortSummaries({
        plotlines: plotlines.map((plotline) => ({
          ...plotline,
          plotPoints: shownPlotPoints(plotline.plotPoints, cutoff),
        })),
        // Every location of each scene, main first, as `locations`.
        works: works.map((work) => ({
          ...work,
          chapters: shownChapters(work.chapters, cutoff).map((chapter) => ({
            ...chapter,
            scenes: chapter.scenes.map(({ settings, ...scene }) => ({
              ...scene,
              locations: [
                ...(scene.location ? [scene.location] : []),
                ...settings.map((setting) => setting.entity),
              ],
            })),
          })),
        })),
      }),
    );
  }

  async plotlineArticle(slug: string, plotlineSlug: string) {
    const project = await this.projects.findPublicBySlug(slug);
    return this.plotlineOf(project.id, { slug: plotlineSlug });
  }

  /** The page of one plotline of any world; see storyboardOf. */
  async plotlineOf(projectId: string, address: StoryAddress) {
    const plotline = await this.prisma.plotline.findFirst({
      where: { projectId, ...address },
      select: {
        id: true,
        name: true,
        slug: true,
        description: true,
        thematicStatement: true,
        parentPlotline: { select: { name: true, slug: true } },
        childPlotlines: {
          orderBy: { sortOrder: "asc" },
          select: { name: true, slug: true },
        },
        plotPoints: {
          orderBy: PLOT_POINT_ORDER,
          select: {
            id: true,
            title: true,
            label: true,
            description: true,
            sequenceNumber: true,
            entities: { select: { entity: { select: entityRef } } },
            location: { select: entityRef },
            scene: { select: sceneRef },
            timelineEvent: {
              select: { id: true, name: true, date: true, dateWritten: true },
            },
          },
        },
      },
    });
    if (!plotline) throw new NotFoundException("Plotline not found");
    const cutoff = await loadHiddenForReader(
      this.prisma,
      projectId,
      PUBLIC_READER,
    );
    return this.imageUrls.resolve(
      withShortSummaries({
        ...plotline,
        plotPoints: shownPlotPoints(plotline.plotPoints, cutoff).map((p) => ({
          ...p,
          timelineEvent: p.timelineEvent && eventReference(p.timelineEvent),
        })),
      }),
    );
  }

  async workArticle(slug: string, workSlug: string) {
    const project = await this.projects.findPublicBySlug(slug);
    return this.workOf(project.id, { slug: workSlug });
  }

  /**
   * A work of any world (see storyboardOf) with its chapters and scenes.
   * Scene style notes and chapter notes are never selected; scene prose and
   * word counts only when the work publishes its manuscript, and with
   * `textOf` only for these scenes.
   */
  async workOf(
    projectId: string,
    address: StoryAddress,
    { textOf }: { textOf?: readonly string[] } = {},
  ) {
    const work = await this.prisma.work.findFirst({
      where: { projectId, ...address },
      select: {
        id: true,
        title: true,
        slug: true,
        synopsis: true,
        status: true,
        format: true,
        chronologicalOrder: true,
        releaseOrder: true,
        publishManuscript: true,
        chapters: {
          orderBy: { sequenceNumber: "asc" },
          select: {
            id: true,
            title: true,
            sequenceNumber: true,
            scenes: {
              orderBy: { sequenceNumber: "asc" },
              select: {
                id: true,
                title: true,
                sequenceNumber: true,
                description: true,
                characters: {
                  select: {
                    isPov: true,
                    role: true,
                    entity: { select: entityRef },
                  },
                },
                location: { select: entityRef },
                timelineEvent: {
                  select: {
                    id: true,
                    name: true,
                    ...eventDatesSelect,
                  },
                },
                plotline: { select: { name: true, slug: true } },
                settings: {
                  orderBy: { position: "asc" },
                  select: { entity: { select: entityRef } },
                },
                arcs: {
                  orderBy: { position: "asc" },
                  select: { plotline: { select: { name: true, slug: true } } },
                },
              },
            },
          },
        },
      },
    });
    if (!work) throw new NotFoundException("Work not found");
    const cutoff = await loadHiddenForReader(
      this.prisma,
      projectId,
      PUBLIC_READER,
    );
    const chapters = shownChapters(work.chapters, cutoff).map((chapter) => ({
      ...chapter,
      scenes: chapter.scenes.map((scene) => ({
        ...scene,
        timelineEvent:
          scene.timelineEvent && openEventEnd(scene.timelineEvent, cutoff),
      })),
    }));
    // Each cast member's name and age at the scene's event, from public
    // names and status changes only, and none the cutoff hides.
    const scenes = await withCastNamesAndAges(
      this.prisma,
      projectId,
      chapters.flatMap((chapter) => chapter.scenes),
      { includeSecret: false, cutoff },
    );
    let next = 0;
    // Every location and plotline, main first, as `locations` and `plotlines`.
    const listed = {
      ...work,
      chapters: chapters.map((chapter) => ({
        ...chapter,
        scenes: chapter.scenes.map(() => {
          const { settings, arcs, ...scene } = scenes[next++]!;
          return {
            ...scene,
            locations: [
              ...(scene.location ? [scene.location] : []),
              ...settings.map((s) => s.entity),
            ],
            plotlines: [
              ...(scene.plotline ? [scene.plotline] : []),
              ...arcs.map((a) => a.plotline),
            ],
          };
        }),
      })),
    };
    if (!work.publishManuscript)
      return this.imageUrls.resolve(withShortSummaries(listed));

    const prose = new Map(
      (
        await this.prisma.scene.findMany({
          where: {
            chapter: { workId: work.id },
            ...(textOf && { id: { in: [...textOf] } }),
          },
          select: { id: true, content: true, wordCount: true },
        })
      ).map(({ id, ...text }) => [id, text]),
    );
    return this.imageUrls.resolve(
      withShortSummaries({
        ...listed,
        chapters: listed.chapters.map((chapter) => ({
          ...chapter,
          scenes: chapter.scenes.map((scene) => ({
            ...scene,
            ...prose.get(scene.id),
          })),
        })),
      }),
    );
  }

  /**
   * A compact index of everything a reader can open, for in-browser search
   * and link previews. One request per world; no bodies, only excerpts.
   */
  async searchIndex(slug: string) {
    const project = await this.projects.findPublicBySlug(slug);
    const projectId = project.id;
    const [entities, lore, events, plotlines, works, scenes] =
      await Promise.all([
        this.prisma.entity.findMany({
          where: { projectId },
          orderBy: { name: "asc" },
          select: {
            ...entityRef,
            item: { select: { itemType: { select: { name: true } } } },
            names: {
              where: { secret: false },
              orderBy: { position: "asc" },
              select: { id: true, name: true },
            },
          },
        }),
        this.prisma.loreArticle.findMany({
          where: { projectId },
          orderBy: { title: "asc" },
          select: {
            id: true,
            title: true,
            slug: true,
            category: { select: { name: true } },
            content: true,
          },
        }),
        this.prisma.timelineEvent.findMany({
          where: { projectId },
          orderBy: { sortOrder: "asc" },
          select: {
            id: true,
            name: true,
            date: true,
            dateWritten: true,
            description: true,
          },
        }),
        this.prisma.plotline.findMany({
          where: { projectId },
          orderBy: { sortOrder: "asc" },
          select: { id: true, name: true, slug: true, description: true },
        }),
        this.prisma.work.findMany({
          where: { projectId },
          orderBy: { releaseOrder: "asc" },
          select: { id: true, title: true, slug: true, synopsis: true },
        }),
        this.prisma.scene.findMany({
          where: { chapter: { work: { projectId } } },
          orderBy: [
            { chapter: { work: { releaseOrder: "asc" } } },
            { chapter: { sequenceNumber: "asc" } },
            { sequenceNumber: "asc" },
          ],
          select: {
            id: true,
            title: true,
            sequenceNumber: true,
            description: true,
            chapter: {
              select: {
                id: true,
                sequenceNumber: true,
                work: { select: { title: true, slug: true, format: true } },
              },
            },
          },
        }),
      ]);
    const cutoff = await loadHiddenForReader(
      this.prisma,
      projectId,
      PUBLIC_READER,
    );

    // Entities in the order of the names they go by at the cutoff.
    const entityEntries = showAsOf(
      cutoff,
      entities.map((entity) => ({
        kind: "entity" as const,
        id: entity.id,
        slug: entity.slug,
        title: entity.name,
        entityType: entity.type,
        label: entity.item?.itemType?.name ?? null,
        otherNames: entity.names
          .filter((n) => !hides(cutoff, "names", n.id))
          .map((n) => n.name),
        summary: excerpt(entity.summary, 160),
        imageUrl: entity.imageUrl,
      })),
    ).sort((a, b) => (cutoff ? a.title.localeCompare(b.title) : 0));

    return this.imageUrls.resolve([
      ...entityEntries,
      ...lore
        .filter((article) => !hides(cutoff, "lore", article.id))
        .map((article) => ({
          kind: "lore" as const,
          id: article.id,
          slug: article.slug,
          title: article.title,
          label: article.category?.name ?? null,
          summary: excerpt(article.content, 160),
        })),
      ...events
        .filter((event) => !hides(cutoff, "events", event.id))
        .map((event) => ({
          kind: "event" as const,
          id: event.id,
          title: event.name,
          label: eventReference(event).date,
          summary: excerpt(event.description, 160),
        })),
      ...plotlines.map((plotline) => ({
        kind: "plotline" as const,
        id: plotline.id,
        slug: plotline.slug,
        title: plotline.name,
        summary: excerpt(plotline.description, 160),
      })),
      ...works.map((work) => ({
        kind: "work" as const,
        id: work.id,
        slug: work.slug,
        title: work.title,
        summary: excerpt(work.synopsis, 160),
      })),
      ...scenes
        .filter((scene) => !hides(cutoff, "scenes", scene.id))
        .map((scene) => ({
          kind: "scene" as const,
          id: scene.id,
          title: scene.title ?? `Scene ${shownNumber(cutoff, scene)}`,
          workSlug: scene.chapter.work.slug,
          label: `${scene.chapter.work.title}, ${partNouns(scene.chapter.work.format).one} ${shownNumber(cutoff, scene.chapter)}`,
          summary: excerpt(scene.description, 160),
        })),
    ]);
  }
}

/**
 * An entity article's lists without what the cutoff hides: later names,
 * status changes, relationships, events, lore, scenes, and plot points. A
 * name or relationship that ends after the cutoff reads as still running.
 */
function shownAsOfCutoff<
  E extends {
    names: { id: string }[];
    statuses: { id: string }[];
    sourceRelationships: { id: string }[];
    targetRelationships: { id: string }[];
    timelineEventEntities: { timelineEvent: { id: string } }[];
    loreArticleEntities: { loreArticle: { id: string } }[];
    sceneCharacters: { scene: { id: string } }[];
    locationScenes: { id: string }[];
    sceneSettings: { scene: { id: string } }[];
    plotPointEntities: { plotPoint: { id: string } }[];
  },
>(entity: E, cutoff: StoryCutoff | null): E {
  if (!cutoff) return entity;
  const openEnd = <R extends { id: string }>(row: R, open: Set<string>): R =>
    open.has(row.id)
      ? {
          ...row,
          endEvent: null,
          endEventId: null,
          endDate: null,
          endDateValue: null,
          endDateWritten: null,
          endDetachedEventId: null,
        }
      : row;
  return {
    ...entity,
    names: entity.names
      .filter((n) => !cutoff.names.has(n.id))
      .map((n) => openEnd(n, cutoff.openNames)),
    statuses: entity.statuses.filter((s) => !cutoff.statuses.has(s.id)),
    sourceRelationships: entity.sourceRelationships
      .filter((r) => !cutoff.relationships.has(r.id))
      .map((r) => openEnd(r, cutoff.openRelationships)),
    targetRelationships: entity.targetRelationships
      .filter((r) => !cutoff.relationships.has(r.id))
      .map((r) => openEnd(r, cutoff.openRelationships)),
    timelineEventEntities: entity.timelineEventEntities.filter(
      (l) => !cutoff.events.has(l.timelineEvent.id),
    ),
    loreArticleEntities: entity.loreArticleEntities.filter(
      (l) => !cutoff.lore.has(l.loreArticle.id),
    ),
    sceneCharacters: entity.sceneCharacters.filter(
      (l) => !cutoff.scenes.has(l.scene.id),
    ),
    locationScenes: entity.locationScenes.filter(
      (s) => !cutoff.scenes.has(s.id),
    ),
    sceneSettings: entity.sceneSettings.filter(
      (l) => !cutoff.scenes.has(l.scene.id),
    ),
    plotPointEntities: entity.plotPointEntities.filter(
      (l) => !cutoff.plotPoints.has(l.plotPoint.id),
    ),
  };
}
