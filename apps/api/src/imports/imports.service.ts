import { randomUUID } from "node:crypto";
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
  type ImportReview,
  type ImportSource,
  type ImportTable,
  type WorldImport as WorldImportView,
} from "@loreum/types";
import {
  Prisma,
  type Visibility,
  type WorldImport,
} from "../../generated/prisma/client";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { EntitlementsService } from "../billing/entitlements.service";
import { PlanLimitsService } from "../billing/plan-limits.service";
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
import { ImportPlanner, type PlanThread } from "./import-planner";
import { ImportStopped, RunTakenOver, type ImportRun } from "./import-run";
import { ImportSaver } from "./import-saver";
import { importTemplate } from "./import-template";
import { ImportUndoer } from "./import-undoer";
import { readFiles } from "./read-files";
import { EMPTY_WORLD } from "./plan/world-snapshot";
import { SavedParts } from "./saved-parts";
import { deleteOldUploads } from "./upload-folder";
import { WorldSnapshots } from "./world-snapshots";

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long a step may run before the sweep takes its import for abandoned. */
const ABANDONED_MS = DAY_MS;
/**
 * A save or undo that has written nothing for this long has stalled. A part
 * takes two minutes at most, and its pictures are counted as they are stored.
 */
const STALLED_MS = 10 * 60_000;
/** The same for one that still waits in the queue. */
const LOST_MS = 60 * 60_000;
/** How often a read looks whether its import was cancelled. */
const CANCELLED_CHECK_MS = 2_000;
/** Pictures are counted before they are stored, this many at a time. */
const PICTURE_BLOCK = 100;

const UNEXPECTED =
  "Something went wrong, and the error was reported to us. Try again in a moment.";

const STALLED = {
  SAVING: "The import stopped partway. Press Import again to add the rest.",
  UNDOING: "The undo stopped partway. Undo the import again to finish.",
};

/** What a save or an undo that ends early goes back to. */
const STOPPED = {
  SAVING: { state: "READY", confirmed: Prisma.DbNull, savingRun: null },
  UNDOING: { state: "DONE", savingRun: null },
} satisfies Record<
  ImportRun["state"],
  Prisma.WorldImportUpdateManyMutationInput
>;

/** What the job is when it has done everything. */
const FINISHED = {
  SAVING: {
    state: "DONE",
    choices: {},
    confirmed: Prisma.DbNull,
    saved: {},
    savingRun: null,
    error: null,
  },
  UNDOING: { state: "DONE", savingRun: null, error: null },
} satisfies Record<
  ImportRun["state"],
  Prisma.WorldImportUpdateManyMutationInput
>;

const WORLD_DELETED =
  "The world of this import was deleted. Start a new import.";

const withWorld = {
  project: {
    select: {
      id: true,
      slug: true,
      name: true,
      ownerId: true,
      visibility: true,
    },
  },
} satisfies Prisma.WorldImportInclude;
type ImportRow = Prisma.WorldImportGetPayload<{ include: typeof withWorld }>;

/** What a list leaves in the database: it can be megabytes for each import. */
const NOT_LISTED = {
  tables: [],
  choices: {},
  readyChoices: null,
  confirmed: null,
  saved: {},
} satisfies Partial<WorldImport>;

const isRunning = ({ state }: Pick<WorldImport, "state">) =>
  state === "SAVING" || state === "UNDOING";

/** Who else than its members can read a world. A new one is private. */
const AUDIENCES = {
  PUBLIC: "public",
  UNLISTED: "link",
  PRIVATE: "members",
} as const satisfies Record<Visibility, ImportReview["audience"]>;

/** Where an upload goes: a world of the author's, or a new one. */
export type ImportTarget = { projectSlug: string } | { worldName: string };

export interface Upload {
  originalname: string;
  /** Of the file on this server. */
  path: string;
  size: number;
}

