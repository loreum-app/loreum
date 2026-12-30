import { HttpException, Injectable } from "@nestjs/common";
import type { WorldImport } from "../../generated/prisma/client";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { auditContextFromUser } from "../audit/audit.types";
import { Clock } from "../common/clock";
import { PrismaService } from "../prisma/prisma.service";
import { WorldAccessService } from "../world-access/world-access.service";
import { ImportStopped, keepRun, type ImportRun } from "./import-run";
import { SavedParts } from "./saved-parts";

/**
 * Takes a saved import back, one part after the other, with the undo that the
 * world's history uses. A run after a crash goes on with the parts that are left.
 */
@Injectable()
export class ImportUndoer {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
    private worldAccess: WorldAccessService,
    private savedParts: SavedParts,
    private clock: Clock,
  ) {}

  async undo(
    row: WorldImport & { userId: string },
    run: string,
  ): Promise<void> {
    const { projectId, userId, progressTotal: total } = row;
    if (projectId === null) {
      throw new ImportStopped("The world of this import was deleted.");
    }
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, username: true },
    });
    const audit = { ...auditContextFromUser(user), importId: row.id };
    const mine: ImportRun = { importId: row.id, state: "UNDOING", run };
    const left = await this.savedParts.toUndo(row);
    let done = Math.max(0, total - left.length);
    await keepRun(this.prisma, mine, {
      progressDone: done,
      savingFrom: done,
      savingSince: this.clock.now(),
    });
    for (const { historyEntryId } of left) {
      try {
        // They can lose their place in the world between two parts.
        const viewer = await this.worldAccess.resolveById(
          projectId,
          { userId },
          "author",
        );
        await this.auditLedger.undo(viewer, historyEntryId, audit);
      } catch (error) {
        // The author can undo a part in the history at the same time.
        if (!(await this.savedParts.isUndone(projectId, historyEntryId))) {
          throw stopped(error, done, total);
        }
      }
      done += 1;
      await keepRun(this.prisma, mine, { progressDone: done });
    }
  }
}

/** A refusal of the undo, with how far it came. */
function stopped(error: unknown, done: number, total: number): unknown {
  if (!(error instanceof HttpException) || error.getStatus() >= 500) {
    return error;
  }
  return new ImportStopped(
    `${error.message} ${
      done
        ? `Loreum undid ${done} of ${total} parts of this import, starting with the newest. The other ${total - done === 1 ? "part is" : "parts are"} unchanged.`
        : "Nothing from this import was undone."
    }`,
  );
}
