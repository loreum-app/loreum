import {
  meaningText,
  calculatedValues,
  factPhrase,
  formatFieldValue,
  isTableRows,
  type CalculatedValues,
} from "@loreum/references";
import {
  WORK_FORMAT_RULES,
  type StoryCondition,
  type StoryOutcome,
  type TableColumn,
} from "@loreum/types";
import type { Prisma } from "../../../generated/prisma/client";
import { RELATIONSHIP_FAMILY } from "../../audit/describe-entry";
import {
  dateText,
  endOf,
  eraBoundText,
  startOf,
  statusCalendarOf,
  type StoredDate,
} from "../../timeline/era-calendar";
import {
  fieldsForKind,
  linkedIds,
  readFieldSchema,
  type FieldDefinition,
} from "../../entity-field-schemas/field-schema";
import {
  loadLinkedRecords,
  type LoadedLinks,
} from "../../entity-field-schemas/linked-records";
import { infoboxOf } from "../../lore/infobox";
import { conversationOutlines } from "../../quests/conversation-outlines";
import { inReadingOrder } from "../../quests/line-rules";
import { inWorld } from "../../quests/linked-records";
import { pathsFrom, questSelect, withinWorld } from "../../quests/quest-view";
import { loadPrefixes } from "../../references/reference-index";
import { factUsesSelect, usesView } from "../../story-facts/fact-uses";
import { Visibility } from "../../world-access/visibility";
import { FileNames, safeFileName } from "./file-names";
import { withSpeciesNames } from "../../entities/species-link";
import { pages } from "./pages";
import { exportedText } from "./plain-text";
import { MAX_ZIP_FILES, type ZipStream } from "./zip-stream";

type Tx = Prisma.TransactionClient;

const BATCH = 100;
/** Records whose files hold long texts, or many rows, are read a few at a time. */
const LONG_BATCH = 20;
const byId = { id: "asc" } as const;

interface Section {
  id: string;
  body: string;
}

/** The files that aren't one per record: README, style guide, and so on. */
const FIXED_FILES = 10;

/** How many records get a file of their own, to compare with MAX_MARKDOWN_RECORDS. */
export async function markdownRecordCount(
  tx: Tx,
  projectId: string,
  noteWhere: Prisma.MemberNoteWhereInput,
): Promise<number> {
  const where = { projectId };
  const counts = [
    await tx.entity.count({ where }),
    await tx.loreArticle.count({ where }),
    await tx.plotline.count({ where }),
    await tx.work.count({ where }),
    await tx.chapter.count({ where }),
    await tx.quest.count({ where }),
    await tx.conversation.count({ where }),
    await tx.memberNote.count({ where: noteWhere }),
  ];
  return counts.reduce((total, count) => total + count, 0);
}

export const MAX_MARKDOWN_RECORDS = MAX_ZIP_FILES - FIXED_FILES;

/** A name or short value on one line, so it can't end the line it is in. */
const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();
const cell = (value: string) => oneLine(value).replaceAll("|", "\\|");

/** Blocks of Markdown with a blank line between them; empty ones left out. */
function markdown(...blocks: (string | null | undefined | false)[]): string {
  const kept = blocks.flatMap((block) => (block ? [block.trim()] : []));
  return `${kept.filter(Boolean).join("\n\n")}\n`;
}

const heading = (level: number, title: string, text: string) =>
  text.trim() && `${"#".repeat(level)} ${title}\n\n${text.trim()}`;

const facts = (rows: (readonly [string, string | null | undefined])[]) =>
  rows
    .flatMap(([label, value]) =>
      value ? [`- **${oneLine(label)}:** ${oneLine(value)}`] : [],
    )
    .join("\n");

/** Conditions and outcomes after a path or line, such as " (only if: X)". */
function usesText({
  conditions,
  outcomes,
}: {
  conditions: readonly StoryCondition[];
  outcomes: readonly StoryOutcome[];
}): string {
  const said = (list: readonly (StoryCondition | StoryOutcome)[]) =>
    list.map((use) => oneLine(factPhrase(use))).join("; ");
  const notes = [
    ...(conditions.length ? [`only if: ${said(conditions)}`] : []),
    ...(outcomes.length ? [`then: ${said(outcomes)}`] : []),
  ];
  return notes.length ? ` (${notes.join("; ")})` : "";
}

