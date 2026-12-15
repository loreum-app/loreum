import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { MapPin, MapSummary } from "@loreum/types";
import type { Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import {
  AuditLedgerService,
  LedgerWriter,
} from "../audit/audit-ledger.service";
import { AuditContext } from "../audit/audit.types";
import { Tx } from "../audit/record-snapshot";
import { generateUniqueSlug } from "../common/utils/slug";
import { resolveEntitySlug } from "../common/utils/resolve-slugs";
import { CreateMapDto } from "./dto/create-map.dto";
import { UpdateMapDto } from "./dto/update-map.dto";

export const mapSummarySelect = {
  id: true,
  slug: true,
  name: true,
  imageId: true,
  width: true,
  height: true,
  location: { select: { id: true, name: true, slug: true } },
  _count: { select: { placements: true } },
} satisfies Prisma.MapSelect;

type MapSummaryRow = Prisma.MapGetPayload<{ select: typeof mapSummarySelect }>;

export function mapSummary(row: MapSummaryRow): MapSummary {
  const { _count, ...map } = row;
  return { ...map, pinCount: _count.placements };
}

/** A pin to place or move: a location entity and where it goes on the image. */
export interface PinPlacement {
  locationSlug: string;
  x: number;
  y: number;
}

/** The pins of a map with the other maps that show each pinned place. */
export async function pinsOf(db: Tx, mapId: string): Promise<MapPin[]> {
  const placements = await db.mapPlacement.findMany({
    where: { mapId },
    orderBy: [{ entity: { name: "asc" } }, { entityId: "asc" }],
    select: {
      x: true,
      y: true,
      entity: {
        select: {
          id: true,
          name: true,
          slug: true,
          mapsShowing: {
            where: { id: { not: mapId } },
            orderBy: [{ name: "asc" }, { id: "asc" }],
            select: { slug: true, name: true },
          },
        },
      },
    },
  });
  return placements.map(({ x, y, entity }) => ({
    entityId: entity.id,
    name: entity.name,
    slug: entity.slug,
    x,
    y,
    maps: entity.mapsShowing,
  }));
}

function assertOnImage(placement: { x: number; y: number }): void {
  for (const value of [placement.x, placement.y]) {
    if (!Number.isFinite(value) || value < 0 || value > 1) {
      throw new BadRequestException(
        "A pin's x and y are fractions of the image, from 0 to 1.",
      );
    }
  }
}

/**
 * A world's maps and the location pins on them. Every write is one entry in
 * the world's history: pins are part of their map, so placing, moving, or
 * removing them is an update of the map, and undoing it restores the pins
 * as they were.
 */
@Injectable()
export class MapsService {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
  ) {}

  async list(projectId: string): Promise<MapSummary[]> {
    const rows = await this.prisma.map.findMany({
      where: { projectId },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: mapSummarySelect,
    });
    return rows.map(mapSummary);
  }

  async findBySlug(projectId: string, slug: string, db: Tx = this.prisma) {
    const map = await db.map.findUnique({
      where: { projectId_slug: { projectId, slug } },
      select: mapSummarySelect,
    });
    if (!map) throw new NotFoundException("Map not found");
    return map;
  }

  async create(projectId: string, dto: CreateMapDto, audit?: AuditContext) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const image = await this.imageOf(tx, projectId, dto.imageId);
      const locationId = dto.locationSlug
        ? await resolveLocationSlug(tx, projectId, dto.locationSlug)
        : null;
      const slug = await generateUniqueSlug(tx, "map", dto.name, projectId);
      const created = await tx.map.create({
        data: {
          projectId,
          name: dto.name,
          slug,
          imageId: image.id,
          width: image.width,
          height: image.height,
          locationId,
        },
        select: { id: true },
      });
      await ledger.record({
        projectId,
        operation: "CREATE",
        model: "Map",
        targetId: created.id,
      });
      return this.written(tx, ledger, projectId, slug, created.id);
    });
  }

  async update(
    projectId: string,
    slug: string,
    dto: UpdateMapDto,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const map = await this.findBySlug(projectId, slug, tx);
      const before = await ledger.capture(projectId, "Map", map.id, "update");

      const data: Prisma.MapUncheckedUpdateInput = {};
      let newSlug = map.slug;
      if (dto.name !== undefined && dto.name !== map.name) {
        newSlug = await generateUniqueSlug(
          tx,
          "map",
          dto.name,
          projectId,
          map.id,
        );
        data.name = dto.name;
        data.slug = newSlug;
      }
      if (dto.imageId !== undefined) {
        const image = await this.imageOf(tx, projectId, dto.imageId);
        data.imageId = image.id;
        data.width = image.width;
        data.height = image.height;
      }
      if (dto.locationSlug !== undefined) {
        data.locationId =
          dto.locationSlug === null
            ? null
            : await resolveLocationSlug(tx, projectId, dto.locationSlug);
      }
      await tx.map.update({ where: { id: map.id }, data });
      await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "Map",
        targetId: map.id,
        before,
      });
      return this.written(tx, ledger, projectId, newSlug, map.id);
    });
  }

  /** Deletes a map with its pins; the locations stay. */
  async delete(projectId: string, slug: string, audit?: AuditContext) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const map = await this.findBySlug(projectId, slug, tx);
      const before = await ledger.capture(projectId, "Map", map.id, "delete");
      await tx.map.delete({ where: { id: map.id } });
      await ledger.record({
        projectId,
        operation: "DELETE",
        model: "Map",
        targetId: map.id,
        before,
      });
      return { historyEntryId: ledger.entryIdFor("Map", map.id) ?? null };
    });
  }

  /**
   * Places locations on a map, or moves the pins they already have, as one
   * update of the map. Returns the map's pins.
   */
  async placePins(
    projectId: string,
    mapSlug: string,
    placements: PinPlacement[],
    audit?: AuditContext,
  ) {
    if (placements.length === 0) {
      throw new BadRequestException("Name at least one pin to place.");
    }
    placements.forEach(assertOnImage);
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const map = await this.findBySlug(projectId, mapSlug, tx);
      const before = await ledger.capture(projectId, "Map", map.id, "update");
      const seen = new Set<string>();
      for (const placement of placements) {
        const entityId = await resolveLocationSlug(
          tx,
          projectId,
          placement.locationSlug,
        );
        if (seen.has(entityId)) {
          throw new BadRequestException(
            `"${placement.locationSlug}" is listed twice; a location has one pin per map.`,
          );
        }
        seen.add(entityId);
        await tx.mapPlacement.upsert({
          where: { mapId_entityId: { mapId: map.id, entityId } },
          create: {
            projectId,
            mapId: map.id,
            entityId,
            x: placement.x,
            y: placement.y,
          },
          update: { x: placement.x, y: placement.y },
        });
      }
      await this.recordPinChange(ledger, projectId, map.id, before);
      return {
        pins: await pinsOf(tx, map.id),
        historyEntryId: ledger.entryIdFor("Map", map.id) ?? null,
      };
    });
  }

  /** Removes locations' pins from a map, as one update of the map. */
  async removePins(
    projectId: string,
    mapSlug: string,
    locationSlugs: string[],
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const map = await this.findBySlug(projectId, mapSlug, tx);
      const before = await ledger.capture(projectId, "Map", map.id, "update");
      for (const slug of new Set(locationSlugs)) {
        const entityId = await resolveLocationSlug(tx, projectId, slug);
        const removed = await tx.mapPlacement.deleteMany({
          where: { mapId: map.id, entityId },
        });
        if (removed.count === 0) {
          throw new NotFoundException(`"${slug}" has no pin on this map.`);
        }
      }
      await this.recordPinChange(ledger, projectId, map.id, before);
      return {
        pins: await pinsOf(tx, map.id),
        historyEntryId: ledger.entryIdFor("Map", map.id) ?? null,
      };
    });
  }

  private async recordPinChange(
    ledger: LedgerWriter,
    projectId: string,
    mapId: string,
    before: Awaited<ReturnType<LedgerWriter["capture"]>>,
  ): Promise<void> {
    await ledger.record({
      projectId,
      operation: "UPDATE",
      model: "Map",
      targetId: mapId,
      before,
    });
  }

  /** An image of this world, which a map can show. */
  private async imageOf(db: Tx, projectId: string, imageId: string) {
    const image = await db.image.findFirst({
      where: { id: imageId, projectId },
      select: { id: true, width: true, height: true },
    });
    if (!image) {
      throw new BadRequestException(
        `imageId "${imageId}" is not an image uploaded to this world.`,
      );
    }
    return image;
  }

  private async written(
    tx: Tx,
    ledger: LedgerWriter,
    projectId: string,
    slug: string,
    mapId: string,
  ) {
    return {
      map: mapSummary(await this.findBySlug(projectId, slug, tx)),
      historyEntryId: ledger.entryIdFor("Map", mapId) ?? null,
    };
  }
}

function resolveLocationSlug(
  db: Tx,
  projectId: string,
  slug: string,
): Promise<string> {
  return resolveEntitySlug(db, projectId, slug, "locationSlug", "LOCATION");
}
