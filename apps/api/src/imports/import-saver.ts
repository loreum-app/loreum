import { createHash } from "node:crypto";
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
} from "@nestjs/common";
import {
  WORLD_BUSY,
  type ImportChoices,
  type ImportKind,
  type ImportWarning,
  type LoreInfoboxField,
} from "@loreum/types";
import { Prisma, type WorldImport } from "../../generated/prisma/client";
import type { AuditContext } from "../audit/audit.types";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { EntitlementsService } from "../billing/entitlements.service";
import { Clock } from "../common/clock";
import { ChangedMeanwhile } from "../common/database-conflicts";
import { PROSE_MAX } from "../common/prose-limits";
import { EntitiesService } from "../entities/entities.service";
import { EntityFieldSchemasService } from "../entity-field-schemas/entity-field-schemas.service";
import { EntityTypesService } from "../entity-types/entity-types.service";
import { GalleryService, MAX_GALLERY_IMAGES } from "../images/gallery.service";
import { ImagesService } from "../images/images.service";
import { INFOBOX_LIMITS } from "../lore/dto/lore-infobox-field.dto";
import { infoboxOf } from "../lore/infobox";
import { LoreService } from "../lore/lore.service";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import { Visibility } from "../world-access/visibility";
import { WorldAccessService } from "../world-access/world-access.service";
import { ImportFiles } from "./import-files";
import { ImportPlanner, type PlanThread } from "./import-planner";
import { ImportStopped, keepRun } from "./import-run";
import type { SavedRecord } from "./plan/decide";
import {
  joined,
  textOfFacts,
  type ArticleContents,
  type EntityContents,
  type PartToSave,
  type RecordContents,
  type RecordToSave,
  type TypeChange,
} from "./plan/import-plan";
import { NO_RESULT, SavedParts, type StoredResult } from "./saved-parts";
import { WorldSnapshots } from "./world-snapshots";

/** The most warnings of saving that are kept. */
const WARNINGS_MAX = 200;

const BUILT_IN_COLUMNS = {
  CHARACTER: "character",
  LOCATION: "location",
  ORGANIZATION: "organization",
} as const;

/**
 * Writes a confirmed import into its world with the services that ordinary
 * edits use, so every rule and limit is the same. Each part is one batch of
 * the audit ledger, and writes down in the same transaction what it saved, so
 * a save that runs again goes on after the last part.
 */
