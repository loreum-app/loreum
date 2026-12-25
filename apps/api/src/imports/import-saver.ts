import { createHash } from "node:crypto";
import { ForbiddenException, HttpException, Injectable } from "@nestjs/common";
import type {
  ImportChoices,
  ImportKind,
  ImportPart,
  ImportResult,
  ImportWarning,
  LoreInfoboxField,
} from "@loreum/types";
import { Prisma, type WorldImport } from "../../generated/prisma/client";
import type { AuditContext } from "../audit/audit.types";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { EntitlementsService } from "../billing/entitlements.service";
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
import { isToSave, type PlannedRecord, type SavedRecord } from "./plan/decide";
import {
  ImportPlan,
  joined,
  textOfFacts,
  type ArticleContents,
  type EntityContents,
} from "./plan/import-plan";
import type { Proposal } from "./proposal";
import { WorldSnapshots } from "./world-snapshots";

/**
 * How many records and gallery pictures one part holds. A part is one
 * transaction and one history entry: it keeps the world's other writers
 * waiting, undo takes it back whole, and it must fit in the history that the
 * smallest plan keeps (see AuditLedgerService.batch).
 */
export const PART_SIZE = 100;
/** The most warnings of saving that are kept. */
const WARNINGS_MAX = 200;

const BUILT_IN_COLUMNS = {
  CHARACTER: "character",
  LOCATION: "location",
  ORGANIZATION: "organization",
} as const;

/** An import's result as its row stores it. */
export type StoredResult = Omit<ImportResult, "parts"> & {
  parts: Omit<ImportPart, "undo">[];
};

export const NO_RESULT: StoredResult = {
  created: 0,
  updated: 0,
  pictures: 0,
  parts: [],
  warnings: [],
  moreWarnings: 0,
};

