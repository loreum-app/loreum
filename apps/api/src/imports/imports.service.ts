import { isDeepStrictEqual } from "node:util";
import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";
import {
  IMPORT_LIMITS,
  type ImportChoices,
  type ImportRecordPreview,
  type ImportResult,
  type ImportReview,
  type ImportSource,
  type ImportTable,
  type WorldImport as WorldImportView,
} from "@loreum/types";
import { Prisma, type WorldImport } from "../../generated/prisma/client";
import { EntitlementsService } from "../billing/entitlements.service";
import { Clock } from "../common/clock";
import { PrismaService } from "../prisma/prisma.service";
import { WorldAccessService } from "../world-access/world-access.service";
import { FileRefusal } from "./files/refusal";
import {
  IMPORT_JOB_EVENT,
  type ImportJob,
  type ImportJobName,
} from "./import-events";
import { filesOf, ImportFiles } from "./import-files";
import { ImportSaver, ImportStopped, type StoredResult } from "./import-saver";
import type { SavedRecord } from "./plan/decide";
import { ImportPlan } from "./plan/import-plan";
import { readFiles } from "./read-files";
import { WorldSnapshots } from "./world-snapshots";

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long a step may run before the sweep takes its import for abandoned. */
const ABANDONED_MS = DAY_MS;

const UNEXPECTED =
  "Something went wrong at Loreum, and it was reported to us. Try again in a moment.";

const withWorld = {
  project: { select: { id: true, slug: true, name: true, ownerId: true } },
} satisfies Prisma.WorldImportInclude;
type ImportRow = Prisma.WorldImportGetPayload<{ include: typeof withWorld }>;

/** Where an upload goes: a world of the author's, or a new one. */
export type ImportTarget = { projectSlug: string } | { worldName: string };

/**
 * An author's imports, from the upload to the saved records. An import can be
 * seen and used only by the person who uploaded it. Reading and saving are
 * jobs of the "imports" queue.
 */
@Injectable()
export class ImportsService {
  private readonly logger = new Logger(ImportsService.name);

  constructor(
    private prisma: PrismaService,
    private worldAccess: WorldAccessService,
    private entitlements: EntitlementsService,
    private files: ImportFiles,
    private snapshots: WorldSnapshots,
    private saver: ImportSaver,
    private events: EventEmitter2,
    private clock: Clock,
  ) {}

  async create(
    userId: string,
    uploads: readonly { originalname: string; buffer: Buffer }[],
    target: ImportTarget,
  ): Promise<WorldImportView> {
    if (!uploads.length) {
      throw new BadRequestException("Choose at least one file to import.");
    }
    const total = uploads.reduce((sum, { buffer }) => sum + buffer.length, 0);
    if (total > IMPORT_LIMITS.bytes) {
      throw new BadRequestException(
        "The files can have 50 MB together. Import them in parts.",
      );
    }
    const project =
      "projectSlug" in target
        ? (
            await this.worldAccess.resolve(
              target.projectSlug,
              { userId },
              "author",
            )
          ).project
        : null;
    const now = this.clock.now().getTime();
    const { id } = await this.prisma.$transaction(async (tx) => {
      // Uploads of one person wait for each other, so that they are counted.
      const lock = `imports:${userId}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lock}))`;
      const open = await tx.worldImport.count({
        where: { userId, state: { notIn: ["DONE", "FAILED"] } },
      });
      if (open >= IMPORT_LIMITS.open) {
        throw new ConflictException(
          `You have ${open} unfinished imports. Finish or cancel one first.`,
        );
      }
      return tx.worldImport.create({
        data: {
          userId,
          projectId: project?.id,
          newWorldName: "worldName" in target ? target.worldName : null,
          files: uploads.map(({ originalname, buffer }) => ({
            name: originalname.slice(-200),
            byteSize: buffer.length,
          })),
          expiresAt: new Date(now + IMPORT_LIMITS.days * DAY_MS),
        },
      });
    });
    try {
      for (const [index, { buffer }] of uploads.entries()) {
        await this.files.putFile(id, index, buffer);
      }
      await this.queue("read-import", id);
    } catch (error) {
      await this.discard(id);
      throw error;
    }
    return this.view(await this.rowOf(userId, id));
  }

