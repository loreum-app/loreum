import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  BUILT_IN_PLOT_STRUCTURES,
  PLOT_STRUCTURE_LIMITS,
  type BuiltInPlotStructureKey,
  type PlotBeat,
  type PlotBeatInput,
} from "@loreum/types";
import type { Prisma } from "../../generated/prisma/client";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import type { AuditContext } from "../audit/audit.types";
import type { Tx } from "../audit/record-snapshot";
import { PrismaService } from "../prisma/prisma.service";
import type {
  CreatePlotStructureDto,
  UpdatePlotStructureDto,
} from "./dto/plot-structure.dto";

/** What a new plotline copies from a structure. */
export interface PlotOutline {
  name: string;
  beats: readonly PlotBeat[];
}

/**
 * The writer's own plot structures. A plotline copies a structure's beats and
 * keeps no link to it, so nothing here changes a plotline. Each write also
 * returns the history entry it recorded, or null when it recorded none.
 */
@Injectable()
export class PlotStructuresService {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
  ) {}

  /** The built-in structures, and the world's own by name. */
  async list(projectId: string) {
    const own = await this.prisma.plotStructure.findMany({
      where: { projectId },
      orderBy: { name: "asc" },
    });
    return { builtIn: BUILT_IN_PLOT_STRUCTURES, own: own.map(withBeats) };
  }

  async findOne(projectId: string, id: string) {
    return withBeats(await this.stored(this.prisma, projectId, id));
  }

  /** The structure a new plotline names, or null when it starts blank. */
  async chosen(
    db: Tx,
    projectId: string,
    choice: {
      builtInStructure?: BuiltInPlotStructureKey;
      structureId?: string;
    },
  ): Promise<PlotOutline | null> {
    const { builtInStructure, structureId } = choice;
    if (builtInStructure !== undefined && structureId !== undefined) {
      throw new BadRequestException(
        "Send either builtInStructure or structureId, not both.",
      );
    }
    if (builtInStructure !== undefined) {
      const builtIn = BUILT_IN_PLOT_STRUCTURES.find(
        ({ key }) => key === builtInStructure,
      );
      if (!builtIn) {
        throw new BadRequestException(
          `builtInStructure "${builtInStructure}" matches no built-in structure.`,
        );
      }
      return builtIn;
    }
    if (structureId === undefined) return null;
    return withBeats(await this.stored(db, projectId, structureId));
  }

  /**
   * Saves a plotline's plot points, in order, as a structure. A beat is named
   * by the point's label, which keeps the beat's name when the title says what
   * happens in the story, or by its title when it has no label. Descriptions
   * and links are the story's own, so they stay behind.
   */
  async create(
    projectId: string,
    dto: CreatePlotStructureDto,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const plotline = await tx.plotline.findUnique({
        where: { projectId_slug: { projectId, slug: dto.plotlineSlug } },
        select: {
          plotPoints: {
            orderBy: [{ sequenceNumber: "asc" }, { id: "asc" }],
            select: {
              title: true,
              label: true,
              guidance: true,
              targetPosition: true,
            },
          },
        },
      });
      if (!plotline) throw new NotFoundException("Plotline not found");
      const beats = plotline.plotPoints.map(
        ({ title, label, guidance, targetPosition }): PlotBeat => ({
          name: label?.trim() || title.trim(),
          guidance,
          targetPosition,
        }),
      );
      assertUsableBeats(beats);
      await this.assertNameFree(tx, projectId, dto.name);

      const created = await tx.plotStructure.create({
        data: {
          projectId,
          name: dto.name,
          description: dto.description,
          beats: asJson(beats),
        },
      });
      await ledger.record({
        projectId,
        operation: "CREATE",
        model: "PlotStructure",
        targetId: created.id,
      });
      return {
        structure: withBeats(created),
        historyEntryId: ledger.entryIdFor("PlotStructure", created.id) ?? null,
      };
    });
  }

  async update(
    projectId: string,
    id: string,
    dto: UpdatePlotStructureDto,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const before = await ledger.capture(
        projectId,
        "PlotStructure",
        id,
        "update",
      );
      const structure = await this.stored(tx, projectId, id);
      if (dto.name !== undefined && dto.name !== structure.name) {
        await this.assertNameFree(tx, projectId, dto.name);
      }

      const updated = await tx.plotStructure.update({
        where: { id },
        data: {
          ...(dto.name !== undefined && { name: dto.name }),
          ...(dto.description !== undefined && {
            description: dto.description,
          }),
          ...(dto.beats !== undefined && {
            beats: asJson(dto.beats.map(fullBeat)),
          }),
        },
      });
      await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "PlotStructure",
        targetId: id,
        before,
      });
      return {
        structure: withBeats(updated),
        historyEntryId: ledger.entryIdFor("PlotStructure", id) ?? null,
      };
    });
  }

  async delete(projectId: string, id: string, audit?: AuditContext) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const before = await ledger.capture(
        projectId,
        "PlotStructure",
        id,
        "delete",
      );
      await this.stored(tx, projectId, id);
      await tx.plotStructure.delete({ where: { id } });
      await ledger.record({
        projectId,
        operation: "DELETE",
        model: "PlotStructure",
        targetId: id,
        before,
      });
      return { historyEntryId: ledger.entryIdFor("PlotStructure", id) ?? null };
    });
  }

  private async stored(db: Tx, projectId: string, id: string) {
    const structure = await db.plotStructure.findFirst({
      where: { id, projectId },
    });
    if (!structure) throw new NotFoundException("Plot structure not found");
    return structure;
  }

  /**
   * Checked before writing so a taken name is a clear conflict. The unique
   * index stops a concurrent save that takes the name first.
   */
  private async assertNameFree(db: Tx, projectId: string, name: string) {
    const clash = await db.plotStructure.findUnique({
      where: { projectId_name: { projectId, name } },
      select: { id: true },
    });
    if (clash) {
      throw new ConflictException(
        `A plot structure called "${name}" already exists.`,
      );
    }
  }
}