/**
 * An author's imports, from the upload to the saved records. An import can be
 * seen and used only by the person who uploaded it. Reading is a job of the
 * "imports" queue; saving and undoing are jobs of "import-saves".
 */
@Injectable()
export class ImportsService {
  private readonly logger = new Logger(ImportsService.name);

  constructor(
    private prisma: PrismaService,
    private worldAccess: WorldAccessService,
    private entitlements: EntitlementsService,
    private planLimits: PlanLimitsService,
    private auditLedger: AuditLedgerService,
    private files: ImportFiles,
    private snapshots: WorldSnapshots,
    private savedParts: SavedParts,
    private planner: ImportPlanner,
    private saver: ImportSaver,
    private undoer: ImportUndoer,
    private events: EventEmitter2,
    private clock: Clock,
  ) {}

  /** Refuses another upload while the person has too many unfinished imports. */
  async assertRoomForUpload(
    userId: string,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    const open = await tx.worldImport.count({
      where: { userId, state: { notIn: ["DONE", "UNDOING", "FAILED"] } },
    });
    if (open >= IMPORT_LIMITS.open) {
      throw new ConflictException(
        `You have ${open} unfinished imports. Finish or cancel one first.`,
      );
    }
  }

  async create(
    userId: string,
    uploads: readonly Upload[],
    target: ImportTarget,
  ): Promise<WorldImportView> {
    if (!uploads.length) {
      throw new BadRequestException("Choose at least one file to import.");
    }
    const total = uploads.reduce((sum, { size }) => sum + size, 0);
    if (total > IMPORT_LIMITS.bytes) {
      throw new BadRequestException(
        "One import can be up to 50 MB. Split the files into smaller imports.",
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
      await this.assertNoneIsRead(userId, tx);
      await this.assertRoomForUpload(userId, tx);
      await this.assertWorldTakes(project?.id ?? null, userId, tx);
      return tx.worldImport.create({
        data: {
          userId,
          projectId: project?.id,
          newWorldName: "worldName" in target ? target.worldName : null,
          files: uploads.map(({ originalname, size }) => ({
            name: originalname.slice(-200),
            byteSize: size,
          })),
          expiresAt: new Date(now + IMPORT_LIMITS.days * DAY_MS),
        },
      });
    });
    try {
      for (const [index, { path }] of uploads.entries()) {
        await this.files.putFile(id, index, path);
      }
      await this.queue("read-import", id);
    } catch (error) {
      await this.discard(id);
      throw error;
    }
    return this.view(await this.rowOf(userId, id));
  }

  /** A blank spreadsheet for this world's types, or for the built-in ones. */
  async template(userId: string, projectSlug?: string): Promise<Buffer> {
    if (projectSlug === undefined) return importTemplate(EMPTY_WORLD);
    const { project } = await this.worldAccess.resolve(
      projectSlug,
      { userId },
      "author",
    );
    await this.assertWorldTakes(project.id, userId, this.prisma);
    return importTemplate(await this.snapshots.typesOf(project.id));
  }

  /** The author's imports, newest first, without what only the review shows. */
  async list(userId: string): Promise<WorldImportView[]> {
    await this.freeStalled({ userId });
    const rows = await this.prisma.worldImport.findMany({
      where: { userId },
      include: withWorld,
      omit: {
        tables: true,
        choices: true,
        readyChoices: true,
        confirmed: true,
        saved: true,
      },
      orderBy: { createdAt: "desc" },
      take: 20,
    });
    return Promise.all(
      rows.map((row) => this.view({ ...row, ...NOT_LISTED }, { brief: true })),
    );
  }

  async get(userId: string, id: string): Promise<WorldImportView> {
    await this.freeStalled({ userId });
    return this.view(await this.rowOf(userId, id));
  }