/**
 * Writes a world as Markdown files to read or to open in a notes app: one
 * per character, article, chapter, quest, and so on. Everything an owner
 * reads is included, secrets too, and marked as secret.
 */
export async function writeMarkdown(
  tx: Tx,
  project: Prisma.ProjectGetPayload<{ include: { styleGuide: true } }>,
  options: { exportedAt: Date; noteWhere: Prisma.MemberNoteWhereInput },
  zip: ZipStream,
): Promise<void> {
  const projectId = project.id;
  const calendar = statusCalendarOf(project);
  const prefixes = await loadPrefixes(tx, projectId);
  const names = new FileNames();
  const shown = (value: string | null | undefined, sections: Section[] = []) =>
    exportedText(value, sections, true, prefixes);
  const file = (folder: string, name: string, text: string) =>
    zip.file(names.path(folder, name, "md"), text);

  await zip.file(
    "README.md",
    markdown(
      `# ${oneLine(project.name)}`,
      shown(project.description),
      `Exported from Loreum on ${options.exportedAt.toISOString().slice(0, 10)}.`,
      "**This export contains secrets.** It has every secret record, secret section, and private note of the world that its exporter can read. Check what you share.",
      "Maps, images, comments, and who knows what are not in these files. The JSON export has them.",
    ),
  );

  const guide = project.styleGuide;
  const guideText =
    guide &&
    markdown(
      facts([
        ["Point of view", guide.pov],
        ["Tense", guide.tense],
      ]),
      heading(2, "Voice", shown(guide.voice)),
      heading(2, "Tone", shown(guide.tone)),
      heading(2, "Pacing", shown(guide.pacing)),
      heading(2, "Dialogue", shown(guide.dialogueRules)),
      heading(2, "Prose", shown(guide.proseStyle)),
      heading(2, "Vocabulary", shown(guide.vocabulary)),
      heading(2, "Other rules", shown(guide.customRules)),
    );
  if (guideText?.trim()) {
    await file("", "style-guide", markdown("# Style guide", guideText));
  }

  await writeEntities();
  await writeRelationships();
  await writeTimeline();
  await writeLore();
  await writeStoryboard();
  await writeStoryFacts();
  await writeQuests();
  await writeNotes();

  async function writeStoryFacts() {
    const rows = await tx.storyFact.findMany({
      where: { projectId },
      orderBy: [{ nameKey: "asc" }, byId],
    });
    if (!rows.length) return;
    const types = { BOOLEAN: "yes or no", NUMBER: "number", TEXT: "text" };
    const start = ({ type, startValue }: (typeof rows)[number]) =>
      type === "BOOLEAN" ? (startValue === "true" ? "yes" : "no") : startValue;
    await file(
      "",
      "story-facts",
      markdown(
        "# Story facts",
        ...rows.map((fact) =>
          markdown(
            `## ${oneLine(fact.name)}`,
            facts([
              ["Type", types[fact.type]],
              ["At the start", start(fact)],
            ]),
            fact.description,
          ),
        ),
      ),
    );
  }

  async function writeEntities() {
    const builtIn = new Map(
      (await tx.entityFieldSchema.findMany({ where: { projectId } })).map(
        (row) => [row.entityType, readFieldSchema(row.fieldSchema)],
      ),
    );
    const itemTypes = await tx.itemType.findMany({
      where: { projectId },
      orderBy: byId,
    });
    const groups: {
      folder: string;
      type: string;
      where: Prisma.EntityWhereInput;
      schema: FieldDefinition[];
    }[] = [
      {
        folder: "characters",
        type: "Character",
        where: { type: "CHARACTER" },
        schema: builtIn.get("CHARACTER") ?? [],
      },
      {
        folder: "locations",
        type: "Location",
        where: { type: "LOCATION" },
        schema: builtIn.get("LOCATION") ?? [],
      },
      {
        folder: "organizations",
        type: "Organization",
        where: { type: "ORGANIZATION" },
        schema: builtIn.get("ORGANIZATION") ?? [],
      },
      ...itemTypes.map((type) => ({
        // Under one folder, so a type named "Lore" doesn't share another's.
        folder: `types/${safeFileName(type.slug)}`,
        type: type.name,
        where: {
          type: "ITEM",
          item: { itemTypeId: type.id },
        } satisfies Prisma.EntityWhereInput,
        schema: readFieldSchema(type.fieldSchema),
      })),
      {
        folder: "types/untyped",
        type: "Entry without a type",
        where: {
          type: "ITEM",
          OR: [{ item: null }, { item: { itemTypeId: null } }],
        },
        schema: [],
      },
    ];
    for (const { folder, type, where, schema } of groups) {
      const batches = pages(BATCH, (after) =>
        tx.entity.findMany({
          where: { ...where, projectId, id: { gt: after } },
          orderBy: byId,
          take: BATCH,
          include: {
            character: true,
            location: true,
            organization: {
              include: {
                parentOrg: { include: { entity: { select: { name: true } } } },
              },
            },
            item: { select: { fields: true } },
            names: {
              orderBy: { position: "asc" },
              include: { startEvent: true, endEvent: true },
            },
            statuses: {
              orderBy: { position: "asc" },
              include: { event: true },
            },
            textSections: { select: { id: true, body: true } },
            entityTags: { select: { tag: { select: { name: true } } } },
          },
        }),
      );
      for await (const batch of batches) {
        const values = new Map(
          batch.map((row) => {
            const stored =
              row.item?.fields ??
              (row.character ?? row.location ?? row.organization)?.customFields;
            return [
              row.id,
              stored && typeof stored === "object" && !Array.isArray(stored)
                ? (stored as Record<string, unknown>)
                : {},
            ];
          }),
        );
        const loaded = await loadLinkedRecords(
          tx,
          projectId,
          schema,
          linkedIds(schema, ...values.values()),
          Visibility.all(),
        );
        const withSpecies = await withSpeciesNames(
          tx,
          projectId,
          batch,
          Visibility.all(),
        );
        for (const row of withSpecies) {
          const { character, location, organization } = row;
          const prose = (value: string | null) =>
            shown(value, row.textSections);
          const aliases = row.names.map((name) => {
            const { from, to } = periodText(name);
            const notes = [
              from && `from ${from}`,
              to && `until ${to}`,
              name.secret && "secret",
            ].filter(Boolean);
            return `- ${oneLine(name.name)}${notes.length ? ` (${notes.join(", ")})` : ""}`;
          });
          const statuses = row.statuses.map((status) => {
            const at = moment(status.event, status);
            const notes = [at, status.secret && "secret"].filter(Boolean);
            return `- ${oneLine(status.status)}${notes.length ? ` (${notes.join(", ")})` : ""}`;
          });
          await file(
            folder,
            row.slug,
            markdown(
              `# ${oneLine(row.name)}`,
              row.secret && "**Secret**",
              facts([
                ["Type", type],
                ["Kind", row.kind],
                ["Tags", row.entityTags.map(({ tag }) => tag.name).join(", ")],
                ["Species", character?.species],
                ["Age", character?.age],
                ["Role", character?.role],
                ["Gender", character?.gender],
                ["Pronouns", project.usePronouns ? character?.pronouns : null],
                ["Region", location?.region],
                ["Condition", location?.condition],
                ["Part of", organization?.parentOrg?.entity.name],
                ["Ideology", organization?.ideology],
                ["Territory", organization?.territory],
              ]),
              prose(row.summary),
              heading(2, "Other names", aliases.join("\n")),
              heading(2, "Status", statuses.join("\n")),
              heading(
                2,
                "Sheet",
                sheet(
                  fieldsForKind(schema, row.kind),
                  values.get(row.id)!,
                  loaded,
                ),
              ),
              heading(2, "Description", prose(row.description)),
              heading(2, "Backstory", prose(row.backstory)),
              heading(2, "Voice notes", prose(character?.voiceNotes ?? null)),
              heading(2, "Secrets", prose(row.secrets)),
              heading(2, "Notes", prose(row.notes)),
            ),
          );
        }
      }
    }
  }

  /** When something happens: its event's name, or its date. */
  function moment(
    event: { name: string } | null,
    date: StoredDate,
  ): string | null {
    return event ? oneLine(event.name) : dateText(date, calendar);
  }

  function periodText(row: {
    startEvent: { name: string } | null;
    startDate: string | null;
    startDateValue: number | null;
    startDateWritten: string | null;
    endEvent: { name: string } | null;
    endDate: string | null;
    endDateValue: number | null;
    endDateWritten: string | null;
  }) {
    return {
      from: moment(row.startEvent, {
        date: row.startDate,
        dateValue: row.startDateValue,
        dateWritten: row.startDateWritten,
      }),
      to: moment(row.endEvent, {
        date: row.endDate,
        dateValue: row.endDateValue,
        dateWritten: row.endDateWritten,
      }),
    };
  }

  async function writeRelationships() {
    const batches = pages(BATCH, (after) =>
      tx.relationship.findMany({
        where: { projectId, id: { gt: after } },
        orderBy: byId,
        take: BATCH,
        include: {
          sourceEntity: { select: { name: true } },
          targetEntity: { select: { name: true } },
          startEvent: { select: { name: true } },
          endEvent: { select: { name: true } },
        },
      }),
    );
    const out = longFile("relationships", "# Relationships");
    for await (const batch of batches) {
      await out.write(
        batch
          .map((row) => {
            const { from, to } = periodText(row);
            const notes = [
              row.targetLabel && `the other way: ${oneLine(row.targetLabel)}`,
              from && `from ${from}`,
              to && `until ${to}`,
              row.meaning &&
                `in a skill or tech tree: ${oneLine(meaningText(row.meaning, row.sourceEntity.name, row.targetEntity.name))}`,
              row.family &&
                `in the family tree: ${RELATIONSHIP_FAMILY[row.family].toLowerCase()}`,
              row.secret && "secret",
            ].filter(Boolean);
            const description = oneLine(shown(row.description));
            return `- **${oneLine(row.sourceEntity.name)}** to **${oneLine(row.targetEntity.name)}**: ${oneLine(row.label)}${notes.length ? ` (${notes.join(", ")})` : ""}${description ? `\n  ${description}` : ""}\n`;
          })
          .join(""),
      );
    }
    await out.close();
  }

  /** A file for many records, started when the first is written. */
  function longFile(name: string, title: string) {
    let open: ReturnType<ZipStream["open"]> | null = null;
    return {
      async write(text: string) {
        if (!open) {
          open = zip.open(names.path("", name, "md"));
          await open.write(`${title}\n\n`);
        }
        await open.write(text);
      },
      async close() {
        await open?.close();
      },
    };
  }

  async function writeTimeline() {
    const out = longFile("timeline", "# Timeline");
    const eras = await tx.era.findMany({
      where: { projectId },
      orderBy: [{ sortOrder: "asc" }, byId],
    });
    for (const era of eras) {
      await out.write(
        `${markdown(
          `## Era: ${oneLine(era.name)}`,
          era.secret && "**Secret**",
          facts([
            [
              "Dates",
              `${eraBoundText(era.startDate, era.startWritten, calendar)} to ${eraBoundText(era.endDate, era.endWritten, calendar)}`,
            ],
          ]),
          shown(era.description),
        )}\n`,
      );
    }
    let after: string | null = null;
    for (;;) {
      const batch: Prisma.TimelineEventGetPayload<{
        include: typeof eventInclude;
      }>[] = await tx.timelineEvent.findMany({
        where: { projectId },
        orderBy: [{ sortOrder: "asc" }, byId],
        take: BATCH,
        ...(after !== null && { cursor: { id: after }, skip: 1 }),
        include: eventInclude,
      });
      for (const event of batch) {
        const start = dateText(startOf(event), calendar);
        const end = dateText(endOf(event), calendar);
        await out.write(
          `${markdown(
            `## ${oneLine(event.name)}`,
            event.secret && "**Secret**",
            facts([
              ["Date", end ? `${start} to ${end}` : start],
              ["Era", event.era?.name],
              ["Travelled from", event.travelledFrom?.name],
              ["Place", event.location?.name],
              [
                "With",
                event.entities.map(({ entity }) => entity.name).join(", "),
              ],
            ]),
            shown(event.description, event.textSections),
          )}\n`,
        );
      }
      if (batch.length < BATCH) break;
      after = batch[batch.length - 1]!.id;
    }
    await out.close();
  }

  async function writeLore() {
    const batches = pages(LONG_BATCH, (after) =>
      tx.loreArticle.findMany({
        where: { projectId, id: { gt: after } },
        orderBy: byId,
        take: LONG_BATCH,
        include: {
          category: { select: { name: true } },
          parentArticle: { select: { title: true } },
          loreArticleTags: { select: { tag: { select: { name: true } } } },
          textSections: { select: { id: true, body: true } },
        },
      }),
    );
    for await (const batch of batches) {
      for (const article of batch) {
        await file(
          "lore",
          article.slug,
          markdown(
            `# ${oneLine(article.title)}`,
            article.secret && "**Secret**",
            facts([
              ["Category", article.category?.name],
              ["Part of", article.parentArticle?.title],
              [
                "Tags",
                article.loreArticleTags.map(({ tag }) => tag.name).join(", "),
              ],
              ...infoboxOf(article.infobox).map(
                ({ label, value }) => [label, shown(value)] as const,
              ),
            ]),
            shown(article.content, article.textSections),
          ),
        );
      }
    }
  }

  async function writeStoryboard() {
    const plotlines = pages(LONG_BATCH, (after) =>
      tx.plotline.findMany({
        where: { projectId, id: { gt: after } },
        orderBy: byId,
        take: LONG_BATCH,
        include: {
          parentPlotline: { select: { name: true } },
          plotPoints: { orderBy: [{ sequenceNumber: "asc" }, byId] },
        },
      }),
    );
    for await (const batch of plotlines) {
      for (const plotline of batch) {
        await file(
          "plotlines",
          plotline.slug,
          markdown(
            `# ${oneLine(plotline.name)}`,
            facts([["Part of", plotline.parentPlotline?.name]]),
            shown(plotline.description),
            heading(2, "Theme", shown(plotline.thematicStatement)),
            ...plotline.plotPoints.map((point) =>
              markdown(
                `## ${oneLine(point.title)}`,
                facts([["Beat", point.label]]),
                shown(point.description),
              ),
            ),
          ),
        );
      }
    }

    const works = await tx.work.findMany({
      where: { projectId },
      orderBy: [{ releaseOrder: "asc" }, byId],
    });
    for (const work of works) {
      const folder = `works/${safeFileName(work.slug)}`;
      const format = WORK_FORMAT_RULES[work.format];
      await file(
        folder,
        "about",
        markdown(
          `# ${oneLine(work.title)}`,
          facts([
            ["Format", format.label],
            ["Status", work.status],
          ]),
          shown(work.synopsis),
        ),
      );
      const chapters = await tx.chapter.findMany({
        where: { workId: work.id },
        orderBy: [{ sequenceNumber: "asc" }, byId],
        select: { id: true },
      });
      for (const [index, { id }] of chapters.entries()) {
        const chapter = await tx.chapter.findUniqueOrThrow({
          where: { id },
          include: {
            scenes: {
              orderBy: [{ sequenceNumber: "asc" }, byId],
              include: {
                location: { select: { name: true } },
                characters: { select: { entity: { select: { name: true } } } },
              },
            },
          },
        });
        const number = String(index + 1).padStart(
          Math.max(2, String(chapters.length).length),
          "0",
        );
        await file(
          folder,
          `${number} ${chapter.title}`,
          markdown(
            `# ${format.part} ${index + 1}: ${oneLine(chapter.title)}`,
            heading(2, "Notes", shown(chapter.notes)),
            ...chapter.scenes.map((scene, at) =>
              markdown(
                `## ${oneLine(scene.title ?? "") || `Scene ${at + 1}`}`,
                facts([
                  ["Place", scene.location?.name],
                  [
                    "Characters",
                    scene.characters
                      .map(({ entity }) => entity.name)
                      .join(", "),
                  ],
                ]),
                heading(3, "Outline", shown(scene.description)),
                heading(3, "Style notes", shown(scene.styleNotes)),
                heading(3, "Text", shown(scene.content)),
              ),
            ),
          ),
        );
      }
    }
  }

  async function writeQuests() {
    const quests = pages(LONG_BATCH, (after) =>
      tx.quest.findMany({
        where: { projectId, id: { gt: after } },
        orderBy: byId,
        take: LONG_BATCH,
        select: questSelect,
      }),
    );
    for await (const batch of quests) {
      const outlines = await conversationOutlines(
        tx,
        projectId,
        batch.flatMap((quest) =>
          quest.nodes.flatMap((node) => node.conversation?.id ?? []),
        ),
        { paths: true },
      );
      for (const quest of batch.map(withinWorld)) {
        const titleOf = new Map(
          quest.nodes.map((node) => [
            node.id,
            oneLine(node.conversation?.name ?? node.title) || "Untitled",
          ]),
        );
        await file(
          "quests",
          quest.slug,
          markdown(
            `# ${oneLine(quest.name)}`,
            !quest.shownToPlayers && "**Hidden from players**",
            facts([
              ["Status", quest.status.toLowerCase()],
              ["Given by", quest.giver?.name],
              ["Place", quest.location?.name],
              ["Reward", shown(quest.reward)],
              ["Recommended level", quest.recommendedLevel],
            ]),
            shown(quest.summary),
            heading(2, "Notes", shown(quest.notes)),
            ...quest.nodes.map((node) => {
              const paths = pathsFrom(node, quest.paths, outlines).map(
                (path) => {
                  const to = path.toNodeId
                    ? titleOf.get(path.toNodeId)
                    : "nowhere yet";
                  const label = oneLine(shown(path.label));
                  return `- ${label ? `${label}: ` : ""}leads to ${to}${usesText(path)}`;
                },
              );
              return markdown(
                `## ${titleOf.get(node.id)}`,
                facts([
                  ["Kind", node.kind.toLowerCase()],
                  ["Place", node.location?.name],
                  [
                    "With",
                    node.characters.map(({ entity }) => entity.name).join(", "),
                  ],
                  ["Outcomes", usesView(node.factUses).makesTrue.join("; ")],
                ]),
                shown(node.description),
                paths.join("\n"),
              );
            }),
          ),
        );
      }
    }

    const conversations = pages(LONG_BATCH, (after) =>
      tx.conversation.findMany({
        where: { projectId, id: { gt: after } },
        orderBy: byId,
        take: LONG_BATCH,
        include: {
          lines: {
            include: {
              speaker: { select: { name: true, projectId: true } },
              factUses: factUsesSelect,
            },
          },
        },
      }),
    );
    for await (const batch of conversations) {
      for (const conversation of batch) {
        const lines = inReadingOrder(conversation.lines);
        const textOf = new Map(lines.map((line) => [line.id, line.text]));
        const depth = new Map<string, number>();
        const written = lines.map((line) => {
          const level =
            line.parentId === null ? 0 : (depth.get(line.parentId) ?? 0) + 1;
          depth.set(line.id, level);
          const text = oneLine(shown(line.text));
          const spoken = {
            LINE: `**${oneLine(inWorld(projectId, line.speaker)?.name ?? "Narrator")}:** ${text}`,
            REPLY: `**Reply:** ${text}`,
            ENDING: `**Ending:** ${text}`,
            SECTION: `**Section:** ${text}`,
            CHECK: `**Check:** ${text}${line.difficulty ? ` (${oneLine(line.difficulty)})` : ""}`,
            JUMP: `**Continues at:** ${oneLine(shown(textOf.get(line.goesToId ?? "")))}`,
          }[line.kind];
          const result = line.outcome
            ? `${line.outcome === "PASS" ? "On a pass" : "On a fail"}: `
            : "";
          const direction = line.direction
            ? ` (${oneLine(shown(line.direction))})`
            : "";
          return `${"  ".repeat(level)}- ${result}${spoken}${direction}${usesText(usesView(line.factUses))}`;
        });
        await file(
          "conversations",
          conversation.slug,
          markdown(
            `# ${oneLine(conversation.name)}`,
            heading(2, "Notes", shown(conversation.notes)),
            heading(2, "Lines", written.join("\n")),
          ),
        );
      }
    }
  }

  async function writeNotes() {
    const batches = pages(LONG_BATCH, (after) =>
      tx.memberNote.findMany({
        where: { ...options.noteWhere, id: { gt: after } },
        orderBy: byId,
        take: LONG_BATCH,
      }),
    );
    const readers = {
      PRIVATE: "Only you",
      GM: "The people who run the world",
      PARTY: "Everyone in the world",
    } as const;
    for await (const batch of batches) {
      for (const note of batch) {
        await file(
          "notes",
          note.title,
          markdown(
            `# ${oneLine(note.title)}`,
            facts([
              ["Readers", readers[note.audience]],
              ["Session", note.sessionDate?.toISOString().slice(0, 10)],
            ]),
            shown(note.body),
          ),
        );
      }
    }
  }
}

