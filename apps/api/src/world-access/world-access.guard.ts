import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import { VIEW_AS_AT_HEADER, VIEW_AS_HEADER } from "@loreum/types";
import type { AuthUser } from "../auth/types/jwt.types";
import { WorldAccessService } from "./world-access.service";
import { WorldVisits } from "./world-visits";
import {
  RequestWithViewer,
  VIEWER_KEY,
  WORLD_ACCESS,
  type WorldRouteAccess,
} from "./world-access.decorator";
import {
  isWorldAccessLevel,
  principalFromUser,
  VIEW_AS_WRITE_REFUSED,
} from "./world-viewer";

/**
 * Resolves the caller's WorldViewer for a workspace route and attaches it
 * for @Viewer(). Listed after the authentication guard, which sets
 * request.user; an API key acts as the user who created it.
 */
@Injectable()
export class WorldAccessGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    private worldAccess: WorldAccessService,
    private visits: WorldVisits,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const access = this.reflector.getAllAndOverride<
      WorldRouteAccess | undefined
    >(WORLD_ACCESS, [context.getHandler(), context.getClass()]);
    if (!access || !isWorldAccessLevel(access)) {
      // The startup check refuses this combination; see world-route-check.ts.
      throw new InternalServerErrorException("World route has no access level");
    }

    const request = context
      .switchToHttp()
      .getRequest<Request & RequestWithViewer>();
    const user = request.user as AuthUser | undefined;
    const params = request.params as Record<string, string | undefined>;
    const slug = params.projectSlug ?? params.slug;
    if (!user || !slug) {
      throw new InternalServerErrorException(
        "WorldAccessGuard needs an authenticated world route",
      );
    }

    // An author previewing the world as a player; WorldAccessService checks
    // that they may, and refuses every write while it is set.
    const memberId = request.header(VIEW_AS_HEADER)?.trim() || undefined;
    const atEventId = request.header(VIEW_AS_AT_HEADER)?.trim() || undefined;
    if (atEventId !== undefined && memberId === undefined) {
      throw new BadRequestException(
        `${VIEW_AS_AT_HEADER} needs ${VIEW_AS_HEADER} beside it: choose the player to view the world as.`,
      );
    }
    const viewAs = memberId === undefined ? undefined : { memberId, atEventId };
    // A preview changes nothing, whatever the route's level: notes and
    // comments are "member" routes, so the rule is the request's method.
    if (viewAs !== undefined && !["GET", "HEAD"].includes(request.method)) {
      throw new ForbiddenException(VIEW_AS_WRITE_REFUSED);
    }
    const viewer = await this.worldAccess.resolve(
      slug,
      principalFromUser(user),
      access,
      viewAs,
    );
    request[VIEWER_KEY] = viewer;
    if (!user.apiKey) this.visits.note(user.id, viewer.project.id);
    return true;
  }
}
