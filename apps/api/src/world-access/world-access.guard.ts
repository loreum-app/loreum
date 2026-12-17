import {
  CanActivate,
  ExecutionContext,
  Injectable,
  InternalServerErrorException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import type { AuthUser } from "../auth/types/jwt.types";
import { WorldAccessService } from "./world-access.service";
import {
  RequestWithViewer,
  VIEWER_KEY,
  WORLD_ACCESS,
  type WorldRouteAccess,
} from "./world-access.decorator";
import { isWorldAccessLevel, principalFromUser } from "./world-viewer";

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

    request[VIEWER_KEY] = await this.worldAccess.resolve(
      slug,
      principalFromUser(user),
      access,
    );
    return true;
  }
}
