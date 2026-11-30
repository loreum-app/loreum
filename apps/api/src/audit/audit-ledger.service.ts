import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { EntitlementsService } from "../billing/entitlements.service";
import { AuditContext } from "./audit.types";
import {
  captureRecord,
  compactForStorage,
  deleteCreated,
  expandStored,
  isReversible,
  LedgerModel,
  lockRecord,
  RecordSnapshot,
  restoreDeleted,
  restoreUpdated,
  StoredRestore,
  Tx,
  viewOf,
} from "./record-snapshot";

export type LedgerChange = "CREATE" | "UPDATE" | "DELETE";

export interface LedgerRecordInput {
  projectId: string;
  operation: LedgerChange;
  model: LedgerModel;
  targetId: string;
  /** State before the change; required for UPDATE and DELETE. */
  before?: RecordSnapshot | null;
  /** State after the change; captured automatically when omitted. */
  after?: RecordSnapshot | null;
}

/**
 * Bound to one database transaction. Without an audit context (internal
 * calls), capture still locks the record but returns null, and record does
 * nothing, so callers can use the same code path either way.
 */
export interface LedgerWriter {
  readonly enabled: boolean;
  /**
   * Locks the record until the transaction ends, then snapshots it. Call it
   * before reading anything the write depends on, so a concurrent undo of the
   * same record runs either entirely before or entirely after this write.
   * "delete" also captures what the delete takes with it.
   */
  capture(
    projectId: string,
    model: LedgerModel,
    targetId: string,
    purpose: "update" | "delete",
  ): Promise<RecordSnapshot | null>;
  record(input: LedgerRecordInput): Promise<void>;
}

interface FindOptions {
  targetModel?: string;
  targetId?: string;
  limit?: number;
  offset?: number;
}

// Snapshots of large records (a work with many scenes) take several queries.
const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 30_000 };

@Injectable()
export class AuditLedgerService {
  private readonly logger = new Logger(AuditLedgerService.name);

  constructor(
    private prisma: PrismaService,
    private entitlements: EntitlementsService,
  ) {}

  /**
   * Runs a domain write and its ledger entry in one transaction, so a change
   * is never committed without its history entry or vice versa. Retention
   * pruning runs after commit.
   */
  async transact<T>(
    audit: AuditContext | undefined,
    work: (tx: Tx, ledger: LedgerWriter) => Promise<T>,
  ): Promise<T> {
    const touchedProjects = new Set<string>();
    const result = await this.prisma.$transaction(async (tx) => {
      const ledger: LedgerWriter = {
        enabled: audit !== undefined,
        capture: async (projectId, model, targetId, purpose) => {
          const ref = { projectId, model, targetId };
          await lockRecord(tx, ref);
          if (!audit) return null;
          return captureRecord(tx, ref, {
            dependents: purpose === "delete",
          });
        },
        record: async (input) => {
          if (!audit) return;
          await this.appendEntry(tx, input, audit);
          touchedProjects.add(input.projectId);
        },
      };
      return work(tx, ledger);
    }, TRANSACTION_OPTIONS);

    for (const projectId of touchedProjects) this.schedulePrune(projectId);
    return result;
  }

  /** Writes one ledger entry inside the caller's transaction. */
  async appendEntry(
    tx: Tx,
    input: LedgerRecordInput,
    actor: AuditContext,
  ): Promise<void> {
    const after =
      input.after !== undefined
        ? input.after
        : input.operation === "DELETE"
          ? null
          : await captureRecord(
              tx,
              {
                projectId: input.projectId,
                model: input.model,
                targetId: input.targetId,
              },
              { dependents: false },
            );
    const before = input.before ?? null;
    const beforeView = viewOf(before);
    const reversible =
      isReversible(input.model, input.operation) &&
      (input.operation === "CREATE" || before !== null);

    await tx.ledgerEntry.create({
      data: {
        projectId: input.projectId,
        operation: input.operation,
        targetModel: input.model,
        targetId: input.targetId,
        beforeData: json(beforeView),
        afterData: json(viewOf(after)),
        restoreData: restoreDataFor(input.operation, before, beforeView),
        reversible,
        actorType: actor.type,
        actorId: actor.id,
        actorLabel: actor.label,
      },
    });
  }

  async findByProject(projectId: string, options?: FindOptions) {
    const where: Prisma.LedgerEntryWhereInput = { projectId };
    if (options?.targetModel) where.targetModel = options.targetModel;
    if (options?.targetId) where.targetId = options.targetId;

    const [entries, total] = await Promise.all([
      this.prisma.ledgerEntry.findMany({
        where,
        omit: { restoreData: true },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: options?.limit ?? 50,
        skip: options?.offset ?? 0,
      }),
      this.prisma.ledgerEntry.count({ where }),
    ]);

    return { entries, total };
  }

  async findById(projectId: string, id: string) {
    const entry = await this.prisma.ledgerEntry.findFirst({
      where: { id, projectId },
      omit: { restoreData: true },
    });
    if (!entry) throw new NotFoundException("Ledger entry not found");
    return entry;
  }