  async preview(
    userId: string,
    id: string,
    key: string,
  ): Promise<ImportRecordPreview> {
    const row = await this.readyRow(userId, id);
    const preview = await this.withPlan(row, (plan) =>
      plan.ask("preview", key),
    );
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
    if (readAgain && (await this.hasSaved(row))) {
      throw new ConflictException(
        "Part of this spreadsheet is already imported, so you can't change its columns. Start a new import for the rest.",
      );
    }
    await this.prisma.$transaction(async (tx) => {
      if (readAgain) await this.assertNoneIsRead(userId, tx);
      await this.move(
        id,
        "READY",
        {
          choices: choices as Prisma.InputJsonValue,
          ...(readAgain && {
            state: "READING",
            error: null,
            // Reading may fail, and then the review goes on with these.
            readyChoices: before as Prisma.InputJsonValue,
          }),
        },
        tx,
      );
    });
    if (readAgain) {
      await this.queueOr("read-import", id, {
        state: "READY",
        choices: before as Prisma.InputJsonValue,
        readyChoices: Prisma.DbNull,
      });
    }
    return this.view(await this.rowOf(userId, id));
  }

  /** Starts saving what the review shows. */
  async save(userId: string, id: string): Promise<WorldImportView> {
    await this.freeStalled({ userId });
    const row = await this.readyRow(userId, id);
    await this.assertTarget(row);
    // The job does what the author saw, whatever the world gets meanwhile.
    const { review, confirmed } = await this.withPlan(row, async (plan) => ({
      review: await this.reviewOf(row, plan),
      confirmed: await plan.ask("confirmed"),
    }));
    if (!review.counts.length) {
      throw new BadRequestException(
        "Every record is set to Don't import. Choose at least one record to import.",
      );
    }
    if (!review.pictures.fit) {
      throw new BadRequestException(
        "These pictures don't fit in the world owner's image storage. Import without them, or free up space first.",
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await this.assertNoneRuns(userId, tx);
      await this.move(
        id,
        "READY",
        {
          state: "SAVING",
          confirmed: confirmed as Prisma.InputJsonValue,
          error: null,
          progressDone: 0,
          progressTotal: 0,
          savingRun: null,
          savingSince: null,
          savingFrom: 0,
          savingAfter: null,
        },
        tx,
      );
    });
    await this.queueOr("save-import", id, {
      state: "READY",
      confirmed: Prisma.DbNull,
    });
    return this.view(await this.rowOf(userId, id));
  }

  /** Starts taking back everything of a saved import that the history holds. */
  async undo(userId: string, id: string): Promise<WorldImportView> {
    await this.freeStalled({ userId });
    const row = await this.rowOf(userId, id);
    if (row.state !== "DONE") {
      throw new ConflictException(
        "This import isn't done, so it can't be undone. Reload the page.",
      );
    }
    if (!row.project) {
      throw new ConflictException("The world of this import was deleted.");
    }
    await this.worldAccess.resolveById(row.project.id, { userId }, "author");
    const parts = await this.savedParts.toUndo(row);
    if (!parts.length) {
      throw new ConflictException(
        "Nothing from this import can be undone any more.",
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await this.assertNoneRuns(userId, tx);
      await this.assertWorldTakes(row.project!.id, userId, tx);
      await this.move(
        id,
        "DONE",
        {
          state: "UNDOING",
          error: null,
          progressDone: 0,
          progressTotal: parts.length,
          savingRun: null,
          savingSince: null,
          savingFrom: 0,
        },
        tx,
      );
    });
    await this.queueOr("undo-import", id, { state: "DONE" });
    return this.view(await this.rowOf(userId, id));
  }