const eventInclude = {
  era: { select: { name: true } },
  location: { select: { name: true } },
  travelledFrom: { select: { name: true } },
  entities: { select: { entity: { select: { name: true } } } },
  textSections: { select: { id: true, body: true } },
} satisfies Prisma.TimelineEventInclude;

/** A sheet's values: a list, then a Markdown table for each table field. */
function sheet(
  fields: readonly FieldDefinition[],
  values: Readonly<Record<string, unknown>>,
  { links, entities }: LoadedLinks,
): string {
  const calculated = calculatedValues(fields, values, { links });
  const lines = facts(
    fields
      .filter((field) => field.type !== "table")
      .map((field) => [
        field.label,
        shownValue(field, values[field.key], calculated[field.key], entities),
      ]),
  );
  const tables = fields.flatMap((field) => {
    const rows = values[field.key];
    const columns = field.columns ?? [];
    if (field.type !== "table" || !isTableRows(rows) || !rows.length) return [];
    const entry = calculated[field.key];
    const cells = entry && "rows" in entry ? entry.rows : {};
    const line = (texts: string[]) => `| ${texts.map(cell).join(" | ")} |`;
    return [
      `### ${oneLine(field.label)}\n\n${[
        line(columns.map((column) => column.label)),
        `|${" --- |".repeat(columns.length)}`,
        ...rows.map((row) =>
          line(
            columns.map((column) =>
              shownValue(
                column,
                row.cells[column.key],
                cells[row.id]?.[column.key],
                entities,
              ),
            ),
          ),
        ),
      ].join("\n")}`,
    ];
  });
  return [lines, ...tables].filter(Boolean).join("\n\n");
}

function shownValue(
  field: FieldDefinition | TableColumn,
  raw: unknown,
  calculated: CalculatedValues[string] | undefined,
  entities: LoadedLinks["entities"],
): string {
  if (field.type === "calculated") {
    return calculated && "display" in calculated ? calculated.display : "";
  }
  if (field.type === "entity_ref") {
    return typeof raw === "string" ? (entities.get(raw)?.name ?? "") : "";
  }
  const max =
    calculated && "max" in calculated ? calculated.max.value : undefined;
  return formatFieldValue(field, raw, typeof max === "number" ? max : null);
}
