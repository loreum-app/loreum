import {
  ForbiddenException,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import type { Request } from "express";

/**
 * Refuses a download that another site's page or link starts with the reader's
 * cookie, because each full export counts towards the world's daily limit.
 * Requests of scripts and apps don't send Sec-Fetch-Site.
 */
@Injectable()
export class OwnSiteGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const { headers } = context.switchToHttp().getRequest<Request>();
    if (headers["sec-fetch-site"] === "cross-site" && !headers.authorization) {
      throw new ForbiddenException("Start this download from Loreum.");
    }
    return true;
  }
}