  /** The author's imports, newest first, without their reviews. */
  async list(userId: string): Promise<WorldImportView[]> {
    const rows = await this.prisma.worldImport.findMany({
      where: { userId },
      include: withWorld,
      orderBy: { createdAt: "desc" },
      take: 20,
    });
    return Promise.all(rows.map((row) => this.view(row, { review: null })));
  }

  async get(userId: string, id: string): Promise<WorldImportView> {
    return this.view(await this.rowOf(userId, id));
  }

  async preview(
    userId: string,
    id: string,
    key: string,
  ): Promise<ImportRecordPreview> {
    const row = await this.readyRow(userId, id);
    const preview = (await this.planOf(row)).preview(key);
    if (!preview) throw new NotFoundException("Record not found");
    return preview;
  }

  /**
   * Replaces the author's choices. Another way to read a spreadsheet's
   * columns means that a job reads the files again.
   */
  async choose(
    userId: string,
    id: string,
    choices: ImportChoices,
  ): Promise<WorldImportView> {
    const row = await this.readyRow(userId, id);
    const before = row.choices as ImportChoices;
    const readAgain = !isDeepStrictEqual(
      choices.tables ?? {},
      before.tables ?? {},
    );
    if (readAgain && Object.keys(row.saved as object).length) {
      throw new ConflictException(
        "Part of this spreadsheet is saved already, so its columns can't be matched in another way. Start a new import for the rest.",
      );
    }
    await this.move(id, "READY", {
      choices: choices as Prisma.InputJsonValue,
      ...(readAgain && { state: "READING", error: null }),
    });
    if (readAgain) {
      await this.queueOr("read-import", id, { state: "READY" });
    }
    return this.view(await this.rowOf(userId, id));
  }

  /** Starts saving what the review shows. */
  async save(userId: string, id: string): Promise<WorldImportView> {
    const row = await this.readyRow(userId, id);
    if (row.newWorldName === null && !row.project) {
      throw new ConflictException(
        "The world of this import was deleted. Start a new import.",
      );
    }
    const plan = await this.planOf(row);
    const review = await this.reviewOf(row, plan);
    if (!review.counts.length) {
      throw new BadRequestException(
        "Every record is left out, so there is nothing to save.",
      );
    }
    if (!review.pictures.fit) {
      throw new BadRequestException(
        "The pictures don't fit in the world owner's image storage. Import without pictures, or make room first.",
      );
    }
    if (row.project) {
      await this.entitlements.assertProjectWritable(
        this.prisma,
        row.project.id,
      );
    }
    // The job does what the author saw, whatever the world gets meanwhile.
    const confirmed: ImportChoices["records"] = Object.fromEntries(
      plan.records.map(({ proposed, name, kind, action, secret }) => [
        proposed.key,
        { name, kind, action, secret },
      ]),
    );
    await this.move(id, "READY", {
      state: "SAVING",
      confirmed: confirmed as Prisma.InputJsonValue,
      error: null,
      progressDone: 0,
      progressTotal: 0,
    });
    await this.queueOr("save-import", id, { state: "READY" });
    return this.view(await this.rowOf(userId, id));
  }

  /** Deletes the import and its files. What it saved stays in the world. */
  async remove(userId: string, id: string): Promise<void> {
    const row = await this.rowOf(userId, id);
    if (row.state === "SAVING") {
      throw new ConflictException(
        "This import is being saved. Wait until it is done; you can undo it in the world's history.",
      );
    }
    await this.discard(id);
  }

  // ── Jobs ──

