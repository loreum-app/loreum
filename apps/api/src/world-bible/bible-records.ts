import { Injectable } from "@nestjs/common";
import {
  partNouns,
  WORK_FORMAT_RULES,
  type Relationship,
  type WorldBibleFact,
  type WorldBibleLink,
  type WorldBiblePicture,
  type WorldBiblePictures,
  type WorldBibleRecord,
  type WorldBibleTable,
  type WorldBibleValue,
} from "@loreum/types";
import type { Prisma, Project } from "../../generated/prisma/client";
import {
  entityNamesInclude,
  entityNameView,
  type EntityNameRow,
} from "../entities/entity-names";
import {
  dateLabel,
  entityStatusesInclude,
  loadStatusCalendar,
  statusChangeViews,
  type EntityStatusRow,
  type StatusCalendar,
} from "../entities/entity-statuses";
import { EntitiesService } from "../entities/entities.service";
import { visiblePronouns } from "../entities/pronouns";
import type {
  DescribedCell,
  DescribedField,
  FieldDefinition,
} from "../entity-field-schemas/field-schema";
import { EntityImageUrls } from "../images/entity-image-urls";
import { galleryInclude } from "../images/gallery-view";
import { infoboxOf } from "../lore/infobox";
import { pinsShownTo } from "../maps/map-contents";
import { PrismaService } from "../prisma/prisma.service";
import {
  openEraEnd,
  openEventEnd,
  shownRelationships,
} from "../projects/story-cutoff";
import {
  relationshipInclude,
  relationshipViews,
} from "../relationships/relationship-view";
import { withSectionsFor } from "../sections/section-reads";
import { customDateLabel } from "../timeline/era-calendar";
import type { Visibility } from "../world-access/visibility";
import type { BibleRecordKind, OutlineChapter } from "./bible-outline";

/*
 * The records of a bible, whole. Each kind is read with the rows a reader
 * may see, passed through Visibility.redact while the rows still have the
 * ids and field names it goes by, and only then given its shape.
 */

export interface RecordOptions {
  reader: Visibility;
  pictures: WorldBiblePictures;
  /** See WorldBibleDetail. */
  without: ReadonlySet<string>;
}

const linkSelect = { select: { id: true, name: true } } as const;

const entitySelect = {
  id: true,
  secret: true,
  type: true,
  kind: true,
  name: true,
  summary: true,
  description: true,
  backstory: true,
  notes: true,
  secrets: true,
  imageUrl: true,
  names: entityNamesInclude,
  statuses: entityStatusesInclude,
  character: {
    select: {
      species: true,
      age: true,
      gender: true,
      pronouns: true,
      role: true,
      voiceNotes: true,
      customFields: true,
    },
  },
  location: { select: { region: true, condition: true, customFields: true } },
  organization: {
    select: {
      ideology: true,
      territory: true,
      customFields: true,
      parentOrg: { select: { entity: linkSelect } },
    },
  },
  item: {
    select: {
      fields: true,
      itemType: {
        select: { name: true, fieldSchema: true, showSheetOnWiki: true },
      },
    },
  },
  entityTags: {
    orderBy: { tag: { name: "asc" } },
    select: { tag: { select: { id: true, name: true } } },
  },
  gallery: {
    orderBy: galleryInclude.orderBy,
    select: {
      imageId: true,
      label: true,
      caption: true,
      isProfile: true,
      image: { select: { width: true, height: true } },
    },
  },
} as const satisfies Prisma.EntitySelect;

type EntityRow = Prisma.EntityGetPayload<{ select: typeof entitySelect }>;

const BUILT_IN_LABELS = {
  CHARACTER: "Character",
  LOCATION: "Location",
  ORGANIZATION: "Organization",
  ITEM: "Item",
} as const;

const sentenceCase = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1);

const isEmpty = (value: WorldBibleValue) =>
  typeof value === "string" ? value.trim() === "" : value.length === 0;

