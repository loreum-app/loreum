import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  MAP_REGION_COLORS,
  MAX_MAP_LAYER_NAME_LENGTH,
  MAX_MAP_LAYERS,
  MAX_MAP_REGION_NAME_LENGTH,
  MAX_MAP_REGION_POINTS,
  MAX_MAP_REGIONS,
  type CreateMapLayerRequest,
  type MapRegionInput,
  type UpdateMapLayerRequest,
} from "@loreum/types";
import type { AuditContext } from "../audit/audit.types";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import type { Tx } from "../audit/record-snapshot";
import { AppConfig } from "../config/app.config";
import { loadStatusCalendar } from "../entities/entity-statuses";
import { PrismaService } from "../prisma/prisma.service";
import { contentsOf, layersOf, regionsOf } from "./map-contents";
import { saveRegionShapes } from "./map-region-shapes";
import { layerOnMap, MapsService } from "./maps.service";

/**
 * A map's layers and regions. Like pins and routes they are part of their
 * map, so every write is one update of the map in the world's history.
 */
@Injectable()
export class MapLayersService {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
    private maps: MapsService,
    private config: AppConfig,
  ) {}

  /** Adds a layer after the map's others. Returns the map's layers. */
  async createLayer(
    projectId: string,
    mapSlug: string,
    input: CreateMapLayerRequest,
    audit?: AuditContext,
  ) {
    const name = nameOf("layer", input.name, MAX_MAP_LAYER_NAME_LENGTH);
    if (input.secret) this.assertMaySetSecret();
    return this.change(projectId, mapSlug, audit, async (tx, mapId) => {
      const layers = await layersOf(tx, mapId);
      if (layers.length >= MAX_MAP_LAYERS) {
        throw new BadRequestException(
          `A map has at most ${MAX_MAP_LAYERS} layers.`,
        );
      }
      assertNameFree(layers, name);
      const last = await tx.mapLayer.aggregate({
        where: { mapId },
        _max: { sortOrder: true },
      });
      await tx.mapLayer.create({
        data: {
          projectId,
          mapId,
          name,
          sortOrder: (last._max.sortOrder ?? -1) + 1,
          shownAtFirst: input.shownAtFirst,
          secret: input.secret,
        },
      });
      return { layers: await layersOf(tx, mapId) };
    });
  }

  /** Renames a layer or changes who sees it. Returns the map's layers. */
  async updateLayer(
    projectId: string,
    mapSlug: string,
    layerId: string,
    input: UpdateMapLayerRequest,
    audit?: AuditContext,
  ) {
    const name =
      input.name === undefined
        ? undefined
        : nameOf("layer", input.name, MAX_MAP_LAYER_NAME_LENGTH);
    return this.change(projectId, mapSlug, audit, async (tx, mapId) => {
      const layers = await layersOf(tx, mapId);
      const layer = layers.find(({ id }) => id === layerId);
      if (!layer) throw new NotFoundException("This map has no such layer.");
      if (input.secret && !layer.secret) this.assertMaySetSecret();
      if (name !== undefined) {
        assertNameFree(
          layers.filter(({ id }) => id !== layerId),
          name,
        );
      }
      await tx.mapLayer.update({
        where: { id: layerId },
        data: { name, shownAtFirst: input.shownAtFirst, secret: input.secret },
      });
      return { layers: await layersOf(tx, mapId) };
    });
  }

  /** Puts a map's layers in the order given. Returns the map's layers. */
  async reorderLayers(
    projectId: string,
    mapSlug: string,
    layerIds: string[],
    audit?: AuditContext,
  ) {
    return this.change(projectId, mapSlug, audit, async (tx, mapId) => {
      const stored = new Set((await layersOf(tx, mapId)).map(({ id }) => id));
      const given = new Set(layerIds);
      if (
        given.size !== layerIds.length ||
        given.size !== stored.size ||
        layerIds.some((id) => !stored.has(id))
      ) {
        throw new BadRequestException(
          "The new order lists each of the map's layers once.",
        );
      }
      for (const [sortOrder, id] of layerIds.entries()) {
        await tx.mapLayer.update({ where: { id }, data: { sortOrder } });
      }
      return { layers: await layersOf(tx, mapId) };
    });
  }

  /**
   * Deletes a layer. What is on it moves to the base layer, which everyone
   * sees, so callers warn first when the layer is secret. Returns everything
   * on the map.
   */
  async deleteLayer(
    projectId: string,
    mapSlug: string,
    layerId: string,
    audit?: AuditContext,
  ) {
    return this.change(projectId, mapSlug, audit, async (tx, mapId) => {
      // The foreign keys to the layer clear layerId on what is on it.
      const deleted = await tx.mapLayer.deleteMany({
        where: { id: layerId, mapId },
      });
      if (deleted.count === 0) {
        throw new NotFoundException("This map has no such layer.");
      }
      return { contents: await contentsOf(tx, { projectId, id: mapId }) };
    });
  }

  /**
   * Draws and changes regions as one update of the map. All are saved, or
   * none when any is refused, such as one that is no longer on this map or
   * whose shapes have changed since the version sent.
   * Returns the map's regions.
   */
  async saveRegions(
    projectId: string,
    mapSlug: string,
    inputs: readonly MapRegionInput[],
    audit?: AuditContext,
  ) {
    if (inputs.length === 0 || inputs.length > MAX_MAP_REGIONS) {
      throw new BadRequestException(
        `Save 1 to ${MAX_MAP_REGIONS} regions at a time.`,
      );
    }
    const ids = inputs.flatMap(({ id }) => (id === undefined ? [] : [id]));
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException("Each region is listed once in a save.");
    }
    return this.change(projectId, mapSlug, audit, async (tx, mapId) => {
      const stored = new Map(
        (
          await tx.mapRegion.findMany({
            where: { mapId, id: { in: ids } },
            select: { id: true, name: true },
          })
        ).map((region) => [region.id, region]),
      );
      if (stored.size !== ids.length) {
        throw new NotFoundException(
          "Nothing was saved, because a region in this save is no longer on this map. Reload the map and try again.",
        );
      }
      const calendar = await loadStatusCalendar(tx, projectId);
      for (const input of inputs) {
        const current =
          input.id === undefined ? undefined : stored.get(input.id);
        const data = {
          name:
            input.name === undefined
              ? undefined
              : nameOf("region", input.name, MAX_MAP_REGION_NAME_LENGTH),
          color: input.color === undefined ? undefined : colorOf(input.color),
          layerId: await layerOnMap(tx, mapId, input.layerId),
          entityId: await regionOwner(tx, projectId, input.entitySlug),
        };
        const { name = current?.name, color } = data;
        let regionId = current?.id;
        if (regionId === undefined) {
          if (name === undefined || color === undefined || !input.shapes) {
            throw new BadRequestException(
              "A new region needs name, color, and shapes; to change a region, send its id.",
            );
          }
          const created = await tx.mapRegion.create({
            data: { ...data, name, color, projectId, mapId },
            select: { id: true },
          });
          regionId = created.id;
        } else {
          await tx.mapRegion.update({ where: { id: regionId }, data });
        }
        if (input.shapes) {
          await saveRegionShapes(
            tx,
            { projectId, mapId, id: regionId, name: name! },
            input.shapes,
            calendar,
            input.id === undefined ? undefined : input.shapesVersion,
          );
        }
      }
      await assertRegionLimits(tx, mapId);
      return { regions: await regionsOf(tx, { projectId, id: mapId }) };
    });
  }

  /** Removes a region. Returns the map's regions. */
  async deleteRegion(
    projectId: string,
    mapSlug: string,
    regionId: string,
    audit?: AuditContext,
  ) {
    return this.change(projectId, mapSlug, audit, async (tx, mapId) => {
      const removed = await tx.mapRegion.deleteMany({
        where: { id: regionId, mapId },
      });
      if (removed.count === 0) {
        throw new NotFoundException("This map has no such region.");
      }
      return { regions: await regionsOf(tx, { projectId, id: mapId }) };
    });
  }

  /** The id of the map's layer with this name, ignoring case, or null. */
  async findLayerId(
    projectId: string,
    mapSlug: string,
    name: string,
  ): Promise<string | null> {
    const map = await this.maps.findBySlug(projectId, mapSlug);
    const layer = (await layersOf(this.prisma, map.id)).find((candidate) =>
      sameName(candidate.name, name),
    );
    return layer?.id ?? null;
  }

  /**
   * findLayerId for callers that name the layer something goes on: refuses a
   * name the map doesn't have. Null and undefined pass through.
   */
  async layerIdNamed(
    projectId: string,
    mapSlug: string,
    name: string | null | undefined,
  ): Promise<string | null | undefined> {
    if (name === null || name === undefined) return name;
    const layerId = await this.findLayerId(projectId, mapSlug, name);
    if (!layerId) {
      throw new BadRequestException(`This map has no layer called "${name}".`);
    }
    return layerId;
  }

  /** Runs a write to a map's contents as one update of the map. */
  private async change<T extends object>(
    projectId: string,
    mapSlug: string,
    audit: AuditContext | undefined,
    work: (tx: Tx, mapId: string) => Promise<T>,
  ): Promise<T & { historyEntryId: string | null }> {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const map = await this.maps.findBySlug(projectId, mapSlug, tx);
      // Locks the map until the transaction ends, so the checks in `work`
      // see what another write to the map has committed.
      const before = await ledger.capture(projectId, "Map", map.id, "update");
      const result = await work(tx, map.id);
      await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "Map",
        targetId: map.id,
        before,
      });
      return {
        ...result,
        historyEntryId: ledger.entryIdFor("Map", map.id) ?? null,
      };
    });
  }

  /**
   * A release older than 0.16.0 shows players what is on a secret layer, so
   * the deploy turns MAP_LAYERS_ENABLED on once the previous color has
   * drained (see docs/DEPLOYMENT.md).
   */
  private assertMaySetSecret(): void {
    if (!this.config.mapLayers.enabled) {
      throw new BadRequestException(
        "Map layers can't be made secret on this server yet.",
      );
    }
  }
}

