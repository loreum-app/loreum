import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Res,
  UseGuards,
} from "@nestjs/common";
import { ApiCookieAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import type {
  MapContents,
  MapLayer,
  MapPin,
  MapRegion,
  MapRoute,
  MapSummary,
  MapView,
  RecordJourneyResponse,
} from "@loreum/types";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { User } from "../auth/decorators/user.decorator";
import { AuthUser } from "../auth/types/jwt.types";
import { auditContextFromUser } from "../audit/audit.types";
import { setHistoryEntryHeader } from "../audit/history-entry-header";
import { CreateMapDto } from "./dto/create-map.dto";
import { PlacePinDto } from "./dto/place-pin.dto";
import { CreateMapRouteDto, UpdateMapRouteDto } from "./dto/map-route.dto";
import {
  CreateMapLayerDto,
  ReorderMapLayersDto,
  UpdateMapLayerDto,
} from "./dto/map-layer.dto";
import { SaveMapRegionsDto } from "./dto/map-region.dto";
import { UpdateMapDto } from "./dto/update-map.dto";
import { RecordJourneyDto } from "./dto/record-journey.dto";
import { JourneysService } from "./journeys.service";
import { MapLayersService } from "./map-layers.service";
import { MapViewService } from "./map-view.service";
import { MapsService } from "./maps.service";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";

@ApiTags("Maps")
@Controller("projects/:projectSlug/maps")
@UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class MapsController {
  constructor(
    private mapsService: MapsService,
    private mapViews: MapViewService,
    private journeys: JourneysService,
    private mapLayers: MapLayersService,
  ) {}

  @WorldAccess("read")
  @Get()
  @ApiOperation({ summary: "List a world's maps" })
  async list(@Viewer() viewer: WorldViewer): Promise<MapSummary[]> {
    const { project } = viewer;
    return this.mapsService.list(project.id, await viewer.visibility());
  }

  @WorldAccess("author")
  @Post()
  @ApiOperation({ summary: "Create a map from an uploaded image" })
  async create(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: CreateMapDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MapSummary> {
    const { project } = viewer;
    const { map, historyEntryId } = await this.mapsService.create(
      project.id,
      dto,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return map;
  }

  @WorldAccess("read")
  @Get(":mapSlug")
  @ApiOperation({
    summary:
      "Everything a map shows: pins, events and scenes at locations, visits, and the timeline",
  })
  async view(
    @Param("mapSlug") mapSlug: string,
    @Viewer() viewer: WorldViewer,
  ): Promise<MapView> {
    const { project } = viewer;
    return this.mapViews.build(project, mapSlug, await viewer.visibility());
  }

  @WorldAccess("author")
  @Patch(":mapSlug")
  @ApiOperation({
    summary: "Rename a map, replace its image, or set the place it shows",
  })
  async update(
    @Param("mapSlug") mapSlug: string,
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: UpdateMapDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MapSummary> {
    const { project } = viewer;
    const { map, historyEntryId } = await this.mapsService.update(
      project.id,
      mapSlug,
      dto,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return map;
  }

  @WorldAccess("author")
  @Delete(":mapSlug")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete a map and its pins; locations stay" })
  async remove(
    @Param("mapSlug") mapSlug: string,
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const { project } = viewer;
    const { historyEntryId } = await this.mapsService.delete(
      project.id,
      mapSlug,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
  }

  @WorldAccess("author")
  @Put(":mapSlug/pins/:locationSlug")
  @ApiOperation({ summary: "Pin a location on a map, or move its pin" })
  async placePin(
    @Param("mapSlug") mapSlug: string,
    @Param("locationSlug") locationSlug: string,
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: PlacePinDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MapPin[]> {
    const { project } = viewer;
    const { pins, historyEntryId } = await this.mapsService.placePins(
      project.id,
      mapSlug,
      [{ locationSlug, x: dto.x, y: dto.y, layerId: dto.layerId }],
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return pins;
  }

  @WorldAccess("author")
  @Delete(":mapSlug/pins/:locationSlug")
  @ApiOperation({ summary: "Remove a location's pin from a map" })
  async removePin(
    @Param("mapSlug") mapSlug: string,
    @Param("locationSlug") locationSlug: string,
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MapPin[]> {
    const { project } = viewer;
    const { pins, historyEntryId } = await this.mapsService.removePins(
      project.id,
      mapSlug,
      [locationSlug],
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return pins;
  }

  @WorldAccess("author")
  @Post(":mapSlug/routes")
  @ApiOperation({
    summary:
      "Draw a route between two pinned locations; travel paths between them follow it",
  })
  async createRoute(
    @Param("mapSlug") mapSlug: string,
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: CreateMapRouteDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MapRoute[]> {
    const { project } = viewer;
    const { routes, historyEntryId } = await this.mapsService.createRoute(
      project.id,
      mapSlug,
      dto,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return routes;
  }

  @WorldAccess("author")
  @Post(":mapSlug/journeys")
  @ApiOperation({
    summary:
      "Record a journey: its travelers, way, destination, and dates, as one history entry",
  })
  async recordJourney(
    @Param("mapSlug") mapSlug: string,
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: RecordJourneyDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<RecordJourneyResponse> {
    const { project } = viewer;
    const { historyEntryId, ...journey } = await this.journeys.record(
      project.id,
      mapSlug,
      dto,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return journey;
  }

  @WorldAccess("author")
  @Patch(":mapSlug/routes/:routeId")
  @ApiOperation({ summary: "Reshape or rename a route, or move it to a layer" })
  async updateRoute(
    @Param("mapSlug") mapSlug: string,
    @Param("routeId") routeId: string,
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: UpdateMapRouteDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MapRoute[]> {
    const { project } = viewer;
    const { routes, historyEntryId } = await this.mapsService.updateRoute(
      project.id,
      mapSlug,
      routeId,
      dto,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return routes;
  }

  @WorldAccess("author")
  @Delete(":mapSlug/routes/:routeId")
  @ApiOperation({ summary: "Remove a route from a map; its pins stay" })
  async removeRoute(
    @Param("mapSlug") mapSlug: string,
    @Param("routeId") routeId: string,
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MapRoute[]> {
    const { project } = viewer;
    const { routes, historyEntryId } = await this.mapsService.deleteRoutes(
      project.id,
      mapSlug,
      [routeId],
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return routes;
  }

  @WorldAccess("author")
  @Post(":mapSlug/layers")
  @ApiOperation({ summary: "Add a layer to a map" })
  async createLayer(
    @Param("mapSlug") mapSlug: string,
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: CreateMapLayerDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MapLayer[]> {
    const { project } = viewer;
    const { layers, historyEntryId } = await this.mapLayers.createLayer(
      project.id,
      mapSlug,
      dto,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return layers;
  }

  @WorldAccess("author")
  @Put(":mapSlug/layers/order")
  @ApiOperation({ summary: "Order a map's layers" })
  async reorderLayers(
    @Param("mapSlug") mapSlug: string,
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: ReorderMapLayersDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MapLayer[]> {
    const { project } = viewer;
    const { layers, historyEntryId } = await this.mapLayers.reorderLayers(
      project.id,
      mapSlug,
      dto.layerIds,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return layers;
  }

  @WorldAccess("author")
  @Patch(":mapSlug/layers/:layerId")
  @ApiOperation({ summary: "Rename a layer, or change who sees it and when" })
  async updateLayer(
    @Param("mapSlug") mapSlug: string,
    @Param("layerId") layerId: string,
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: UpdateMapLayerDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MapLayer[]> {
    const { project } = viewer;
    const { layers, historyEntryId } = await this.mapLayers.updateLayer(
      project.id,
      mapSlug,
      layerId,
      dto,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return layers;
  }

  @WorldAccess("author")
  @Delete(":mapSlug/layers/:layerId")
  @ApiOperation({
    summary: "Delete a layer; what is on it moves to the base layer",
  })
  async removeLayer(
    @Param("mapSlug") mapSlug: string,
    @Param("layerId") layerId: string,
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MapContents> {
    const { project } = viewer;
    const { contents, historyEntryId } = await this.mapLayers.deleteLayer(
      project.id,
      mapSlug,
      layerId,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return contents;
  }

  @WorldAccess("author")
  @Patch(":mapSlug/regions")
  @ApiOperation({
    summary: "Draw and change regions of a map, all or nothing",
  })
  async saveRegions(
    @Param("mapSlug") mapSlug: string,
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: SaveMapRegionsDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MapRegion[]> {
    const { project } = viewer;
    const { regions, historyEntryId } = await this.mapLayers.saveRegions(
      project.id,
      mapSlug,
      dto.regions,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return regions;
  }

  @WorldAccess("author")
  @Delete(":mapSlug/regions/:regionId")
  @ApiOperation({ summary: "Remove a region from a map" })
  async removeRegion(
    @Param("mapSlug") mapSlug: string,
    @Param("regionId") regionId: string,
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MapRegion[]> {
    const { project } = viewer;
    const { regions, historyEntryId } = await this.mapLayers.deleteRegion(
      project.id,
      mapSlug,
      regionId,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return regions;
  }
}