/** Facts from label and value pairs, without the empty ones. */
function factsOf(
  pairs: [label: string, value: WorldBibleValue | null | undefined][],
): WorldBibleFact[] {
  return pairs.flatMap(([label, value]) =>
    value != null && !isEmpty(value) ? [{ label, value }] : [],
  );
}

/** A link to one record, or none to a record that is hidden or not set. */
const linkTo = (
  row: { id: string; name: string } | null | undefined,
): WorldBibleLink[] => (row ? [{ id: row.id, name: row.name }] : []);

const linksTo = (
  rows: { entity: { id: string; name: string } | null }[] | undefined,
): WorldBibleLink[] => (rows ?? []).flatMap((row) => linkTo(row.entity));

function cellValue(cell: DescribedCell | undefined): WorldBibleValue {
  if (!cell) return "";
  return cell.entity ? linkTo(cell.entity) : cell.display;
}

function tableOf(
  described: DescribedField,
  field: FieldDefinition | undefined,
): WorldBibleTable[] {
  const columns = field?.columns ?? [];
  if (!described.rows?.length || !columns.length) return [];
  return [
    {
      label: described.label,
      columns: columns.map((column) => column.label),
      rows: described.rows.map((row) => ({
        id: row.id,
        cells: columns.map((column) => cellValue(row.cells[column.key])),
      })),
    },
  ];
}

@Injectable()
export class BibleRecords {
  constructor(
    private prisma: PrismaService,
    private entities: EntitiesService,
    private imageUrls: EntityImageUrls,
  ) {}

  /** The records of a chapter, or of the slice of one, in its order. */
  async load(
    project: Project,
    { kind, ids }: Pick<OutlineChapter, "kind" | "ids">,
    options: RecordOptions,
  ): Promise<WorldBibleRecord[]> {
    const records = await this.loaders[kind](project, ids, options);
    const byId = new Map(records.map((record) => [record.id, record]));
    return ids.flatMap((id) => byId.get(id) ?? []);
  }

  private readonly loaders: Record<
    BibleRecordKind,
    (
      project: Project,
      ids: string[],
      options: RecordOptions,
    ) => Promise<WorldBibleRecord[]>
  > = {
    entity: (...args) => this.entityRecords(...args),
    lore: (...args) => this.loreRecords(...args),
    era: (...args) => this.eraRecords(...args),
    event: (...args) => this.eventRecords(...args),
    map: (...args) => this.mapRecords(...args),
    plotline: (...args) => this.plotlineRecords(...args),
    work: (...args) => this.workRecords(...args),
    quest: (...args) => this.questRecords(...args),
  };

  private async entityRecords(
    project: Project,
    ids: string[],
    options: RecordOptions,
  ): Promise<WorldBibleRecord[]> {
    const { reader, without } = options;
    const stored = await this.prisma.entity.findMany({
      where: { projectId: project.id, id: { in: ids } },
      select: entitySelect,
    });
    const rows = await reader.redact(
      await withSectionsFor(
        reader,
        this.prisma,
        "Entity",
        await this.imageUrls.resolve(stored),
      ),
    );
    const showsFacts = !without.has("facts");
    const [calendar, sheets, relationships] = await Promise.all([
      loadStatusCalendar(this.prisma, project.id),
      showsFacts
        ? this.entities.describeSheets(project.id, rows, reader)
        : null,
      without.has("relationships")
        ? null
        : this.relationshipsOf(project.id, ids, reader),
    ]);
    return rows.map((row) => {
      const sheet = sheets?.get(row.id);
      const fieldOf = new Map(sheet?.fields.map((field) => [field.key, field]));
      // Values kept from a field that was removed aren't printed.
      const described = (sheet?.described ?? []).filter((d) => !d.retired);
      const texts = [
        { field: "description", label: null, text: row.description },
        ...(without.has("backstory")
          ? []
          : [{ field: "backstory", label: "Backstory", text: row.backstory }]),
        ...(without.has("notes")
          ? []
          : [{ field: "notes", label: "Notes", text: row.notes }]),
        // Redacted for everyone but authors and a character's own player. The
        // id says whose secrets they are, so that redact lets that player's
        // copy keep them when it reads the finished chapter.
        {
          id: row.id,
          field: "secrets",
          label: "Secrets",
          text: row.secrets,
          secret: true,
        },
        {
          field: "voiceNotes",
          label: "Voice notes",
          text: row.character?.voiceNotes,
          secret: true,
        },
      ];
      return {
        id: row.id,
        name: row.name,
        line: row.kind ?? row.item?.itemType?.name ?? BUILT_IN_LABELS[row.type],
        secret: row.secret === true,
        summary: row.summary,
        names: (row.names as EntityNameRow[]).map((name) =>
          entityNameView(name, calendar),
        ),
        statuses: statusChangeViews(
          row.statuses as EntityStatusRow[],
          calendar,
        ),
        facts: showsFacts
          ? [
              ...factsOf(builtInFacts(row, project.usePronouns)),
              ...described.flatMap((field) =>
                field.rows
                  ? []
                  : factsOf([
                      [
                        field.label,
                        field.entity ? linkTo(field.entity) : field.display,
                      ],
                    ]),
              ),
            ]
          : [],
        tables: described.flatMap((field) =>
          tableOf(field, fieldOf.get(field.key)),
        ),
        pictures: this.picturesOf(row, options.pictures),
        texts: texts.flatMap(({ text, ...rest }) =>
          text ? [{ ...rest, text }] : [],
        ),
        sections: sectionsOf(row),
        relationships: relationships?.get(row.id) ?? [],
      };
    });
  }