const sameName = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

function assertNameFree(others: { name: string }[], name: string): void {
  const taken = others.find((layer) => sameName(layer.name, name));
  if (taken) {
    throw new ConflictException(
      `This map already has a layer called "${taken.name}".`,
    );
  }
}

function nameOf(what: string, name: string, maxLength: number): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > maxLength) {
    throw new BadRequestException(
      `A ${what}'s name has 1 to ${maxLength} characters.`,
    );
  }
  return trimmed;
}

/** Refuses more regions, or more corners in all, than one map can have. */
async function assertRegionLimits(tx: Tx, mapId: string): Promise<void> {
  if ((await tx.mapRegion.count({ where: { mapId } })) > MAX_MAP_REGIONS) {
    throw new BadRequestException(
      `A map has at most ${MAX_MAP_REGIONS} regions.`,
    );
  }
  const [{ corners }] = await tx.$queryRaw<[{ corners: number }]>`
    SELECT COALESCE(SUM(jsonb_array_length("points")), 0)::int AS corners
    FROM "map_region_shapes" WHERE "mapId" = ${mapId}`;
  if (corners > MAX_MAP_REGION_POINTS) {
    throw new BadRequestException(
      `The regions of a map have at most ${MAX_MAP_REGION_POINTS} corners in all their shapes together.`,
    );
  }
}

function colorOf(color: string): string {
  if (!MAP_REGION_COLORS.some((known) => known === color)) {
    throw new BadRequestException(
      `A region's color is one of: ${MAP_REGION_COLORS.join(", ")}.`,
    );
  }
  return color;
}

/** The id of a place or organization of this world, by its slug. */
async function regionOwner(
  tx: Tx,
  projectId: string,
  slug: string | null | undefined,
): Promise<string | null | undefined> {
  if (slug === null || slug === undefined) return slug;
  const entity = await tx.entity.findUnique({
    where: { projectId_slug: { projectId, slug } },
    select: { id: true, type: true },
  });
  if (!entity) {
    throw new BadRequestException(`entitySlug "${slug}" matches no entity.`);
  }
  if (entity.type !== "LOCATION" && entity.type !== "ORGANIZATION") {
    throw new BadRequestException(
      `entitySlug "${slug}" is a ${entity.type.toLowerCase()}; a region belongs to a location or an organization.`,
    );
  }
  return entity.id;
}
