import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  UseGuards,
} from "@nestjs/common";
import { ApiCookieAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { ConnectionsService } from "./connections.service";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import {
  ownCredentialsOnly,
  type WorldViewer,
} from "../world-access/world-viewer";

/** "Connected apps": OAuth grants a user has made for a project. */
@ApiTags("MCP Connections")
@Controller("projects/:projectSlug/connections")
@UseGuards(JwtAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class ConnectionsController {
  constructor(private connections: ConnectionsService) {}

  @WorldAccess("author")
  @Get()
  @ApiOperation({ summary: "List active MCP OAuth connections for a project" })
  async list(@Viewer() viewer: WorldViewer) {
    return this.connections.listByProject(
      viewer.project.id,
      ownCredentialsOnly(viewer),
    );
  }

  @WorldAccess("author")
  @Delete(":connectionId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Revoke an MCP OAuth connection (all its tokens stop working)",
  })
  async revoke(
    @Param("connectionId") connectionId: string,
    @Viewer() viewer: WorldViewer,
  ) {
    await this.connections.revokeForProject(
      connectionId,
      viewer.project.id,
      ownCredentialsOnly(viewer),
    );
  }
}