function fullBeat({ name, guidance, targetPosition }: PlotBeatInput): PlotBeat {
  return {
    name,
    guidance: guidance ?? null,
    targetPosition: targetPosition ?? null,
  };
}

const asJson = (beats: PlotBeat[]) => beats as unknown as Prisma.InputJsonValue;

/** The limits a DTO checks for sent beats, for beats read from a plotline. */
function assertUsableBeats(beats: PlotBeat[]): void {
  if (!beats.length) {
    throw new BadRequestException(
      "This plotline has no plot points, so there is nothing to save as a structure.",
    );
  }
  if (beats.length > PLOT_STRUCTURE_LIMITS.beats) {
    throw new BadRequestException(
      `A structure holds up to ${PLOT_STRUCTURE_LIMITS.beats} beats, and this plotline has ${beats.length} plot points.`,
    );
  }
  beats.forEach(({ name }, index) => {
    if (!name) {
      throw new BadRequestException(
        `Plot point ${index + 1} has no title or label to name its beat. Give it one first.`,
      );
    }
    if (name.length > PLOT_STRUCTURE_LIMITS.beatName) {
      throw new BadRequestException(
        `Plot point ${index + 1}'s name is too long for a beat: use up to ${PLOT_STRUCTURE_LIMITS.beatName} characters in its label.`,
      );
    }
  });
}

/** A stored structure with its Json beats checked and typed. */
function withBeats<S extends { id: string; beats: Prisma.JsonValue }>(
  structure: S,
): Omit<S, "beats"> & { beats: PlotBeat[] } {
  return { ...structure, beats: readBeats(structure) };
}

function readBeats({
  id,
  beats,
}: {
  id: string;
  beats: Prisma.JsonValue;
}): PlotBeat[] {
  if (!Array.isArray(beats)) {
    throw new Error(`Plot structure ${id} has no list of beats`);
  }
  return beats.map((beat) => {
    const { name, guidance, targetPosition } = (beat ?? {}) as Record<
      string,
      unknown
    >;
    if (typeof name !== "string") {
      throw new Error(`Plot structure ${id} has a beat without a name`);
    }
    return {
      name,
      guidance: typeof guidance === "string" ? guidance : null,
      targetPosition:
        typeof targetPosition === "number" ? targetPosition : null,
    };
  });
}
