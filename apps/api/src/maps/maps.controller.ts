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
  MapPin,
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
import { ProjectsService } from "../projects/projects.service";
import { CreateMapDto } from "./dto/create-map.dto";
import { PlacePinDto } from "./dto/place-pin.dto";
import { CreateMapRouteDto, UpdateMapRouteDto } from "./dto/map-route.dto";
import { UpdateMapDto } from "./dto/update-map.dto";
import { RecordJourneyDto } from "./dto/record-journey.dto";
import { JourneysService } from "./journeys.service";
import { MapViewService } from "./map-view.service";
import { MapsService } from "./maps.service";

@ApiTags("Maps")
@Controller("projects/:projectSlug/maps")
@UseGuards(ApiKeyAuthGuard)
@ApiCookieAuth("auth_token")
export class MapsController {
  constructor(
    private mapsService: MapsService,
    private mapViews: MapViewService,
    private projectsService: ProjectsService,
    private journeys: JourneysService,
  ) {}

  @Get()
  @ApiOperation({ summary: "List a world's maps" })
  async list(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
  ): Promise<MapSummary[]> {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.mapsService.list(project.id);
  }

  @Post()
  @ApiOperation({ summary: "Create a map from an uploaded image" })
  async create(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Body() dto: CreateMapDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MapSummary> {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    const { map, historyEntryId } = await this.mapsService.create(
      project.id,
      dto,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return map;
  }

  @Get(":mapSlug")
  @ApiOperation({
    summary:
      "Everything a map shows: pins, events and scenes at locations, visits, and the timeline",
  })
  async view(
    @Param("projectSlug") projectSlug: string,
    @Param("mapSlug") mapSlug: string,
    @User() user: AuthUser,
  ): Promise<MapView> {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.mapViews.build(project, mapSlug, "workspace");
  }

  @Patch(":mapSlug")
  @ApiOperation({
    summary: "Rename a map, replace its image, or set the place it shows",
  })
  async update(
    @Param("projectSlug") projectSlug: string,
    @Param("mapSlug") mapSlug: string,
    @User() user: AuthUser,
    @Body() dto: UpdateMapDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MapSummary> {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    const { map, historyEntryId } = await this.mapsService.update(
      project.id,
      mapSlug,
      dto,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return map;
  }

  @Delete(":mapSlug")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete a map and its pins; locations stay" })
  async remove(
    @Param("projectSlug") projectSlug: string,
    @Param("mapSlug") mapSlug: string,
    @User() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    const { historyEntryId } = await this.mapsService.delete(
      project.id,
      mapSlug,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
  }

  @Put(":mapSlug/pins/:locationSlug")
  @ApiOperation({ summary: "Pin a location on a map, or move its pin" })
  async placePin(
    @Param("projectSlug") projectSlug: string,
    @Param("mapSlug") mapSlug: string,
    @Param("locationSlug") locationSlug: string,
    @User() user: AuthUser,
    @Body() dto: PlacePinDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MapPin[]> {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    const { pins, historyEntryId } = await this.mapsService.placePins(
      project.id,
      mapSlug,
      [{ locationSlug, x: dto.x, y: dto.y }],
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return pins;
  }

  @Delete(":mapSlug/pins/:locationSlug")
  @ApiOperation({ summary: "Remove a location's pin from a map" })
  async removePin(
    @Param("projectSlug") projectSlug: string,
    @Param("mapSlug") mapSlug: string,
    @Param("locationSlug") locationSlug: string,
    @User() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MapPin[]> {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    const { pins, historyEntryId } = await this.mapsService.removePins(
      project.id,
      mapSlug,
      [locationSlug],
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return pins;
  }

  @Post(":mapSlug/routes")
  @ApiOperation({
    summary:
      "Draw a route between two pinned locations; travel paths between them follow it",
  })
  async createRoute(
    @Param("projectSlug") projectSlug: string,
    @Param("mapSlug") mapSlug: string,
    @User() user: AuthUser,
    @Body() dto: CreateMapRouteDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MapRoute[]> {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    const { routes, historyEntryId } = await this.mapsService.createRoute(
      project.id,
      mapSlug,
      dto,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return routes;
  }

  @Post(":mapSlug/journeys")
  @ApiOperation({
    summary:
      "Record a journey: its travelers, way, destination, and dates, as one history entry",
  })
  async recordJourney(
    @Param("projectSlug") projectSlug: string,
    @Param("mapSlug") mapSlug: string,
    @User() user: AuthUser,
    @Body() dto: RecordJourneyDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<RecordJourneyResponse> {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    const { historyEntryId, ...journey } = await this.journeys.record(
      project.id,
      mapSlug,
      dto,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return journey;
  }

  @Patch(":mapSlug/routes/:routeId")
  @ApiOperation({ summary: "Reshape or rename a route" })
  async updateRoute(
    @Param("projectSlug") projectSlug: string,
    @Param("mapSlug") mapSlug: string,
    @Param("routeId") routeId: string,
    @User() user: AuthUser,
    @Body() dto: UpdateMapRouteDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MapRoute[]> {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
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

  @Delete(":mapSlug/routes/:routeId")
  @ApiOperation({ summary: "Remove a route from a map; its pins stay" })
  async removeRoute(
    @Param("projectSlug") projectSlug: string,
    @Param("mapSlug") mapSlug: string,
    @Param("routeId") routeId: string,
    @User() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MapRoute[]> {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    const { routes, historyEntryId } = await this.mapsService.deleteRoutes(
      project.id,
      mapSlug,
      [routeId],
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return routes;
  }
}
