import { visiblePronouns } from "../entities/pronouns";
import { withCastNamesAndAges } from "../entities/entity-moments";
import { Injectable, NotFoundException } from "@nestjs/common";
import type { EntityType, Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ancestorsOf } from "../lore/lore.service";
import { infoboxOf } from "../lore/infobox";
import { ProjectsService } from "./projects.service";
import {
  fieldsForKind,
  readFieldSchema,
  referencedEntityIds,
} from "../entity-field-schemas/field-schema";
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
import { resolveEntitySlug } from "../entities/entity-slugs";
import { loadEntityLives } from "../entities/entity-life";
import {
  relationshipCore,
  relationshipCoreSelect,
  relationshipEntityIds,
} from "../relationships/relationship-view";
import { calendarLabels, timelineMode } from "../timeline/era-calendar";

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
  character: { select: { species: true, role: true } },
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
    select: { name: true },
  },
} as const;

const sceneRef = {
  id: true,
  title: true,
  sequenceNumber: true,
  chapter: {
    select: {
      title: true,
      sequenceNumber: true,
      work: { select: { title: true, slug: true } },
    },
  },
} as const;

const entityArticleSelect = {
  ...entityListSelect,
  names: publicEntityNamesInclude,
  statuses: publicEntityStatusesInclude,
  description: true,
  backstory: true,
  notes: true,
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

/** Plain-text preview of a markdown body, for list rows and search. */
export function excerpt(markdown: string | null | undefined, max = 180) {
  if (!markdown) return null;
  const text = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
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

/**
 * JSONB field columns are untyped, and older rows stored a JSON string where
 * an object belongs (repaired by migration 20261130200000). Readers expect an
 * object, so anything else is served as an empty one.
 */
function jsonObject(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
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
      this.prisma.entity.groupBy({
        by: ["type"],
        where: { projectId },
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
          _count: { select: { items: true } },
        },
      }),
      this.prisma.item.count({
        where: { itemTypeId: null, entity: { projectId } },
      }),
      Promise.all([
        this.prisma.loreArticle.count({ where: { projectId } }),
        this.prisma.timelineEvent.count({ where: { projectId } }),
        this.prisma.era.count({ where: { projectId } }),
        this.prisma.relationship.count({ where: { projectId } }),
        this.prisma.plotline.count({ where: { projectId } }),
        this.prisma.work.count({ where: { projectId } }),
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
      ...itemTypes.map((itemType) => ({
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

    const [lore, events, eras, relationships, plotlines, works] = counts;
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
      counts: { lore, events, eras, relationships, plotlines, works },
      // The wiki labels custom-calendar dates from their values, so they
      // follow the calendar's current labels.
      calendar: {
        mode: timelineMode(project.timelineMode),
        ...calendarLabels(project),
        start: project.timelineStart,
        end: project.timelineEnd,
      },
    };
  }

  async listEntities(slug: string, filter: EntityListFilter) {
    const project = await this.projects.findPublicBySlug(slug);
    const entities = await this.prisma.entity.findMany({
      where: {
        projectId: project.id,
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
    return this.imageUrls.resolve(entities);
  }

  /**
   * An entity's article. A former slug or the slug form of a public other
   * name also finds it (see resolveEntitySlug); `slug` in the result is the
   * current one, which the wiki redirects to.
   */
  async entityArticle(slug: string, entitySlug: string) {
    const project = await this.projects.findPublicBySlug(slug);
    const id = await resolveEntitySlug(this.prisma, project.id, entitySlug, {
      includeSecretNames: false,
    });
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
            select: { fieldSchema: true },
          });

    const fullSchema = readFieldSchema(
      entity.type === "ITEM"
        ? entity.item?.itemType?.fieldSchema
        : builtInSchema?.fieldSchema,
    );
    // Fields of another kind, and values kept from one, aren't shown.
    const fieldSchema =
      entity.type === "ITEM"
        ? fullSchema
        : fieldsForKind(fullSchema, entity.kind);
    const hiddenKeys = new Set(
      fullSchema.filter((f) => !fieldSchema.includes(f)).map((f) => f.key),
    );
    const shownFields = (value: unknown) =>
      Object.fromEntries(
        Object.entries(jsonObject(value)).filter(
          ([key]) => !hiddenKeys.has(key),
        ),
      );
    const fieldValues = shownFields(
      entity.character?.customFields ??
        entity.location?.customFields ??
        entity.organization?.customFields ??
        entity.item?.fields,
    );
    // entity_ref values are stored as ids; the infobox links them by name.
    const refIds = referencedEntityIds(fieldSchema, fieldValues);
    const fieldEntities = refIds.length
      ? await this.prisma.entity.findMany({
          where: { projectId: project.id, id: { in: refIds } },
          select: { id: true, name: true, slug: true, type: true },
        })
      : [];

    const {
      gallery,
      names,
      statuses,
      sourceRelationships,
      targetRelationships,
      sceneSettings,
      ...rest
    } = entity;
    const calendar = await loadStatusCalendar(this.prisma, project.id);
    const lives = await loadEntityLives(
      this.prisma,
      project.id,
      relationshipEntityIds([...sourceRelationships, ...targetRelationships]),
      { includeSecret: false, calendar },
    );
    return this.imageUrls.resolve({
      ...rest,
      sourceRelationships: sourceRelationships.map((row) => ({
        ...relationshipCore(row, calendar, lives),
        targetEntity: row.targetEntity,
      })),
      targetRelationships: targetRelationships.map((row) => ({
        ...relationshipCore(row, calendar, lives),
        sourceEntity: row.sourceEntity,
      })),
      names: names.map((row) => publicEntityNameView(row, calendar)),
      statuses: publicStatusChangeViews(statuses, calendar),
      locationScenes: [
        ...entity.locationScenes,
        ...sceneSettings.map((setting) => setting.scene),
      ],
      gallery: gallery.map(({ image, cropX, cropY, ...entry }) => ({
        ...entry,
        crop: cropOf({ cropX, cropY }),
        url: this.imageUrls.urlFor(entry.imageId),
        width: image.width,
        height: image.height,
      })),
      loreArticleEntities: entity.loreArticleEntities.map((link) => ({
        loreArticle: {
          ...link.loreArticle,
          category: link.loreArticle.category?.name ?? null,
        },
      })),
      character: entity.character && {
        ...entity.character,
        pronouns: visiblePronouns(
          project.usePronouns,
          entity.character.pronouns,
        ),
        customFields: shownFields(entity.character.customFields),
      },
      location: entity.location && {
        ...entity.location,
        customFields: shownFields(entity.location.customFields),
      },
      organization: entity.organization && {
        ...entity.organization,
        customFields: shownFields(entity.organization.customFields),
      },
      item: entity.item && {
        ...entity.item,
        fields: jsonObject(entity.item.fields),
      },
      fieldSchema,
      fieldEntities,
    });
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
    const lives = await loadEntityLives(this.prisma, project.id, "all", {
      includeSecret: false,
      calendar,
    });
    return this.imageUrls.resolve(
      rows.map((row) => ({
        ...relationshipCore(row, calendar, lives),
        sourceEntity: row.sourceEntity,
        targetEntity: row.targetEntity,
      })),
    );
  }

  async listLore(slug: string) {
    const project = await this.projects.findPublicBySlug(slug);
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
        _count: { select: { entities: true } },
      },
    });
    return articles.map(({ content, category, ...article }) => ({
      ...article,
      category: category?.name ?? null,
      excerpt: excerpt(content),
    }));
  }

  /** The categories that order a public world's lore index. */
  async listLoreCategories(slug: string) {
    const project = await this.projects.findPublicBySlug(slug);
    return this.prisma.loreCategory.findMany({
      where: { projectId: project.id },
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
          select: { id: true, name: true, date: true, dateValue: true },
        },
        era: { select: { id: true, name: true, slug: true } },
        childArticles: {
          orderBy: { title: "asc" },
          select: {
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
    if (!article) throw new NotFoundException("Lore article not found");
    const { parentArticleId, category, infobox, childArticles, ...rest } =
      article;
    const ancestors = await ancestorsOf(this.prisma, parentArticleId);
    return this.imageUrls.resolve({
      ...rest,
      category: category?.name ?? null,
      infobox: infoboxOf(infobox),
      ancestors: ancestors.map(({ title, slug }) => ({ title, slug })),
      childArticles: childArticles.map((child) => ({
        ...child,
        category: child.category?.name ?? null,
      })),
    });
  }

  async storyboard(slug: string) {
    const project = await this.projects.findPublicBySlug(slug);
    const [plotlines, works] = await Promise.all([
      this.prisma.plotline.findMany({
        where: { projectId: project.id },
        orderBy: { sortOrder: "asc" },
        select: {
          id: true,
          name: true,
          slug: true,
          description: true,
          thematicStatement: true,
          plotPoints: {
            orderBy: { sequenceNumber: "asc" },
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
        where: { projectId: project.id },
        orderBy: { releaseOrder: "asc" },
        select: {
          id: true,
          title: true,
          slug: true,
          synopsis: true,
          status: true,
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
    return this.imageUrls.resolve({
      plotlines,
      // Every location of each scene, main first, as `locations`.
      works: works.map((work) => ({
        ...work,
        chapters: work.chapters.map((chapter) => ({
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
    });
  }

  async plotlineArticle(slug: string, plotlineSlug: string) {
    const project = await this.projects.findPublicBySlug(slug);
    const plotline = await this.prisma.plotline.findFirst({
      where: { projectId: project.id, slug: plotlineSlug },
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
          orderBy: { sequenceNumber: "asc" },
          select: {
            id: true,
            title: true,
            label: true,
            description: true,
            sequenceNumber: true,
            entities: { select: { entity: { select: entityRef } } },
            location: { select: entityRef },
            scene: { select: sceneRef },
            timelineEvent: { select: { id: true, name: true, date: true } },
          },
        },
      },
    });
    if (!plotline) throw new NotFoundException("Plotline not found");
    return this.imageUrls.resolve(plotline);
  }

  /**
   * A work with its chapters and scenes. Scene style notes and chapter notes
   * are never selected; scene prose and word counts only when the work
   * publishes its manuscript.
   */
  async workArticle(slug: string, workSlug: string) {
    const project = await this.projects.findPublicBySlug(slug);
    const work = await this.prisma.work.findFirst({
      where: { projectId: project.id, slug: workSlug },
      select: {
        id: true,
        title: true,
        slug: true,
        synopsis: true,
        status: true,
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
                    date: true,
                    dateValue: true,
                    endDate: true,
                    endDateValue: true,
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
    // Each cast member's name and age at the scene's event, from public
    // names and status changes only.
    const scenes = await withCastNamesAndAges(
      this.prisma,
      project.id,
      work.chapters.flatMap((chapter) => chapter.scenes),
      { includeSecret: false },
    );
    let next = 0;
    // Every location and plotline, main first, as `locations` and `plotlines`.
    const listed = {
      ...work,
      chapters: work.chapters.map((chapter) => ({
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
    if (!work.publishManuscript) return this.imageUrls.resolve(listed);

    const prose = new Map(
      (
        await this.prisma.scene.findMany({
          where: { chapter: { workId: work.id } },
          select: { id: true, content: true, wordCount: true },
        })
      ).map((scene) => [scene.id, scene]),
    );
    return this.imageUrls.resolve({
      ...listed,
      chapters: listed.chapters.map((chapter) => ({
        ...chapter,
        scenes: chapter.scenes.map((scene) => ({
          ...scene,
          content: prose.get(scene.id)?.content ?? null,
          wordCount: prose.get(scene.id)?.wordCount ?? 0,
        })),
      })),
    });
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
              select: { name: true },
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
          select: { id: true, name: true, date: true, description: true },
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
                sequenceNumber: true,
                work: { select: { title: true, slug: true } },
              },
            },
          },
        }),
      ]);

    return this.imageUrls.resolve([
      ...entities.map((entity) => ({
        kind: "entity" as const,
        id: entity.id,
        slug: entity.slug,
        title: entity.name,
        entityType: entity.type,
        label: entity.item?.itemType?.name ?? null,
        otherNames: entity.names.map((n) => n.name),
        summary: excerpt(entity.summary, 160),
        imageUrl: entity.imageUrl,
      })),
      ...lore.map((article) => ({
        kind: "lore" as const,
        id: article.id,
        slug: article.slug,
        title: article.title,
        label: article.category?.name ?? null,
        summary: excerpt(article.content, 160),
      })),
      ...events.map((event) => ({
        kind: "event" as const,
        id: event.id,
        title: event.name,
        label: event.date,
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
      ...scenes.map((scene) => ({
        kind: "scene" as const,
        id: scene.id,
        title: scene.title ?? `Scene ${scene.sequenceNumber}`,
        workSlug: scene.chapter.work.slug,
        label: `${scene.chapter.work.title}, chapter ${scene.chapter.sequenceNumber}`,
        summary: excerpt(scene.description, 160),
      })),
    ]);
  }
}