  private picturesOf(
    row: EntityRow,
    wanted: WorldBiblePictures,
  ): WorldBiblePicture[] {
    if (wanted === "none") return [];
    const gallery = [...row.gallery].sort(
      (a, b) => Number(b.isProfile) - Number(a.isProfile),
    );
    // An address of a picture stored elsewhere shows while the gallery has
    // no profile picture (see effectiveImageUrl).
    const elsewhere =
      row.imageUrl && !gallery[0]?.isProfile
        ? [{ url: row.imageUrl, caption: null, width: null, height: null }]
        : [];
    const all = [
      ...elsewhere,
      ...gallery.map(({ imageId, caption, label, image }) => ({
        url: this.imageUrls.urlFor(imageId),
        caption: caption ?? label,
        width: image.width,
        height: image.height,
      })),
    ];
    return wanted === "all" ? all : row.imageUrl ? all.slice(0, 1) : [];
  }

  /** The relationships each of these entities has, oldest first. */
  private async relationshipsOf(
    projectId: string,
    ids: string[],
    reader: Visibility,
  ): Promise<Map<string, Relationship[]>> {
    const rows = await this.prisma.relationship.findMany({
      where: {
        projectId,
        ...reader.where.relationship(),
        OR: [{ sourceEntityId: { in: ids } }, { targetEntityId: { in: ids } }],
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      include: relationshipInclude,
    });
    const views = await reader.redact(
      await relationshipViews(
        this.prisma,
        projectId,
        shownRelationships(rows, reader.hidden),
        reader,
      ),
    );
    const byEntity = new Map<string, Relationship[]>();
    for (const view of views) {
      for (const id of new Set([view.sourceEntityId, view.targetEntityId])) {
        byEntity.set(id, [...(byEntity.get(id) ?? []), view]);
      }
    }
    return byEntity;
  }

  private async loreRecords(
    project: Project,
    ids: string[],
    { reader, without }: RecordOptions,
  ): Promise<WorldBibleRecord[]> {
    const stored = await this.prisma.loreArticle.findMany({
      where: { projectId: project.id, id: { in: ids } },
      select: {
        id: true,
        secret: true,
        title: true,
        content: true,
        infobox: true,
        category: { select: { name: true } },
        timelineEvent: linkSelect,
        era: linkSelect,
        entities: {
          orderBy: { entity: { name: "asc" } },
          select: { entity: linkSelect },
        },
      },
    });
    const rows = await reader.redact(
      await withSectionsFor(reader, this.prisma, "LoreArticle", stored),
    );
    return rows.map((row) => ({
      id: row.id,
      name: row.title,
      line: row.category?.name ?? null,
      secret: row.secret === true,
      facts: without.has("facts")
        ? []
        : [
            ...infoboxOf(row.infobox)
              .filter((fact) => fact.value.trim())
              .map((fact) => ({ ...fact, markdown: true })),
            ...factsOf([
              ["Era", linkTo(row.era)],
              ["Event", linkTo(row.timelineEvent)],
              ["About", linksTo(row.entities)],
            ]),
          ],
      texts: row.content
        ? [{ field: "content", label: null, text: row.content }]
        : [],
      sections: sectionsOf(row),
    }));
  }

  private async eraRecords(
    project: Project,
    ids: string[],
    { reader }: RecordOptions,
  ): Promise<WorldBibleRecord[]> {
    const calendar = await loadStatusCalendar(this.prisma, project.id);
    const stored = await this.prisma.era.findMany({
      where: { projectId: project.id, id: { in: ids } },
      select: {
        id: true,
        secret: true,
        name: true,
        description: true,
        startDate: true,
        endDate: true,
      },
    });
    const rows = await reader.redact(
      stored.map((era) => openEraEnd(era, reader.hidden)),
    );
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      line: eraDates(row, calendar),
      secret: row.secret === true,
      facts: [],
      texts: row.description
        ? [{ field: "description", label: null, text: row.description }]
        : [],
    }));
  }

  private async eventRecords(
    project: Project,
    ids: string[],
    { reader, without }: RecordOptions,
  ): Promise<WorldBibleRecord[]> {
    const calendar = await loadStatusCalendar(this.prisma, project.id);
    const stored = await this.prisma.timelineEvent.findMany({
      where: { projectId: project.id, id: { in: ids } },
      select: {
        id: true,
        secret: true,
        name: true,
        description: true,
        date: true,
        dateValue: true,
        endDate: true,
        endDateValue: true,
        era: linkSelect,
        location: linkSelect,
        travelledFrom: linkSelect,
        entities: {
          orderBy: { entity: { name: "asc" } },
          select: { entity: linkSelect },
        },
      },
    });
    const rows = await reader.redact(
      await withSectionsFor(
        reader,
        this.prisma,
        "TimelineEvent",
        stored.map((event) => openEventEnd(event, reader.hidden)),
      ),
    );
    return rows.map((row) => {
      const start = dateLabel(row.date, row.dateValue, calendar);
      const end = dateLabel(row.endDate, row.endDateValue, calendar);
      return {
        id: row.id,
        name: row.name,
        line: end && end !== start ? `${start} to ${end}` : start,
        secret: row.secret === true,
        facts: without.has("facts")
          ? []
          : factsOf([
              ["Era", linkTo(row.era)],
              ["From", linkTo(row.travelledFrom)],
              [row.travelledFrom ? "To" : "Place", linkTo(row.location)],
              ["Who", linksTo(row.entities)],
            ]),
        texts: row.description
          ? [{ field: "description", label: null, text: row.description }]
          : [],
        sections: sectionsOf(row),
      };
    });
  }

  private async mapRecords(
    project: Project,
    ids: string[],
    { reader, pictures }: RecordOptions,
  ): Promise<WorldBibleRecord[]> {
    const rows = await reader.redact(
      await this.prisma.map.findMany({
        where: { projectId: project.id, id: { in: ids } },
        select: {
          id: true,
          name: true,
          imageId: true,
          width: true,
          height: true,
          location: linkSelect,
        },
      }),
    );
    const pins = await this.pinsOf(
      rows.map((row) => row.id),
      reader,
    );
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      line: null,
      facts: factsOf([["Map of", linkTo(row.location)]]),
      texts: [],
      pictures:
        pictures === "none" || !row.imageId
          ? []
          : [
              {
                url: this.imageUrls.urlFor(row.imageId),
                caption: null,
                width: row.width,
                height: row.height,
              },
            ],
      pins: pins.get(row.id) ?? [],
    }));
  }

  /** The places a reader sees on each of these maps, by the names shown. */
  private async pinsOf(
    mapIds: string[],
    reader: Visibility,
  ): Promise<Map<string, NonNullable<WorldBibleRecord["pins"]>>> {
    const placements = await reader.redact(
      await this.prisma.mapPlacement.findMany({
        where: { mapId: { in: mapIds }, ...pinsShownTo(reader) },
        select: { mapId: true, x: true, y: true, entity: linkSelect },
      }),
    );
    const byMap = new Map<string, NonNullable<WorldBibleRecord["pins"]>>();
    for (const { mapId, x, y, entity } of placements) {
      byMap.set(mapId, [...(byMap.get(mapId) ?? []), { ...entity, x, y }]);
    }
    for (const pins of byMap.values()) {
      pins.sort(
        (a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1),
      );
    }
    return byMap;
  }

  private async plotlineRecords(
    project: Project,
    ids: string[],
    { reader }: RecordOptions,
  ): Promise<WorldBibleRecord[]> {
    const rows = await reader.redact(
      await this.prisma.plotline.findMany({
        where: { projectId: project.id, id: { in: ids } },
        select: {
          id: true,
          name: true,
          description: true,
          thematicStatement: true,
          parentPlotline: linkSelect,
          plotPoints: {
            orderBy: [{ sequenceNumber: "asc" }, { id: "asc" }],
            select: {
              id: true,
              title: true,
              label: true,
              description: true,
              timelineEvent: linkSelect,
              location: linkSelect,
              entities: {
                orderBy: { entity: { name: "asc" } },
                select: { entity: linkSelect },
              },
            },
          },
        },
      }),
    );
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      line: null,
      facts: factsOf([
        ["Part of", linkTo(row.parentPlotline)],
        ["Theme", row.thematicStatement],
      ]),
      texts: row.description
        ? [{ field: "description", label: null, text: row.description }]
        : [],
      groups: row.plotPoints.length
        ? [
            {
              id: row.id,
              name: null,
              notes: null,
              entries: row.plotPoints.map((point) => ({
                id: point.id,
                name: point.title || point.label || "Untitled",
                facts: factsOf([
                  ["Event", linkTo(point.timelineEvent)],
                  ["Place", linkTo(point.location)],
                  ["Who", linksTo(point.entities)],
                ]),
                text: point.description,
              })),
            },
          ]
        : [],
    }));
  }

  private async workRecords(
    project: Project,
    ids: string[],
    { reader, without }: RecordOptions,
  ): Promise<WorldBibleRecord[]> {
    const showsNotes = !reader.restricted && !without.has("notes");
    const rows = await reader.redact(
      await this.prisma.work.findMany({
        where: { projectId: project.id, id: { in: ids } },
        select: {
          id: true,
          title: true,
          synopsis: true,
          format: true,
          chapters: {
            orderBy: [{ sequenceNumber: "asc" }, { id: "asc" }],
            select: {
              id: true,
              title: true,
              notes: true,
              scenes: {
                orderBy: [{ sequenceNumber: "asc" }, { id: "asc" }],
                select: {
                  id: true,
                  title: true,
                  description: true,
                  location: linkSelect,
                  settings: {
                    orderBy: { position: "asc" },
                    select: { entity: linkSelect },
                  },
                  timelineEvent: linkSelect,
                  characters: {
                    orderBy: { entity: { name: "asc" } },
                    select: { isPov: true, entity: linkSelect },
                  },
                },
              },
            },
          },
        },
      }),
    );
    return rows.map((row) => ({
      id: row.id,
      name: row.title,
      line: WORK_FORMAT_RULES[row.format].label,
      facts: [],
      texts: row.synopsis
        ? [{ field: "synopsis", label: null, text: row.synopsis }]
        : [],
      groups: row.chapters.map((chapter, index) => ({
        id: chapter.id,
        name:
          chapter.title ||
          `${sentenceCase(partNouns(row.format).one)} ${index + 1}`,
        // The public wiki never shows an author's notes on a chapter.
        notes: showsNotes ? chapter.notes : null,
        entries: chapter.scenes.map((scene, at) => ({
          id: scene.id,
          name: scene.title || `Scene ${at + 1}`,
          facts: factsOf([
            ["Event", linkTo(scene.timelineEvent)],
            ["Place", [...linkTo(scene.location), ...linksTo(scene.settings)]],
            [
              "Point of view",
              linksTo(scene.characters.filter((cast) => cast.isPov)),
            ],
            [
              "Also there",
              linksTo(scene.characters.filter((cast) => !cast.isPov)),
            ],
          ]),
          text: scene.description,
        })),
      })),
    }));
  }

  private async questRecords(
    project: Project,
    ids: string[],
    { reader, without }: RecordOptions,
  ): Promise<WorldBibleRecord[]> {
    const rows = await reader.redact(
      await this.prisma.quest.findMany({
        where: { projectId: project.id, id: { in: ids } },
        select: {
          id: true,
          name: true,
          summary: true,
          status: true,
          reward: true,
          giver: linkSelect,
        },
      }),
    );
    // The rest of a quest is the author's: see PlayerQuest.
    const plans = new Map(
      reader.restricted
        ? []
        : (
            await this.prisma.quest.findMany({
              where: { projectId: project.id, id: { in: ids } },
              select: {
                id: true,
                notes: true,
                recommendedLevel: true,
                shownToPlayers: true,
                location: linkSelect,
                chapter: {
                  select: { title: true, work: { select: { title: true } } },
                },
              },
            })
          ).map((plan) => [plan.id, plan] as const),
    );
    return rows.map((row) => {
      const plan = plans.get(row.id);
      return {
        id: row.id,
        name: row.name,
        line: null,
        questStatus: row.status,
        secret: plan?.shownToPlayers === false,
        facts: factsOf([
          ["Given by", linkTo(row.giver)],
          ["Reward", row.reward],
          ["Place", linkTo(plan?.location)],
          ["Recommended level", plan?.recommendedLevel],
          [
            "Part of",
            plan?.chapter &&
              `${plan.chapter.title}, ${plan.chapter.work.title}`,
          ],
        ]),
        texts: [
          ...(row.summary
            ? [{ field: "summary", label: null, text: row.summary }]
            : []),
          ...(plan?.notes && !without.has("notes")
            ? [
                {
                  field: "notes",
                  label: "Notes",
                  text: plan.notes,
                  secret: true,
                },
              ]
            : []),
        ],
      };
    });
  }
}