  /**
   * Reverses the change an entry recorded and appends an UNDO entry, in one
   * transaction. The entry is claimed with a conditional update first, so of
   * two concurrent undo requests exactly one reverses the change.
   */
  async undo(projectId: string, entryId: string, actor: AuditContext) {
    return this.transact(actor, async (tx) => {
      const found = await tx.ledgerEntry.findFirst({
        where: { id: entryId, projectId },
        select: { targetModel: true, targetId: true },
      });
      if (!found) throw new NotFoundException("Ledger entry not found");
      const model = found.targetModel as LedgerModel;
      const ref = { projectId, model, targetId: found.targetId };

      // Waits for any write or undo in flight on this record, so the checks
      // below see its committed result.
      await lockRecord(tx, ref);
      const entry = await tx.ledgerEntry.findFirstOrThrow({
        where: { id: entryId, projectId },
      });
      if (entry.operation === "UNDO") {
        throw new BadRequestException("An undo can't itself be undone.");
      }
      if (entry.undoneByEntryId) {
        throw new ConflictException("This change has already been undone.");
      }
      if (!entry.reversible) {
        throw new BadRequestException(
          "This change can't be undone. It was recorded before undo was available, or it is a project creation.",
        );
      }

      const later = await tx.ledgerEntry.findFirst({
        where: {
          projectId,
          targetModel: entry.targetModel,
          targetId: entry.targetId,
          createdAt: { gt: entry.createdAt },
          operation: { not: "UNDO" },
          undoneByEntryId: null,
        },
        select: { id: true },
      });
      if (later) {
        throw new ConflictException(
          "This item was changed after this entry; undo the later change first.",
        );
      }

      const current = await captureRecord(tx, ref, {
        dependents: entry.operation === "CREATE",
      });

      const undoEntry = await tx.ledgerEntry.create({
        data: {
          projectId,
          operation: "UNDO",
          targetModel: entry.targetModel,
          targetId: entry.targetId,
          beforeData: json(viewOf(current)),
          afterData: Prisma.JsonNull,
          undoOfEntryId: entry.id,
          reversible: false,
          actorType: actor.type,
          actorId: actor.id,
          actorLabel: actor.label,
        },
      });

      const claimed = await tx.ledgerEntry.updateMany({
        where: { id: entry.id, undoneByEntryId: null },
        data: { undoneByEntryId: undoEntry.id },
      });
      if (claimed.count !== 1) {
        throw new ConflictException("This change has already been undone.");
      }

      const stored = entry.restoreData as unknown as StoredRestore | null;
      const restore =
        stored &&
        expandStored(
          stored,
          entry.beforeData as Record<string, unknown> | null,
        );
      switch (entry.operation) {
        case "CREATE":
          await deleteCreated(tx, current);
          break;
        case "UPDATE":
          await restoreUpdated(tx, restore!);
          break;
        case "DELETE":
          await restoreDeleted(tx, restore!);
          break;
      }

      return tx.ledgerEntry.update({
        where: { id: undoEntry.id },
        data: {
          afterData: json(
            viewOf(await captureRecord(tx, ref, { dependents: false })),
          ),
        },
        omit: { restoreData: true },
      });
    });
  }

  private schedulePrune(projectId: string) {
    this.pruneForProject(projectId).catch((err: Error) =>
      this.logger.warn(`Ledger prune failed: ${err.message}`),
    );
  }

  /**
   * Keeps the newest entries up to the plan's cap. A single statement keyed on
   * the cap (not on a count taken earlier) is safe to run concurrently: a
   * second run finds nothing past the cap to delete.
   */
  private async pruneForProject(projectId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { ownerId: true },
    });
    if (!project) return;

    const { maxLedgerEntries } = await this.entitlements.limits(
      project.ownerId,
    );

    const pruned = await this.prisma.$executeRaw`
      DELETE FROM "ledger_entries"
      WHERE "id" IN (
        SELECT "id" FROM "ledger_entries"
        WHERE "projectId" = ${projectId}
        ORDER BY "createdAt" DESC, "id" DESC
        OFFSET ${maxLedgerEntries}
      )
    `;
    if (pruned > 0) {
      this.logger.log(
        `Pruned ${pruned} ledger entries for project ${projectId}`,
      );
    }
  }
}

/**
 * What an undo needs: nothing for a CREATE (it deletes the current record),
 * the record's own rows for an UPDATE, and everything the delete removed for a
 * DELETE.
 */
function restoreDataFor(
  operation: LedgerChange,
  before: RecordSnapshot | null,
  beforeView: Record<string, unknown> | null,
): Prisma.InputJsonValue | typeof Prisma.DbNull {
  if (operation === "CREATE" || !before) return Prisma.DbNull;
  return compactForStorage(
    before,
    beforeView,
  ) as unknown as Prisma.InputJsonValue;
}

function json(
  value: object | null,
): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  return value === null ? Prisma.JsonNull : (value as Prisma.InputJsonValue);
}
