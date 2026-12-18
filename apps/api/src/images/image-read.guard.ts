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
import { WorldAccessService } from "../world-access/world-access.service";
import { grantAllows } from "../world-access/world-viewer";
import {
  imageOwnerUserId,
  ImagesService,
  isPubliclyReadable,
  ServableImage,
} from "./images.service";

export type ImageRequest = Request & {
  image?: ServableImage;
  /** Whether the image was readable without signing in. */
  imageIsPublic?: boolean;
};

/**
 * Decides who may read an image. Images of public and unlisted projects, and
 * the avatar of a published profile, are readable by anyone, like the rest of
 * the public site, and no session is looked at, so those responses never
 * carry a refreshed cookie and stay safe to cache publicly. Any other image
 * needs its owner's session, or for a project's image the session of
 * someone who may read the project; an image of a private project may also
 * be read with an API key of that project whose creator still may. Account images are never readable with an
 * API key. Every refusal is a 404, so the response does not reveal whether a
 * private image exists.
 *
 * The image found is attached to the request for the handler.
 */
@Injectable()
export class ImageReadGuard extends AuthGuard("jwt") implements CanActivate {
  constructor(
    private images: ImagesService,
    private apiKeys: ApiKeysService,
    private worldAccess: WorldAccessService,
  ) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ImageRequest>();
    const imageId = (request.params as Record<string, string>).imageId ?? "";
    const image = await this.images.findServable(imageId);
    if (!image) throw new NotFoundException("Image not found");
    request.image = image;
    request.imageIsPublic = isPubliclyReadable(image);
    if (request.imageIsPublic) return true;

    const token = extractBearerToken(request.headers.authorization);
    if (token) {
      const key = await this.apiKeys.validate(token).catch(() => null);
      if (
        image.projectId &&
        key?.project.id === image.projectId &&
        key.project.owner.emailVerified &&
        (await this.mayRead(image.projectId, key.project.ownerId, key.userId))
      ) {
        return true;
      }
      throw new NotFoundException("Image not found");
    }

    if (request.cookies?.["auth_token"]) {
      // Runs the JWT strategy, which also rotates the session cookie when due.
      await super.canActivate(context);
      const user = request.user as AuthUser | null | undefined;
      if (user?.emailVerified && user.id === imageOwnerUserId(image)) {
        return true;
      }
      if (
        user?.emailVerified &&
        image.projectId &&
        image.project &&
        (await this.mayRead(image.projectId, image.project.ownerId, user.id))
      ) {
        return true;
      }
    }
    throw new NotFoundException("Image not found");
  }

  private async mayRead(
    projectId: string,
    ownerId: string,
    userId: string,
  ): Promise<boolean> {
    const grant = await this.worldAccess.accessOf(
      { id: projectId, ownerId },
      userId,
    );
    return grant !== null && grantAllows(grant, "read");
  }

  // An invalid or expired session reads as signed out, not as an error.
  handleRequest<TUser>(_err: unknown, user: TUser): TUser {
    return (user || null) as TUser;
  }
}