@Injectable()
export class ImportSaver {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
    private worldAccess: WorldAccessService,
    private entitlements: EntitlementsService,
    private projects: ProjectsService,
    private entities: EntitiesService,
    private lore: LoreService,
    private types: EntityTypesService,
    private fieldSchemas: EntityFieldSchemasService,
    private images: ImagesService,
    private gallery: GalleryService,
    private files: ImportFiles,
    private snapshots: WorldSnapshots,
    private savedParts: SavedParts,
    private planner: ImportPlanner,
    private clock: Clock,
  ) {}

  async save(
    row: WorldImport & { userId: string },
    run: string,
  ): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: row.userId },
      select: { id: true, username: true },
    });
    const audit: AuditContext = {
      type: "user",
      id: user.id,
      label: user.username,
    };
    const projectId =
      row.projectId ?? (await this.newWorld(row, user.id, audit, run));
    const { project } = await this.assertAuthor(projectId, user.id);

    const savingAfter = await this.startOf(row, projectId, run);
    const world = await this.snapshots.of(projectId);
    const saved = await this.savedParts.records(row, world);
    const input = {
      proposal: await this.files.proposal(row.id),
      choices: {
        ...(row.choices as ImportChoices),
        records: row.confirmed as ImportChoices["records"],
      },
      world,
      saved,
    };
    await this.planner.hold(input, async (plan) => {
      const { parts, typeChanges, pictureBytes } = await plan.ask("saving");
      if (!parts.length) return;
      await this.assertRoom(project.ownerId, pictureBytes);
      const from = Object.keys(saved).length;
      await this.keep(row.id, run, {
        progressDone: from,
        progressTotal: parts.reduce(
          (total, { records }) => total + records.length,
          from,
        ),
        savingFrom: from,
        savingSince: this.clock.now(),
      });
      let done: Done = {
        saved,
        result: (row.result as StoredResult | null) ?? NO_RESULT,
      };
      for (const [at, part] of parts.entries()) {
        done = await this.savePart(
          {
            ...part,
            importId: row.id,
            run,
            projectId,
            userId: user.id,
            audit: { ...audit, importId: row.id },
            plan,
            savingAfter,
          },
          done,
          at === 0 ? typeChanges : [],
        );
      }
    });
  }

  /**
   * The place in the history after which a restore of the world takes back
   * what this save relies on: what it reads of the world, and what its earlier
   * runs saved. The first run writes it down, before it reads.
   */
  private async startOf(
    row: WorldImport,
    projectId: string,
    run: string,
  ): Promise<bigint> {
    if (row.savingAfter !== null) return row.savingAfter;
    const last = await this.prisma.ledgerEntry.findFirst({
      where: { projectId },
      orderBy: { sequence: "desc" },
      select: { sequence: true },
    });
    const savingAfter = last?.sequence ?? 0n;
    await this.keep(row.id, run, { savingAfter });
    return savingAfter;
  }

  /**
   * Saving the other parts would leave out what the restore took back, and
   * saving it again isn't what the person who restored the world wants. Call it
   * in a batch, which no restore overlaps.
   */
  private async assertNotRestored({
    projectId,
    savingAfter,
  }: Part): Promise<void> {
    const restored = await this.prisma.ledgerEntry.findFirst({
      where: {
        projectId,
        restoreId: { not: null },
        sequence: { gt: savingAfter },
      },
      select: { id: true },
    });
    if (restored) {
      throw new ImportStopped(
        "This import stopped because the world was restored.",
      );
    }
  }

  /** They can lose their place in the world at any moment of a long save. */
  private assertAuthor(projectId: string, userId: string) {
    return this.worldAccess.resolveById(projectId, { userId }, "author");
  }

  /** See keepRun. In a part's transaction it keeps records from being saved twice. */
  private keep(
    importId: string,
    run: string,
    data: Prisma.WorldImportUncheckedUpdateManyInput,
  ): Promise<void> {
    return keepRun(this.prisma, { importId, state: "SAVING", run }, data);
  }

  /**
   * The new world is kept when saving fails: trying again goes on in it. It
   * has the import's id, so a run that takes over finds it.
   */
  private async newWorld(
    row: WorldImport,
    userId: string,
    audit: AuditContext,
    run: string,
  ): Promise<string> {
    if (row.newWorldName === null || Object.keys(row.saved as object).length) {
      throw new ImportStopped(
        "The world of this import was deleted. Start a new import.",
      );
    }
    const made = await this.prisma.project.findFirst({
      where: { id: row.id, ownerId: userId },
      select: { id: true },
    });
    const { id } =
      made ??
      (await this.projects.create(
        userId,
        { name: row.newWorldName },
        audit,
        row.id,
      ));
    await this.keep(row.id, run, { projectId: id });
    return id;
  }

  /** Checked before the first picture, so that none is left without its record. */
  private async assertRoom(ownerId: string, bytes: number): Promise<void> {
    if (!bytes) return;
    const { usedBytes, limitBytes } =
      await this.entitlements.imageStorage(ownerId);
    if (usedBytes + bytes > limitBytes) {
      throw new ImportStopped(
        "These pictures don't fit in the world owner's image storage. Import without them, or free up space first.",
      );
    }
  }

  private async savePart(
    part: Part,
    before: Done,
    typeChanges: readonly TypeChange[],
  ): Promise<Done> {
    const { importId, run, projectId, userId, audit, records } = part;
    await this.assertAuthor(projectId, userId);
    const { ids, warnings: refused } = await this.uploadPictures(part);
    const contents = await part.plan.ask(
      "contents",
      records.map(({ key }) => key),
      ids,
    );
    const { result } = await this.auditLedger.batch(
      projectId,
      audit,
      async (): Promise<Done> => {
        await this.assertAuthor(projectId, userId);
        await this.assertNotRestored(part);
        // The work can run again from the start, so it changes only copies.
        const saved = { ...before.saved };
        const made: Record<string, Omit<SavedRecord, "entry">> = {};
        const warnings = [...refused];
        await this.saveTypes(part, typeChanges);
        const typeIds = await this.typeIds(projectId);
        const slugOf = (key: string) => made[key]?.slug ?? saved[key]?.slug;
        for (const [index, record] of records.entries()) {
          try {
            made[record.key] = {
              ...(await this.saveRecord(
                { ...part, ids, typeIds, slugOf, warnings },
                record,
                contents[index]!,
              )),
              kind: record.kind,
              action: record.action === "update" ? "update" : "create",
            };
          } catch (error) {
            throw named(error, record);
          }
        }
        const entry = await this.entryId(projectId);
        for (const [key, record] of Object.entries(made)) {
          saved[key] = { ...record, entry };
        }
        const updated = records.filter((r) => r.action === "update").length;
        const all = [...before.result.warnings, ...warnings];
        const result: StoredResult = {
          parts: [
            ...before.result.parts,
            {
              historyEntryId: entry,
              created: records.length - updated,
              updated,
              pictures: ids.size,
            },
          ],
          warnings: all.slice(0, WARNINGS_MAX),
          moreWarnings:
            before.result.moreWarnings + Math.max(0, all.length - WARNINGS_MAX),
        };
        await this.keep(importId, run, {
          saved: saved as unknown as Prisma.InputJsonValue,
          result: result as unknown as Prisma.InputJsonValue,
          progressDone: Object.keys(saved).length,
        });
        return { saved, result };
      },
      { lockRenames: false },
    );
    return result;
  }

  /** The history entry that this batch's changes are recorded under. */
  private async entryId(projectId: string): Promise<string> {
    const [entry] = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "ledger_entries"
      WHERE "projectId" = ${projectId}
        AND "xactId" = pg_current_xact_id()::text::bigint
        AND "xactStartedAt" = transaction_timestamp()::timestamptz(3)
      ORDER BY "sequence" LIMIT 1`;
    return entry!.id;
  }

  /**
   * Uploads the pictures of a part's records, before its transaction starts.
   * The image sweep deletes those of a part that isn't saved after all.
   */
  private async uploadPictures({
    importId,
    projectId,
    userId,
    run,
    pictures,
  }: Part): Promise<{ ids: Map<number, string>; warnings: ImportWarning[] }> {
    const ids = new Map<number, string>();
    const warnings: ImportWarning[] = [];
    for (const [index, { number, file }] of pictures.entries()) {
      // Shows that the save goes on (see ImportsService.freeStalled).
      if (index % 10 === 0) await this.keep(importId, run, { savingRun: run });
      const buffer = await this.files.picture(importId, number);
      const known = await this.prisma.image.findFirst({
        where: {
          projectId,
          sha256: createHash("sha256").update(buffer).digest("hex"),
        },
        select: { id: true },
      });
      if (known) {
        ids.set(number, known.id);
        continue;
      }
      try {
        const { id } = await this.images.upload({ projectId }, userId, {
          buffer,
          size: buffer.byteLength,
        });
        ids.set(number, id);
      } catch (error) {
        // A file that isn't a picture, or one with too many pixels.
        if (!(error instanceof HttpException) || error.getStatus() >= 500) {
          throw error;
        }
        warnings.push({
          place: { file },
          message: `This picture was left out. ${error.message}`,
        });
      }
    }
    return { ids, warnings };
  }

  private async saveTypes(
    { projectId, audit }: Part,
    changes: readonly TypeChange[],
  ): Promise<void> {
    for (const { kind, slug, fields } of changes) {
      if (!kind.startsWith("TYPE:")) {
        await this.fieldSchemas.upsertSchema(
          projectId,
          kind as BuiltIn,
          fields,
          audit,
        );
      } else if (slug === null) {
        await this.types.create(
          projectId,
          { name: kind.slice(5), fieldSchema: fields },
          audit,
        );
      } else {
        await this.types.update(
          projectId,
          slug,
          { fieldSchema: fields },
          audit,
        );
      }
    }
  }

  private async typeIds(projectId: string): Promise<Map<ImportKind, string>> {
    const types = await this.prisma.itemType.findMany({
      where: { projectId },
      select: { id: true, name: true },
      orderBy: { createdAt: "desc" },
    });
    return new Map(types.map(({ id, name }) => [`TYPE:${name}`, id]));
  }

  private async saveRecord(
    at: PartInWork,
    record: RecordToSave,
    contents: RecordContents,
  ): Promise<Written> {
    return contents.type === "entity"
      ? this.saveEntity(at, record, contents)
      : this.saveArticle(at, record, contents);
  }

  private async saveEntity(
    { projectId, audit, typeIds, ids, warnings }: PartInWork,
    record: RecordToSave,
    contents: EntityContents,
  ): Promise<Written> {
    const { kind, name, secret } = record;
    const { builtIn, custom } = contents;
    const texts = {
      ...(contents.summary && { summary: contents.summary }),
      ...(contents.backstory && { backstory: contents.backstory }),
      ...(contents.notes && { notes: contents.notes }),
      ...(contents.secrets && { secrets: contents.secrets }),
      // An update never opens a secret record.
      ...(secret && { secret }),
    };
    const typeFields = kind.startsWith("TYPE:")
      ? { item: { itemTypeId: typeIds.get(kind), fields: custom } }
      : {
          [BUILT_IN_COLUMNS[kind as BuiltIn]]: {
            ...builtIn,
            customFields: custom,
          },
        };
    let written: Written;
    if (record.action === "update") {
      const slug = record.existing!;
      const current = await this.prisma.entity.findUniqueOrThrow({
        where: { projectId_slug: { projectId, slug } },
        select: {
          id: true,
          name: true,
          description: true,
          names: { select: { name: true } },
          entityTags: { select: { tag: { select: { name: true } } } },
        },
      });
      const { text, sections } = await this.mergedText(
        { entityId: current.id },
        current.description,
        contents.description,
        contents.extra,
        contents.sections,
      );
      const known = new Set(
        [current.name, ...current.names.map((n) => n.name)].map((n) =>
          n.toLowerCase(),
        ),
      );
      const added = contents.otherNames
        .filter((other) => !known.has(other.toLowerCase()))
        .map((other) => ({ name: other }));
      await this.entities.update(
        projectId,
        slug,
        {
          ...texts,
          ...typeFields,
          ...(text !== null && { description: text, sections }),
          ...(contents.tags.length && {
            tags: [
              ...current.entityTags.map(({ tag }) => tag.name),
              ...contents.tags,
            ],
          }),
          ...(added.length && { namesPatch: { add: added } }),
        },
        audit,
        Visibility.all(),
      );
      written = { id: current.id, slug };
    } else {
      written = await this.entities.createUnseen(
        projectId,
        {
          type: kind.startsWith("TYPE:") ? "ITEM" : (kind as BuiltIn),
          name,
          ...texts,
          ...typeFields,
          description: joined([contents.description, contents.extra]),
          sections: contents.sections,
          tags: contents.tags,
          names: contents.otherNames.map((other) => ({ name: other })),
        },
        audit,
      );
    }
    if (!contents.gallery.some(({ picture }) => ids.has(picture))) {
      return written;
    }

    const shown = new Set(
      (
        await this.prisma.entityImage.findMany({
          where: { projectId, entityId: written.id },
          select: { imageId: true },
        })
      ).map(({ imageId }) => imageId),
    );
    for (const { picture, caption } of contents.gallery) {
      const imageId = ids.get(picture);
      if (!imageId || shown.has(imageId)) continue;
      if (shown.size >= MAX_GALLERY_IMAGES) {
        warnings.push({
          place: record.place,
          message: `The gallery of ${name} is full, so some of its pictures were left out.`,
        });
        break;
      }
      shown.add(imageId);
      await this.gallery.add(
        projectId,
        written.slug,
        { imageId, caption: caption || null },
        audit,
        null,
      );
    }
    return written;
  }

  private async saveArticle(
    { projectId, audit, slugOf }: PartInWork,
    record: RecordToSave,
    contents: ArticleContents,
  ): Promise<Written> {
    const parentArticleSlug =
      (contents.parent && slugOf(contents.parent)) ??
      contents.parentSlug ??
      undefined;
    const common = {
      ...(contents.category && { category: contents.category }),
      ...(record.secret && { secret: true }),
    };
    if (record.action !== "update") {
      const { id, slug } = await this.lore.create(
        projectId,
        {
          ...common,
          title: record.name,
          // An article needs words.
          content: joined([contents.content, contents.extra]) || record.name,
          sections: contents.sections,
          infobox: contents.infobox,
          tags: contents.tags,
          parentArticleSlug,
        },
        audit,
      );
      return { id, slug };
    }

    const slug = record.existing!;
    const current = await this.prisma.loreArticle.findUniqueOrThrow({
      where: { projectId_slug: { projectId, slug } },
      select: {
        id: true,
        content: true,
        infobox: true,
        loreArticleTags: { select: { tag: { select: { name: true } } } },
      },
    });
    const infobox = mergedFacts(infoboxOf(current.infobox), contents.infobox);
    const { text, sections } = await this.mergedText(
      { loreArticleId: current.id },
      current.content,
      contents.content,
      joined([textOfFacts(infobox.rest), contents.extra]),
      contents.sections,
    );
    await this.lore.update(
      projectId,
      slug,
      {
        ...common,
        ...(text !== null && { content: text, sections }),
        ...(contents.infobox.length && { infobox: infobox.facts }),
        ...(contents.tags.length && {
          tags: [
            ...current.loreArticleTags.map(({ tag }) => tag.name),
            ...contents.tags,
          ],
        }),
        ...(parentArticleSlug &&
          parentArticleSlug !== slug && { parentArticleSlug }),
      },
      audit,
    );
    return { id: current.id, slug };
  }

  /**
   * The text of an updated record: the file's when it has any, otherwise the
   * record's own, with `extra` after it unless it is there already. Null when
   * nothing changes. A secret section with the same words as one that the
   * record has keeps that one, with whom it is shared; the others that the
   * record has are kept by the service.
   */
  private async mergedText(
    owner: { entityId: string } | { loreArticleId: string },
    current: string | null,
    fromFile: string,
    extra: string,
    sections: EntityContents["sections"],
  ): Promise<{ text: string | null; sections: EntityContents["sections"] }> {
    const stored = sections.length
      ? await this.prisma.textSection.findMany({
          where: owner,
          select: { id: true, field: true, body: true },
        })
      : [];
    let text = fromFile || (current ?? "");
    let more = extra;
    const kept: EntityContents["sections"] = [];
    for (const section of sections) {
      const at = stored.findIndex(
        ({ field, body }) => field === section.field && body === section.body,
      );
      if (at === -1) {
        kept.push(section);
        continue;
      }
      const { id } = stored.splice(at, 1)[0]!;
      const [from, to] = [section.id, id].map(
        (sectionId) => `<!-- loreum:section ${sectionId} -->`,
      ) as [string, string];
      kept.push({ ...section, id });
      text = text.replace(from, to);
      more = more.replace(from, to);
    }
    const known = new Set(text.split("\n\n"));
    const missing = more
      .split("\n\n")
      .filter((block) => !known.has(block))
      .join("\n\n");
    const next = joined([text, missing]);
    if (next.length > PROSE_MAX) {
      throw new BadRequestException(
        "The text in your world and the imported text are too long together. Shorten one of them, or don't import this record.",
      );
    }
    return next === (current ?? "")
      ? { text: null, sections: [] }
      : { text: next, sections: kept };
  }
}

type BuiltIn = keyof typeof BUILT_IN_COLUMNS;

interface Part extends PartToSave {
  importId: string;
  projectId: string;
  userId: string;
  audit: AuditContext;
  /** See ImportSaver.keep. */
  run: string;
  plan: PlanThread;
  /** See ImportSaver.startOf. */
  savingAfter: bigint;
}

interface PartInWork extends Part {
  /** Ids of the uploaded pictures by their number. */
  ids: Map<number, string>;
  typeIds: Map<ImportKind, string>;
  /** The slug of an article that this import saved. */
  slugOf: (key: string) => string | undefined;
  warnings: ImportWarning[];
}

type Written = Pick<SavedRecord, "id" | "slug">;

interface Done {
  saved: Record<string, SavedRecord>;
  result: StoredResult;
}

/** Facts beside an article: the file's value wins, and new ones follow. */
function mergedFacts(
  current: readonly LoreInfoboxField[],
  given: readonly LoreInfoboxField[],
): { facts: LoreInfoboxField[]; rest: LoreInfoboxField[] } {
  const facts = new Map(
    [...current, ...given].map((fact) => [fact.label.toLowerCase(), fact]),
  );
  const all = [...facts.values()];
  return {
    facts: all.slice(0, INFOBOX_LIMITS.fields),
    rest: all.slice(INFOBOX_LIMITS.fields),
  };
}

/** Whether a change was refused because the world is being restored. */
function isWorldBusy(error: HttpException): boolean {
  const body = error.getResponse();
  return typeof body === "object" && "code" in body && body.code === WORLD_BUSY;
}

/** A refusal of the services, with the record that it is about. */
function named(error: unknown, record: RecordToSave): unknown {
  if (
    !(error instanceof HttpException) ||
    error.getStatus() >= 500 ||
    // The ledger runs the part again.
    error instanceof ChangedMeanwhile ||
    // About the world and not the record.
    error instanceof ForbiddenException ||
    isWorldBusy(error)
  ) {
    return error;
  }
  const { file, row } = record.place;
  return new ImportStopped(
    `${record.name} (${file}${row ? `, row ${row}` : ""}) couldn't be imported. ${error.message}`,
  );
}