  /** Reads the files of an import. Runs again safely after a crash. */
  async read(id: string): Promise<void> {
    const row = await this.prisma.worldImport.findUnique({ where: { id } });
    if (row?.state !== "READING") return;
    let { pictureCount } = row;
    try {
      const uploads = filesOf(row);
      const files = await Promise.all(
        uploads.map(async ({ name }, index) => ({
          name,
          // A plain array: a small Buffer can share its memory with others.
          bytes: new Uint8Array(await this.files.file(id, index)),
        })),
      );
      const proposal = await readFiles(
        {
          files,
          tables: (row.choices as ImportChoices).tables ?? {},
          maxRecords: IMPORT_LIMITS.records,
        },
        async (picture, contents) => {
          // Counted first, so that whatever is stored is deleted later.
          pictureCount = Math.max(pictureCount, picture + 1);
          await this.prisma.worldImport.update({
            where: { id },
            data: { pictureCount },
          });
          await this.files.putPicture(id, picture, Buffer.from(contents));
        },
      );
      await this.files.putProposal(id, proposal);
      await this.move(id, "READING", {
        state: "READY",
        source: proposal.source,
        tables: proposal.tables as unknown as Prisma.InputJsonValue,
        error: null,
      });
    } catch (error) {
      if (!(await this.prisma.worldImport.findUnique({ where: { id } }))) {
        // Cancelled meanwhile. What was stored after that is deleted here.
        await this.files.deleteAll({ ...row, pictureCount });
        return;
      }
      if (!(error instanceof FileRefusal)) throw error;
      await this.stopReading(id, error.message);
    }
  }

  /** Saves a confirmed import. Runs again safely after a crash. */
  async runSave(id: string): Promise<void> {
    const row = await this.prisma.worldImport.findUnique({ where: { id } });
    if (row?.state !== "SAVING" || row.userId === null) return;
    try {
      await this.saver.save({ ...row, userId: row.userId });
    } catch (error) {
      const isRefusal =
        error instanceof ImportStopped ||
        (error instanceof HttpException && error.getStatus() < 500);
      if (!isRefusal) throw error;
      await this.stopSaving(id, error.message);
      return;
    }
    const done = await this.prisma.worldImport.update({
      where: { id },
      data: {
        state: "DONE",
        choices: {},
        confirmed: Prisma.DbNull,
        saved: {},
        error: null,
      },
    });
    await this.files.deleteAll(done);
  }

  /** Called when a job has failed its last try. */
  async giveUp({ name, importId }: ImportJob): Promise<void> {
    if (name === "read-import") await this.stopReading(importId, UNEXPECTED);
    else await this.stopSaving(importId, UNEXPECTED);
  }

  /**
   * Deletes imports whose time is over or whose person is gone, with their
   * files. Returns how many.
   */
  async sweep(): Promise<number> {
    const now = this.clock.now();
    const rows = await this.prisma.worldImport.findMany({
      where: {
        OR: [{ expiresAt: { lt: now } }, { userId: null }],
        // Not while a job works on it.
        NOT: {
          state: { in: ["READING", "SAVING"] },
          updatedAt: { gt: new Date(now.getTime() - ABANDONED_MS) },
        },
      },
      select: { id: true },
    });
    for (const { id } of rows) await this.discard(id);
    return rows.length;
  }

  // ── Helpers ──

  /** The files go first: a row without files is found again, and not the reverse. */
  private async discard(id: string): Promise<void> {
    const row = await this.prisma.worldImport.findUnique({ where: { id } });
    if (!row) return;
    await this.files.deleteAll(row);
    await this.prisma.worldImport.deleteMany({ where: { id } });
  }

  private async stopReading(id: string, error: string): Promise<void> {
    const row = await this.prisma.worldImport.findUnique({ where: { id } });
    if (row?.state !== "READING") return;
    await this.move(id, "READING", { state: "FAILED", error });
    // Nothing more can be done with them.
    await this.files.deleteAll(row);
  }

  private async stopSaving(id: string, error: string): Promise<void> {
    await this.prisma.worldImport.updateMany({
      where: { id, state: "SAVING" },
      data: { state: "READY", confirmed: Prisma.DbNull, error },
    });
  }