/** Stops the save with a reason that the author can do something about. */
export class ImportStopped extends Error {}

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
  ) {}

  async save(row: WorldImport & { userId: string }): Promise<void> {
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
      row.projectId ?? (await this.newWorld(row, user.id, audit));
    // They may have lost their place in the world since they confirmed.
    const { project } = await this.worldAccess.resolveById(
      projectId,
      { userId: user.id },
      "author",
    );

    const proposal = await this.files.proposal(row.id);
    const saved = row.saved as unknown as Record<string, SavedRecord>;
    const plan = new ImportPlan(
      proposal,
      {
        ...(row.choices as ImportChoices),
        records: row.confirmed as ImportChoices["records"],
      },
      await this.snapshots.of(projectId),
      saved,
    );
    const order = inOrder(plan);
    if (!order.length) return;
    await this.assertRoom(project.ownerId, proposal, plan);
    await this.prisma.worldImport.update({
      where: { id: row.id },
      data: {
        progressTotal: Object.keys(saved).length + order.length,
        progressDone: Object.keys(saved).length,
      },
    });

    const part = {
      importId: row.id,
      projectId,
      userId: user.id,
      audit,
      plan,
      proposal,
    };
    let done = {
      saved,
      result: (row.result as StoredResult | null) ?? NO_RESULT,
    };
    for (const [at, records] of inParts(order, plan).entries()) {
      done = await this.savePart({ ...part, records }, done, at === 0);
    }
  }

  /** The new world is kept when saving fails: trying again goes on in it. */
  private async newWorld(
    row: WorldImport,
    userId: string,
    audit: AuditContext,
  ): Promise<string> {
    if (row.newWorldName === null || Object.keys(row.saved as object).length) {
      throw new ImportStopped(
        "The world of this import was deleted. Start a new import.",
      );
    }
    const { id } = await this.projects.create(
      userId,
      { name: row.newWorldName },
      audit,
    );
    await this.prisma.worldImport.update({
      where: { id: row.id },
      data: { projectId: id },
    });
    return id;
  }

  /** Checked before the first picture, so that none is left without its record. */
  private async assertRoom(
    ownerId: string,
    proposal: Proposal,
    plan: ImportPlan,
  ): Promise<void> {
    const bytes = [...plan.picturesToSave()].reduce(
      (total, number) => total + proposal.pictures[number]!.byteSize,
      0,
    );
    if (!bytes) return;
    const { usedBytes, limitBytes } =
      await this.entitlements.imageStorage(ownerId);
    if (usedBytes + bytes > limitBytes) {
      throw new ImportStopped(
        "The pictures don't fit in the world owner's image storage. Import without pictures, or make room first.",
      );
    }
  }

  private async savePart(
    part: Part,
    before: Done,
    withTypes: boolean,
  ): Promise<Done> {
    const { importId, projectId, audit, records } = part;
    const { ids, warnings: refused } = await this.uploadPictures(part);
    const { result } = await this.auditLedger.batch(
      projectId,
      audit,
      async (): Promise<Done> => {
        // The work can run again from the start, so it changes only copies.
        const saved = { ...before.saved };
        const warnings = [...refused];
        if (withTypes) await this.saveTypes(part);
        const typeIds = await this.typeIds(projectId);
        for (const record of records) {
          try {
            saved[record.proposed.key] = {
              slug: await this.saveRecord(
                { ...part, ids, typeIds, saved, warnings },
                record,
              ),
              kind: record.kind,
              action: record.action === "update" ? "update" : "create",
            };
          } catch (error) {
            throw named(error, record);
          }
        }
        const isUpdate = (r: PlannedRecord) => r.action === "update";
        const all = [...before.result.warnings, ...warnings];
        const result: StoredResult = {
          created:
            before.result.created + records.filter((r) => !isUpdate(r)).length,
          updated: before.result.updated + records.filter(isUpdate).length,
          pictures: before.result.pictures + ids.size,
          parts: [
            ...before.result.parts,
            { historyEntryId: await this.entryId(), records: records.length },
          ],
          warnings: all.slice(0, WARNINGS_MAX),
          moreWarnings:
            before.result.moreWarnings + Math.max(0, all.length - WARNINGS_MAX),
        };
        await this.prisma.worldImport.update({
          where: { id: importId },
          data: {
            saved: saved as unknown as Prisma.InputJsonValue,
            result: result as unknown as Prisma.InputJsonValue,
            progressDone: Object.keys(saved).length,
          },
        });
        return { saved, result };
      },
      { lockRenames: false },
    );
    return result;
  }

  /** The history entry that this batch's changes are recorded under. */
  private async entryId(): Promise<string> {
    const [entry] = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "ledger_entries"
      WHERE "xactId" = pg_current_xact_id()::text::bigint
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
    plan,
    proposal,
    records,
  }: Part): Promise<{ ids: Map<number, string>; warnings: ImportWarning[] }> {
    const ids = new Map<number, string>();
    const warnings: ImportWarning[] = [];
    for (const number of plan.picturesToSave(records)) {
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
          place: { file: proposal.pictures[number]!.file },
          message: `This picture was left out. ${error.message}`,
        });
      }
    }
    return { ids, warnings };
  }

  private async saveTypes({ projectId, audit, plan }: Part): Promise<void> {
    for (const { kind, slug, fields } of plan.typeChanges) {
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

  /** Writes one record and returns its slug. */
  private async saveRecord(
    at: PartInWork,
    record: PlannedRecord,
  ): Promise<string> {
    const contents = at.plan.contentsOf(
      record,
      (picture) => at.ids.get(picture) ?? null,
    );
    return contents.type === "entity"
      ? this.saveEntity(at, record, contents)
      : this.saveArticle(at, record, contents);
  }

  private async saveEntity(
    { projectId, audit, typeIds, ids, warnings }: PartInWork,
    record: PlannedRecord,
    contents: EntityContents,
  ): Promise<string> {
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
    let slug: string;
    if (record.action === "update") {
      slug = record.existing!;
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
    } else {
      const created = await this.entities.create(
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
      slug = created.slug;
    }

    const shown = new Set(
      (
        await this.prisma.entityImage.findMany({
          where: { projectId, entity: { slug } },
          select: { imageId: true },
        })
      ).map(({ imageId }) => imageId),
    );
    for (const { picture, caption } of contents.gallery) {
      const imageId = ids.get(picture);
      if (!imageId || shown.has(imageId)) continue;
      if (shown.size >= MAX_GALLERY_IMAGES) {
        warnings.push({
          place: record.proposed.place,
          message: `The gallery of ${name} is full, so some of its pictures were left out.`,
        });
        break;
      }
      shown.add(imageId);
      await this.gallery.add(
        projectId,
        slug,
        { imageId, caption: caption || null },
        audit,
        null,
      );
    }
    return slug;
  }

  private async saveArticle(
    { projectId, audit, saved, plan }: PartInWork,
    record: PlannedRecord,
    contents: ArticleContents,
  ): Promise<string> {
    const parentArticleSlug = contents.parent
      ? (saved[contents.parent]?.slug ??
        plan.records.find(({ proposed }) => proposed.key === contents.parent)
          ?.existing ??
        undefined)
      : undefined;
    const common = {
      ...(contents.category && { category: contents.category }),
      ...(record.secret && { secret: true }),
    };
    if (record.action !== "update") {
      const { slug } = await this.lore.create(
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
      return slug;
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
    return slug;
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
    const missing = more
      .split("\n\n")
      .filter((block) => !text.includes(block))
      .join("\n\n");
    const next = joined([text, missing]);
    return next === (current ?? "")
      ? { text: null, sections: [] }
      : { text: next, sections: kept };
  }
}

type BuiltIn = keyof typeof BUILT_IN_COLUMNS;

interface Part {
  importId: string;
  projectId: string;
  userId: string;
  audit: AuditContext;
  plan: ImportPlan;
  proposal: Proposal;
  records: PlannedRecord[];
}

interface PartInWork extends Part {
  /** Ids of the uploaded pictures by their number. */
  ids: Map<number, string>;
  typeIds: Map<ImportKind, string>;
  saved: Record<string, SavedRecord>;
  warnings: ImportWarning[];
}

interface Done {
  saved: Record<string, SavedRecord>;
  result: StoredResult;
}

/** Entities first, then articles, each after the article that it is under. */
function inOrder(plan: ImportPlan): PlannedRecord[] {
  const toSave = plan.records.filter(isToSave);
  const byKey = new Map(toSave.map((r) => [r.proposed.key, r]));
  const ordered = new Set(toSave.filter(({ kind }) => kind !== "ARTICLE"));
  for (const record of toSave) {
    const above: PlannedRecord[] = [];
    let at: PlannedRecord | undefined = record;
    while (at && !ordered.has(at) && !above.includes(at)) {
      above.push(at);
      at = byKey.get(plan.parentKeyOf(at) ?? "");
    }
    for (const next of above.reverse()) ordered.add(next);
  }
  return [...ordered];
}

function inParts(
  records: readonly PlannedRecord[],
  plan: ImportPlan,
): PlannedRecord[][] {
  const parts: PlannedRecord[][] = [];
  let size = PART_SIZE;
  for (const record of records) {
    const own = 1 + plan.picturesToSave([record]).size;
    if (size + own > PART_SIZE) {
      parts.push([]);
      size = 0;
    }
    parts.at(-1)!.push(record);
    size += own;
  }
  return parts;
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

/** A refusal of the services, with the record that it is about. */
function named(error: unknown, record: PlannedRecord): unknown {
  if (
    !(error instanceof HttpException) ||
    error.getStatus() >= 500 ||
    // About the world and not the record.
    error instanceof ForbiddenException
  ) {
    return error;
  }
  const { file, row } = record.proposed.place;
  return new ImportStopped(
    `${record.name} (${file}${row ? `, row ${row}` : ""}) couldn't be saved. ${error.message}`,
  );
}
