import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { MAX_ROUTE_WAYPOINTS } from "@loreum/references";
import type { MapPin, MapPoint, MapRoute, MapSummary } from "@loreum/types";
import type { Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import type { Visibility } from "../world-access/visibility";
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
  distanceAcross: true,
  distanceUnit: true,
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
          location: { select: { waypoint: true } },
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
    waypoint: entity.location?.waypoint ?? false,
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

/** The longest route name. */
export const MAX_ROUTE_NAME_LENGTH = 100;

/** A route to draw between two pinned locations, by their slugs. */
export interface RouteDrawing {
  fromSlug: string;
  toSlug: string;
  /** The points between the pins, in order from the fromSlug pin. */
  waypoints: MapPoint[];
  name?: string | null;
  /**
   * The journey (a timeline event with a travelled-from place) the route
   * belongs to; it must join the journey's two places. Left out for a road.
   */
  eventId?: string | null;
}

/** The longest distance unit, such as "days' ride". */
export const MAX_DISTANCE_UNIT_LENGTH = 40;

/**
 * A map's scale as stored, from an update that may set or clear it: both
 * fields together, the distance positive and the unit not blank.
 */
export function mapScale(change: {
  distanceAcross?: number | null;
  distanceUnit?: string | null;
}): { distanceAcross: number | null; distanceUnit: string | null } | null {
  const { distanceAcross, distanceUnit } = change;
  if (distanceAcross === undefined && distanceUnit === undefined) return null;
  if (distanceAcross === null && (distanceUnit ?? null) === null) {
    return { distanceAcross: null, distanceUnit: null };
  }
  const unit = distanceUnit?.trim() ?? "";
  if (
    typeof distanceAcross !== "number" ||
    !Number.isFinite(distanceAcross) ||
    distanceAcross <= 0 ||
    unit === "" ||
    unit.length > MAX_DISTANCE_UNIT_LENGTH
  ) {
    throw new BadRequestException(
      `A scale is a positive distanceAcross with a distanceUnit of 1 to ${MAX_DISTANCE_UNIT_LENGTH} characters; send both, or both null to clear it.`,
    );
  }
  return { distanceAcross, distanceUnit: unit };
}

/** Changes to a route; waypoints run from its fromEntityId pin. */
export interface RouteChange {
  waypoints?: MapPoint[];
  name?: string | null;
}

/** A waypoint as stored in a route's JSON column. */
type StoredPoint = { x: number; y: number };

/** Waypoints as stored: only x and y, checked to be on the image. */
function routeWaypoints(waypoints: readonly MapPoint[]): StoredPoint[] {
  if (!Array.isArray(waypoints) || waypoints.length > MAX_ROUTE_WAYPOINTS) {
    throw new BadRequestException(
      `A route has at most ${MAX_ROUTE_WAYPOINTS} waypoints.`,
    );
  }
  return waypoints.map((point) => {
    for (const value of [point?.x, point?.y]) {
      if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        value < 0 ||
        value > 1
      ) {
        throw new BadRequestException(
          "A waypoint's x and y are fractions of the image, from 0 to 1.",
        );
      }
    }
    return { x: point.x, y: point.y };
  });
}

/** A route's name as stored: trimmed, and null when empty. */
function routeName(name: string | null | undefined): string | null {
  const trimmed = name?.trim() ?? "";
  if (trimmed.length > MAX_ROUTE_NAME_LENGTH) {
    throw new BadRequestException(
      `A route's name is at most ${MAX_ROUTE_NAME_LENGTH} characters.`,
    );
  }
  return trimmed || null;
}

function storedWaypoints(routeId: string, value: unknown): MapPoint[] {
  if (
    !Array.isArray(value) ||
    !value.every(
      (point: unknown) =>
        typeof point === "object" &&
        point !== null &&
        typeof (point as MapPoint).x === "number" &&
        typeof (point as MapPoint).y === "number",
    )
  ) {
    throw new Error(`Map route ${routeId} has malformed waypoints`);
  }
  return value.map((point: MapPoint) => ({ x: point.x, y: point.y }));
}