  /** Changes an import that is still in the state it was read in. */
  private async move(
    id: string,
    from: WorldImport["state"],
    data: Prisma.WorldImportUpdateManyMutationInput,
  ): Promise<void> {
    const { count } = await this.prisma.worldImport.updateMany({
      where: { id, state: from },
      data,
    });
    if (!count) {
      throw new ConflictException(
        "This import changed in the meantime. Load the page again.",
      );
    }
  }

  private async queue(name: ImportJobName, importId: string): Promise<void> {
    await this.events.emitAsync(IMPORT_JOB_EVENT, {
      name,
      importId,
    } satisfies ImportJob);
  }

  /** Queues a job, or takes the import back to `before` when that fails. */
  private async queueOr(
    name: ImportJobName,
    id: string,
    before: Prisma.WorldImportUpdateInput,
  ): Promise<void> {
    try {
      await this.queue(name, id);
    } catch (error) {
      await this.prisma.worldImport.update({ where: { id }, data: before });
      throw error;
    }
  }

  private async rowOf(userId: string, id: string): Promise<ImportRow> {
    const row = await this.prisma.worldImport.findFirst({
      where: { id, userId },
      include: withWorld,
    });
    if (!row) throw new NotFoundException("Import not found");
    return row;
  }

  /** An import under review, whose person may still write into its world. */
  private async readyRow(userId: string, id: string): Promise<ImportRow> {
    const row = await this.rowOf(userId, id);
    if (row.state !== "READY") {
      throw new ConflictException(
        "This import isn't waiting for your review. Load the page again.",
      );
    }
    if (row.project) {
      await this.worldAccess.resolveById(row.project.id, { userId }, "author");
    }
    return row;
  }

  private async planOf(row: ImportRow): Promise<ImportPlan> {
    const [proposal, world] = await Promise.all([
      this.files.proposal(row.id),
      this.snapshots.of(row.project?.id ?? null),
    ]);
    return new ImportPlan(
      proposal,
      row.choices as ImportChoices,
      world,
      row.saved as unknown as Record<string, SavedRecord>,
    );
  }

  private async reviewOf(
    row: ImportRow,
    plan: ImportPlan,
  ): Promise<ImportReview> {
    const { usedBytes, limitBytes } = await this.entitlements.imageStorage(
      row.project?.ownerId ?? row.userId!,
    );
    return plan.review((bytes) => usedBytes + bytes <= limitBytes);
  }

  /** The result with whether each part can still be undone. */
  private async resultOf(row: ImportRow): Promise<ImportResult | null> {
    const stored = row.result as StoredResult | null;
    if (!stored) return null;
    const entries = await this.prisma.ledgerEntry.findMany({
      where: { id: { in: stored.parts.map((part) => part.historyEntryId) } },
      select: { id: true, undoneByEntryId: true },
    });
    return {
      ...stored,
      parts: stored.parts.map((part) => {
        const entry = entries.find(({ id }) => id === part.historyEntryId);
        const undo = !entry
          ? "expired"
          : entry.undoneByEntryId
            ? "done"
            : "possible";
        return { ...part, undo };
      }),
    };
  }

  private async view(
    row: ImportRow,
    given: { review?: null } = {},
  ): Promise<WorldImportView> {
    const showsReview = row.state === "READY" && given.review !== null;
    if (showsReview && row.project) {
      // The review names the world's records.
      await this.worldAccess.resolveById(
        row.project.id,
        { userId: row.userId! },
        "author",
      );
    }
    return {
      id: row.id,
      state: row.state,
      source: row.source as ImportSource | null,
      files: filesOf(row),
      world: row.project && { slug: row.project.slug, name: row.project.name },
      newWorldName: row.newWorldName,
      progress: { done: row.progressDone, total: row.progressTotal },
      error: row.error,
      choices: row.choices as ImportChoices,
      tables: row.tables as unknown as ImportTable[],
      review: showsReview
        ? await this.reviewOf(row, await this.planOf(row))
        : null,
      result: await this.resultOf(row),
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
    };
  }
}