/** The secret sections withSectionsFor adds for authors, and nobody else. */
function sectionsOf(row: {
  sections?: { id: string; body: string }[];
}): { id: string; body: string }[] | undefined {
  return row.sections?.map(({ id, body }) => ({ id, body }));
}

function builtInFacts(
  row: EntityRow,
  usePronouns: boolean,
): [string, WorldBibleValue | null | undefined][] {
  const { character, location, organization } = row;
  return [
    ["Species", character?.species],
    ["Role", character?.role && sentenceCase(character.role)],
    ["Age", character?.age],
    ["Gender", character?.gender],
    ["Pronouns", character && visiblePronouns(usePronouns, character.pronouns)],
    ["Region", location?.region],
    [
      "Condition",
      location?.condition &&
        sentenceCase(location.condition.replaceAll("_", " ")),
    ],
    ["Part of", linkTo(organization?.parentOrg?.entity)],
    ["Territory", organization?.territory],
    ["Ideology", organization?.ideology],
    ["Tags", row.entityTags.map(({ tag }) => tag.name).join(", ")],
  ];
}

/** When an era runs; without its end while it goes past the story cutoff. */
function eraDates(
  era: { startDate: number; endDate: number | null },
  calendar: StatusCalendar,
): string {
  // A standard calendar's eras are years, with a fraction for the day.
  const label = (value: number) =>
    calendar.mode === "custom"
      ? customDateLabel(value, calendar.labels)
      : String(Math.floor(value));
  return era.endDate === null
    ? `From ${label(era.startDate)}`
    : `${label(era.startDate)} to ${label(era.endDate)}`;
}