/** The routes of a map, by the names of their ends. */
export async function routesOf(db: Tx, mapId: string): Promise<MapRoute[]> {
  const rows = await db.mapRoute.findMany({
    where: { mapId },
    select: {
      id: true,
      fromEntityId: true,
      toEntityId: true,
      name: true,
      waypoints: true,
      eventId: true,
      from: { select: { entity: { select: { name: true } } } },
      to: { select: { entity: { select: { name: true } } } },
    },
  });
  return rows
    .sort(
      (a, b) =>
        a.from.entity.name.localeCompare(b.from.entity.name) ||
        a.to.entity.name.localeCompare(b.to.entity.name) ||
        a.id.localeCompare(b.id),
    )
    .map((row) => ({
      id: row.id,
      fromEntityId: row.fromEntityId,
      toEntityId: row.toEntityId,
      name: row.name,
      waypoints: storedWaypoints(row.id, row.waypoints),
      eventId: row.eventId,
    }));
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

  /**
   * The maps the reader may see: a restricted reader doesn't see the map of
   * a hidden place, as on the public wiki, and pins count only places they
   * may see.
   */
  async list(projectId: string, reader: Visibility): Promise<MapSummary[]> {
    const rows = await this.prisma.map.findMany({
      where: {
        projectId,
        // `is` is needed: Prisma matches no map with a place for a bare
        // `location: {}`, the filter of a reader from whom nothing is hidden.
        ...(reader.restricted && {
          OR: [
            { locationId: null },
            { location: { is: reader.where.entity() } },
          ],
        }),
      },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: {
        ...mapSummarySelect,
        _count: {
          select: {
            placements: { where: { entity: reader.where.entity() } },
          },
        },
      },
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
      const scale = mapScale(dto);
      if (scale) Object.assign(data, scale);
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
      await this.recordMapChange(ledger, projectId, map.id, before);
      return {
        pins: await pinsOf(tx, map.id),
        historyEntryId: ledger.entryIdFor("Map", map.id) ?? null,
      };
    });
  }

  /**
   * Removes locations' pins from a map, as one update of the map. The
   * routes that end at a removed pin go with it.
   */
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
      await this.recordMapChange(ledger, projectId, map.id, before);
      return {
        pins: await pinsOf(tx, map.id),
        historyEntryId: ledger.entryIdFor("Map", map.id) ?? null,
      };
    });
  }

  /**
   * Draws a route between two pinned locations as one update of the map.
   * A pair of places has at most one route, whichever way it was drawn.
   * Returns the map's routes.
   */
  async createRoute(
    projectId: string,
    mapSlug: string,
    drawing: RouteDrawing,
    audit?: AuditContext,
  ) {
    const waypoints = routeWaypoints(drawing.waypoints);
    const name = routeName(drawing.name);
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const map = await this.findBySlug(projectId, mapSlug, tx);
      const before = await ledger.capture(projectId, "Map", map.id, "update");
      await this.drawRoute(tx, projectId, map.id, drawing, waypoints, name);
      await this.recordMapChange(ledger, projectId, map.id, before);
      return {
        routes: await routesOf(tx, map.id),
        historyEntryId: ledger.entryIdFor("Map", map.id) ?? null,
      };
    });
  }

  /**
   * Draws routes, replacing the waypoints and name of a route the pair
   * already has, as one update of the map. Returns the map's routes.
   */
  async setRoutes(
    projectId: string,
    mapSlug: string,
    drawings: RouteDrawing[],
    audit?: AuditContext,
  ) {
    if (drawings.length === 0) {
      throw new BadRequestException("Name at least one route to draw.");
    }
    const checked = drawings.map((drawing) => ({
      drawing,
      waypoints: routeWaypoints(drawing.waypoints),
      name: routeName(drawing.name),
    }));
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const map = await this.findBySlug(projectId, mapSlug, tx);
      const before = await ledger.capture(projectId, "Map", map.id, "update");
      const seen = new Set<string>();
      for (const { drawing, waypoints, name } of checked) {
        const key = drawing.eventId
          ? `journey\n${drawing.eventId}`
          : [drawing.fromSlug, drawing.toSlug].sort().join("\n");
        if (seen.has(key)) {
          throw new BadRequestException(
            drawing.eventId
              ? `The route of journey "${drawing.eventId}" is listed twice; a journey has one route per map.`
              : `The route between "${drawing.fromSlug}" and "${drawing.toSlug}" is listed twice; a pair of places has one road per map.`,
          );
        }
        seen.add(key);
        await this.drawRoute(tx, projectId, map.id, drawing, waypoints, name, {
          replace: true,
        });
      }
      await this.recordMapChange(ledger, projectId, map.id, before);
      return {
        routes: await routesOf(tx, map.id),
        historyEntryId: ledger.entryIdFor("Map", map.id) ?? null,
      };
    });
  }

  /**
   * Puts a journey on a map as one update of the map: pins the destination
   * when `newPin` is given, and draws the journey's route from its from pin.
   * The journey's event must already exist; JourneysService runs this in the
   * same history entry as the event. Resolves to the route's id.
   */
  async drawJourney(
    projectId: string,
    mapSlug: string,
    journey: {
      eventId: string;
      fromSlug: string;
      toSlug: string;
      waypoints: MapPoint[];
      newPin?: { x: number; y: number };
    },
    audit?: AuditContext,
  ): Promise<string> {
    const waypoints = routeWaypoints(journey.waypoints);
    if (journey.newPin) assertOnImage(journey.newPin);
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const map = await this.findBySlug(projectId, mapSlug, tx);
      const before = await ledger.capture(projectId, "Map", map.id, "update");
      if (journey.newPin) {
        const entityId = await resolveLocationSlug(
          tx,
          projectId,
          journey.toSlug,
        );
        const pinned = await tx.mapPlacement.findUnique({
          where: { mapId_entityId: { mapId: map.id, entityId } },
          select: { entityId: true },
        });
        if (pinned) {
          throw new BadRequestException(
            `"${journey.toSlug}" already has a pin on this map; finish the journey at that pin.`,
          );
        }
        await tx.mapPlacement.create({
          data: { projectId, mapId: map.id, entityId, ...journey.newPin },
        });
      }
      const routeId = await this.drawRoute(
        tx,
        projectId,
        map.id,
        {
          fromSlug: journey.fromSlug,
          toSlug: journey.toSlug,
          waypoints: journey.waypoints,
          eventId: journey.eventId,
        },
        waypoints,
        null,
      );
      await this.recordMapChange(ledger, projectId, map.id, before);
      return routeId;
    });
  }

  /** Reshapes or renames a route as one update of the map. */
  async updateRoute(
    projectId: string,
    mapSlug: string,
    routeId: string,
    change: RouteChange,
    audit?: AuditContext,
  ) {
    const data: { waypoints?: StoredPoint[]; name?: string | null } = {};
    if (change.waypoints !== undefined) {
      data.waypoints = routeWaypoints(change.waypoints);
    }
    if (change.name !== undefined) data.name = routeName(change.name);
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const map = await this.findBySlug(projectId, mapSlug, tx);
      const before = await ledger.capture(projectId, "Map", map.id, "update");
      const updated = await tx.mapRoute.updateMany({
        where: { id: routeId, mapId: map.id },
        data,
      });
      if (updated.count === 0) {
        throw new NotFoundException("This map has no such route.");
      }
      await this.recordMapChange(ledger, projectId, map.id, before);
      return {
        routes: await routesOf(tx, map.id),
        historyEntryId: ledger.entryIdFor("Map", map.id) ?? null,
      };
    });
  }

  /** Removes routes from a map as one update of the map; the pins stay. */
  async deleteRoutes(
    projectId: string,
    mapSlug: string,
    routeIds: string[],
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const map = await this.findBySlug(projectId, mapSlug, tx);
      const before = await ledger.capture(projectId, "Map", map.id, "update");
      for (const routeId of new Set(routeIds)) {
        const removed = await tx.mapRoute.deleteMany({
          where: { id: routeId, mapId: map.id },
        });
        if (removed.count === 0) {
          throw new NotFoundException(`This map has no route "${routeId}".`);
        }
      }
      await this.recordMapChange(ledger, projectId, map.id, before);
      return {
        routes: await routesOf(tx, map.id),
        historyEntryId: ledger.entryIdFor("Map", map.id) ?? null,
      };
    });
  }

  /**
   * Writes one route between two pinned locations, its ends stored in id
   * order with the waypoints turned around to match. Refuses a pair that
   * already has a road, or a journey that already has a route on the map,
   * unless `replace` is set. Resolves to the route's id. Callers capture
   * the map first, which locks it until the transaction ends, so the check
   * below sees a route another draw on the map has committed, and two draws
   * at once get the same refusal instead of a unique-index error.
   */
  private async drawRoute(
    tx: Tx,
    projectId: string,
    mapId: string,
    drawing: RouteDrawing,
    waypoints: StoredPoint[],
    name: string | null,
    options: { replace?: boolean } = {},
  ): Promise<string> {
    const fromId = await this.pinnedLocation(
      tx,
      projectId,
      mapId,
      drawing.fromSlug,
    );
    const toId = await this.pinnedLocation(
      tx,
      projectId,
      mapId,
      drawing.toSlug,
    );
    if (fromId === toId) {
      throw new BadRequestException("A route joins two different places.");
    }
    const ends =
      fromId < toId
        ? { fromEntityId: fromId, toEntityId: toId, waypoints }
        : {
            fromEntityId: toId,
            toEntityId: fromId,
            waypoints: [...waypoints].reverse(),
          };
    const eventId = drawing.eventId
      ? await this.journeyJoining(tx, projectId, drawing.eventId, fromId, toId)
      : null;
    const existing = await tx.mapRoute.findFirst({
      where: eventId
        ? { mapId, eventId }
        : {
            mapId,
            fromEntityId: ends.fromEntityId,
            toEntityId: ends.toEntityId,
            eventId: null,
          },
      select: { id: true },
    });
    if (existing && !options.replace) {
      throw new ConflictException(
        eventId
          ? "This journey already has a route on this map; change that one instead."
          : `"${drawing.fromSlug}" and "${drawing.toSlug}" already have a road on this map; change that one instead.`,
      );
    }
    if (existing) {
      // A journey's route keeps its id when its ends change, so the ends
      // are written too.
      await tx.mapRoute.update({
        where: { id: existing.id },
        data: { ...ends, name },
      });
      return existing.id;
    }
    const created = await tx.mapRoute.create({
      data: { mapId, ...ends, name, eventId },
      select: { id: true },
    });
    return created.id;
  }

  /**
   * The id of a journey of this world whose two places are `a` and `b`, in
   * either order. A route belongs to a journey only when it joins them.
   */
  private async journeyJoining(
    tx: Tx,
    projectId: string,
    eventId: string,
    a: string,
    b: string,
  ): Promise<string> {
    const event = await tx.timelineEvent.findFirst({
      where: { id: eventId, projectId },
      select: { id: true, travelledFromId: true, locationId: true },
    });
    if (!event) {
      throw new BadRequestException(
        `eventId "${eventId}" is not a timeline event of this world.`,
      );
    }
    const ends = [event.travelledFromId, event.locationId];
    if (!event.travelledFromId || !ends.includes(a) || !ends.includes(b)) {
      throw new BadRequestException(
        "A journey's route joins the place the journey leaves from and the place it arrives at.",
      );
    }
    return event.id;
  }

  /** The id of a location pinned on the map, by its slug. */
  private async pinnedLocation(
    tx: Tx,
    projectId: string,
    mapId: string,
    slug: string,
  ): Promise<string> {
    const entityId = await resolveLocationSlug(tx, projectId, slug);
    const pin = await tx.mapPlacement.findUnique({
      where: { mapId_entityId: { mapId, entityId } },
      select: { entityId: true },
    });
    if (!pin) {
      throw new BadRequestException(
        `"${slug}" has no pin on this map; a route runs between pins.`,
      );
    }
    return entityId;
  }

  private async recordMapChange(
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
