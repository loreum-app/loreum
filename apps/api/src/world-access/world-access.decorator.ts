import {
  createParamDecorator,
  ExecutionContext,
  InternalServerErrorException,
  SetMetadata,
} from "@nestjs/common";
import type { WorldAccessLevel, WorldViewer } from "./world-viewer";

export const WORLD_ACCESS = "loreum:world-access";

/**
 * How a route that names a world reaches it:
 * - a WorldAccessLevel: WorldAccessGuard resolves the caller's viewer and
 *   refuses a role below the level.
 * - "public": the route serves anyone, under the public wiki's own rules.
 * - "mcp": the MCP endpoint; McpCredentials resolves the credential's user
 *   and role, and each tool resolves its viewer.
 */
export type WorldRouteAccess = WorldAccessLevel | "public" | "mcp";

/**
 * Declares how a route with a `:projectSlug` or `:slug` world parameter is
 * reached. Every such route needs one; see world-route-check.ts.
 */
export const WorldAccess = (access: WorldRouteAccess) =>
  SetMetadata(WORLD_ACCESS, access);

export const VIEWER_KEY = Symbol("worldViewer");

export type RequestWithViewer = { [VIEWER_KEY]?: WorldViewer };

/** The WorldViewer that WorldAccessGuard resolved for this request. */
export const Viewer = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): WorldViewer => {
    const viewer = ctx.switchToHttp().getRequest<RequestWithViewer>()[
      VIEWER_KEY
    ];
    if (!viewer) {
      // A route using @Viewer() without WorldAccessGuard is a programming
      // error, never a client's.
      throw new InternalServerErrorException("No world viewer for this route");
    }
    return viewer;
  },
);