  /** Deletes the import and its files. What it saved stays in the world. */
  async remove(userId: string, id: string): Promise<void> {
    await this.freeStalled({ userId });
    const row = await this.rowOf(userId, id);
    if (row.state === "SAVING") {
      throw new ConflictException(
        "This import is still running. You can remove it when it's done.",
      );
    }
    if (row.state === "UNDOING") {
      throw new ConflictException(
        "This import is being undone. Wait until it is done.",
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
    // A cancelled import must not keep the reader from the next one.
    const cancelled = new AbortController();
    const watch = setInterval(() => {
      this.prisma.worldImport
        .count({ where: { id } })
        .then(
          (count) =>
            count || cancelled.abort(new Error("The import was cancelled")),
        )
        // The next look finds out, and the read has a time limit.
        .catch((error: Error) =>
          this.logger.warn(`Couldn't look up import ${id}: ${error.message}`),
        );
    }, CANCELLED_CHECK_MS);
    try {
      const uploads = filesOf(row);
      const files = await Promise.all(
        uploads.map(async ({ name }, index) => ({
          name,
          // A plain array: a small Buffer can share its memory with others.
          bytes: new Uint8Array(await this.files.file(id, index)),
        })),
      );
      const { types } = await this.snapshots.typesOf(row.projectId);
      const { source, tables, proposal } = await readFiles(
        {
          files,
          tables: (row.choices as ImportChoices).tables ?? {},
          maxRecords: IMPORT_LIMITS.records,
          typeNames: types.map(({ name }) => name),
        },
        async (picture, contents) => {
          // Counted first, so that whatever is stored is deleted later.
          if (picture >= pictureCount) {
            pictureCount = picture + PICTURE_BLOCK;
            await this.prisma.worldImport.update({
              where: { id },
              data: { pictureCount },
            });
          }
          await this.files.putPicture(id, picture, Buffer.from(contents));
        },
        { signal: cancelled.signal },
      );
      await this.files.putProposal(id, proposal);
      await this.move(id, "READING", {
        state: "READY",
        source,
        tables: tables as unknown as Prisma.InputJsonValue,
        readyChoices: Prisma.DbNull,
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
    } finally {
      clearInterval(watch);
    }
  }

  /** Saves a confirmed import. */
  async runSave(id: string): Promise<void> {
    const saved = await this.run(id, "SAVING", (row, run) =>
      this.saver.save(row, run),
    );
    if (saved) await this.files.deleteAll(saved);
  }

  /** Takes a saved import back. */
  async runUndo(id: string): Promise<void> {
    await this.run(id, "UNDOING", (row, run) => this.undoer.undo(row, run));
  }

  /**
   * Does the work of a save or an undo. Runs again safely after a crash, and
   * beside a run that was taken for dead: only the last one to start can
   * write. Resolves to the import when this run has finished it.
   */
  private async run(
    id: string,
    state: ImportRun["state"],
    work: (row: WorldImport & { userId: string }, run: string) => Promise<void>,
  ): Promise<WorldImport | null> {
    const savingRun = randomUUID();
    const mine = { id, state, savingRun };
    const { count } = await this.prisma.worldImport.updateMany({
      where: { id, state, userId: { not: null } },
      data: { savingRun },
    });
    if (!count) return null;
    const row = await this.prisma.worldImport.findUniqueOrThrow({
      where: { id },
    });
    try {
      await work({ ...row, userId: row.userId! }, savingRun);
    } catch (error) {
      if (error instanceof RunTakenOver) {
        this.logger.warn(`Another run works on import ${id}; this one ends`);
        return null;
      }
      const isRefusal =
        error instanceof ImportStopped ||
        (error instanceof HttpException && error.getStatus() < 500);
      await this.prisma.worldImport.updateMany({
        where: mine,
        data: isRefusal
          ? { ...STOPPED[state], error: error.message }
          : { savingRun: null },
      });
      if (!isRefusal) throw error;
      return null;
    }
    const done = await this.prisma.worldImport.updateMany({
      where: mine,
      data: FINISHED[state],
    });
    return done.count ? row : null;
  }

  /** Called when a job has failed its last try. */
  async giveUp({ name, importId }: ImportJob): Promise<void> {
    if (name === "read-import") {
      await this.stopReading(importId, UNEXPECTED);
      return;
    }
    await this.stopRun(
      name === "undo-import" ? "UNDOING" : "SAVING",
      { id: importId, savingRun: null },
      UNEXPECTED,
    );
  }

  /**
   * Deletes imports whose time is over or whose person is gone, with their
   * files, and uploads that a crash left on this server. Returns how many
   * imports.
   */
  async sweep(): Promise<number> {
    await this.freeStalled({});
    const now = this.clock.now();
    await deleteOldUploads(now);
    const rows = await this.prisma.worldImport.findMany({
      where: {
        OR: [{ expiresAt: { lt: now } }, { userId: null }],
        // Not while a job works on it.
        NOT: {
          state: { in: ["READING", "SAVING", "UNDOING"] },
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
    if (row.readyChoices !== null) {
      // The files were read before, in the way that the author chose then.
      await this.move(id, "READING", {
        state: "READY",
        choices: row.readyChoices,
        readyChoices: Prisma.DbNull,
        error: `Your last changes didn't work with these files, so your earlier choices are back. ${error}`,
      });
      return;
    }
    await this.move(id, "READING", { state: "FAILED", error });
    // Nothing more can be done with them.
    await this.files.deleteAll(row);
  }

  private async stopRun(
    state: ImportRun["state"],
    where: Prisma.WorldImportWhereInput,
    error: string,
  ): Promise<void> {
    await this.prisma.worldImport.updateMany({
      where: { ...where, state },
      data: { ...STOPPED[state], error },
    });
  }

  /**
   * Ends saves and undos that have stopped without a word. A run that is
   * alive after all can't write any more, because it isn't the import's
   * `savingRun`.
   */
  private async freeStalled(
    of: Pick<Prisma.WorldImportWhereInput, "userId">,
  ): Promise<void> {
    const before = (ms: number) => ({
      lt: new Date(this.clock.now().getTime() - ms),
    });
    for (const state of ["SAVING", "UNDOING"] as const) {
      await this.stopRun(
        state,
        {
          ...of,
          OR: [
            { savingRun: { not: null }, updatedAt: before(STALLED_MS) },
            { updatedAt: before(LOST_MS) },
          ],
        },
        STALLED[state],
      );
    }
  }

  /**
   * Refuses a second save or undo of one person, so that they can't keep
   * everyone else's waiting. Holds the person's imports until `tx` ends.
   */
  private async assertNoneRuns(
    userId: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    await this.lockImportsOf(userId, tx);
    const running = await tx.worldImport.findFirst({
      where: { userId, state: { in: ["SAVING", "UNDOING"] } },
      select: { state: true },
    });
    if (running) {
      throw new ConflictException(
        `Another import of yours is being ${running.state === "SAVING" ? "added to a world" : "undone"}. Wait until it is done.`,
      );
    }
  }

  /**
   * Refuses to read a second import of one person, so that they can't keep
   * the reader from everyone else. Holds the person's imports until `tx` ends.
   */
  private async assertNoneIsRead(
    userId: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    await this.lockImportsOf(userId, tx);
    const reading = await tx.worldImport.count({
      where: { userId, state: "READING" },
    });
    if (reading) {
      throw new ConflictException(
        "Loreum is still reading another import of yours. Wait until it is done, or cancel it.",
      );
    }
  }

  /** Makes one person's uploads and saves wait for each other to be counted. */
  private async lockImportsOf(
    userId: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const lock = `imports:${userId}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lock}))`;
  }

  /** Refuses a world that is read-only, or a new one past the plan's limit. */
  private async assertWorldTakes(
    projectId: string | null,
    userId: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    if (projectId) {
      await this.entitlements.assertProjectWritable(tx, projectId);
    } else await this.planLimits.assertRoomForWorld(tx, userId);
  }

  private async assertTarget(row: ImportRow): Promise<void> {
    // A new world that this import made and saved into is gone, too.
    const isGone =
      !row.project &&
      (row.newWorldName === null || Object.keys(row.saved as object).length);
    if (isGone) throw new ConflictException(WORLD_DELETED);
    await this.prisma.$transaction((tx) =>
      this.assertWorldTakes(row.project?.id ?? null, row.userId!, tx),
    );
  }

  /** Changes an import that is still in the state it was read in. */
  private async move(
    id: string,
    from: WorldImport["state"],
    data: Prisma.WorldImportUpdateManyMutationInput,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    const { count } = await tx.worldImport.updateMany({
      where: { id, state: from },
      data,
    });
    if (!count) {
      throw new ConflictException(
        "This import changed while you were working on it. Reload the page.",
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
        "This import can't be changed now. Reload the page.",
      );
    }
    if (row.project) {
      await this.worldAccess.resolveById(row.project.id, { userId }, "author");
    }
    return row;
  }

  private withPlan<T>(
    row: ImportRow,
    use: (plan: PlanThread) => Promise<T>,
  ): Promise<T> {
    const load = async () => {
      const [proposal, world] = await Promise.all([
        this.files.proposal(row.id),
        this.snapshots.of(row.project?.id ?? null),
      ]);
      return {
        proposal,
        choices: row.choices as ImportChoices,
        world,
        saved: await this.savedParts.records(row, world),
      };
    };
    return this.planner.answer(row.userId!, load, use);
  }

  /** Whether the world holds any record that this import saved. */
  private async hasSaved(row: ImportRow): Promise<boolean> {
    if (!Object.keys(row.saved as object).length) return false;
    const world = await this.snapshots.of(row.project?.id ?? null);
    const saved = await this.savedParts.records(row, world);
    return Object.keys(saved).length > 0;
  }

  private async reviewOf(
    row: ImportRow,
    plan: PlanThread,
  ): Promise<ImportReview> {
    const ownerId = row.project?.ownerId ?? row.userId!;
    const { usedBytes, limitBytes } =
      await this.entitlements.imageStorage(ownerId);
    const { review, historyEntries } = await plan.ask(
      "review",
      limitBytes - usedBytes,
    );
    const { limit, losesEarlier } = await this.auditLedger.historyAfter(
      row.project?.id ?? null,
      ownerId,
      historyEntries,
    );
    return {
      ...review,
      audience: AUDIENCES[row.project?.visibility ?? "PRIVATE"],
      refusal: await this.refusalOf(row),
      history: {
        entries: historyEntries,
        limit,
        losesEarlier,
        canUndoAll: historyEntries * 2 <= limit,
      },
    };
  }

  private async refusalOf(row: ImportRow): Promise<string | null> {
    try {
      await this.assertTarget(row);
      return null;
    } catch (error) {
      if (!(error instanceof HttpException) || error.getStatus() >= 500) {
        throw error;
      }
      return error.message;
    }
  }

  private progressOf(row: ImportRow): WorldImportView["progress"] {
    const { progressDone: done, progressTotal: total, savingSince } = row;
    const doneNow = done - row.savingFrom;
    const elapsedMs =
      this.clock.now().getTime() - (savingSince?.getTime() ?? 0);
    return {
      done,
      total,
      secondsLeft:
        isRunning(row) && savingSince && doneNow > 0
          ? Math.ceil((elapsedMs / doneNow / 1000) * (total - done))
          : null,
    };
  }

  private async view(
    row: ImportRow,
    { brief = false } = {},
  ): Promise<WorldImportView> {
    const showsReview = row.state === "READY" && !brief;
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
      progress: this.progressOf(row),
      error: row.error,
      choices: row.choices as ImportChoices,
      tables: row.tables as unknown as ImportTable[],
      review: showsReview
        ? await this.withPlan(row, (plan) => this.reviewOf(row, plan))
        : null,
      result: await this.savedParts.result(row, {
        findsBeyond: !brief && !isRunning(row),
      }),
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
    };
  }
}
