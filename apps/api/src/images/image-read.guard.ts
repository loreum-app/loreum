import {
  CanActivate,
  ExecutionContext,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import { Request } from "express";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { AuthUser } from "../auth/types/jwt.types";
import { extractBearerToken } from "../common/utils/bearer";
import { ImagesService, ServableImage } from "./images.service";

export type ImageRequest = Request & { image?: ServableImage };

/**
 * Decides who may read an image. Images of public and unlisted projects are
 * readable by anyone, like the rest of the public wiki, and no session is
 * looked at, so those responses never carry a refreshed cookie and stay safe
 * to cache publicly. Images of a private project need the owner's session or
 * an API key of that project. Every refusal is a 404, so the response does
 * not reveal whether a private image exists.
 *
 * The image found is attached to the request for the handler.
 */
@Injectable()
export class ImageReadGuard extends AuthGuard("jwt") implements CanActivate {
  constructor(
    private images: ImagesService,
    private apiKeys: ApiKeysService,
  ) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ImageRequest>();
    const imageId = (request.params as Record<string, string>).imageId ?? "";
    const image = await this.images.findServable(imageId);
    if (!image) throw new NotFoundException("Image not found");
    request.image = image;

    if (image.project.visibility !== "PRIVATE") return true;

    const token = extractBearerToken(request.headers.authorization);
    if (token) {
      const key = await this.apiKeys.validate(token).catch(() => null);
      if (key?.project.id === image.projectId) return true;
      throw new NotFoundException("Image not found");
    }

    if (request.cookies?.["auth_token"]) {
      // Runs the JWT strategy, which also rotates the session cookie when due.
      await super.canActivate(context);
      const user = request.user as AuthUser | null | undefined;
      if (user && user.id === image.project.ownerId) return true;
    }
    throw new NotFoundException("Image not found");
  }

  // An invalid or expired session reads as signed out, not as an error.
  handleRequest<TUser>(_err: unknown, user: TUser): TUser {
    return (user || null) as TUser;
  }
}
