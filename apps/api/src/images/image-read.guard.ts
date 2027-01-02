import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import { Request } from "express";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { AuthUser } from "../auth/types/jwt.types";
import { extractBearerToken } from "../common/utils/bearer";
import { isApiKey } from "../oauth/tokens";
import { WorldAccessService } from "../world-access/world-access.service";
import {
  principalFromUser,
  type ViewAs,
  type WorldPrincipal,
} from "../world-access/world-viewer";
import { PUBLIC_READER, Visibility } from "../world-access/visibility";
import { PrismaService } from "../prisma/prisma.service";
import { imageVisibleTo } from "./image-visibility";
import {
  VIEW_AS_COOKIE,
  viewAsFromCookie,
} from "../world-access/view-as-cookie";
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
 * Decides who may read an image. Images of public and unlisted projects that
 * a record the public may see uses (see imageVisibleTo), and the avatar of
 * a published profile, are readable by anyone, like the rest of
 * the public site, and no session is looked at, so those responses never
 * carry a refreshed cookie and stay safe to cache publicly. Any other image
 * needs its owner's session, or for a project's image the session of
 * someone who may read the project; an image of a private project may also
 * be read with an API key of that project, by the same rule as every other
 * request made with the key (see WorldAccessService), so a key that may no
 * longer reach the world, such as a player's after their AI apps switch is
 * turned off, opens none of its images either. Account images are never
 * readable with an API key. Every refusal is a 404, so the response does not reveal whether a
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
    private prisma: PrismaService,
  ) {
    super();
  }

  /** The API key that signs a request in; see CredentialGuard. */
  static credentialOf(this: void, req: Request): string | null {
    const token = extractBearerToken(req.headers.authorization);
    return token && isApiKey(token) ? token : null;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ImageRequest>();
    const imageId = (request.params as Record<string, string>).imageId ?? "";
    const image = await this.images.findServable(imageId);
    if (!image) throw new NotFoundException("Image not found");
    request.image = image;
    // A world image is public when the world is published and a record the
    // public may see uses it; an image only secret records use is not.
    request.imageIsPublic =
      isPubliclyReadable(image) &&
      (!image.projectId ||
        (await imageVisibleTo(
          this.prisma,
          image.projectId,
          image.id,
          await Visibility.load(this.prisma, image.projectId, PUBLIC_READER),
        )));
    if (request.imageIsPublic) return true;

    const token = extractBearerToken(request.headers.authorization);
    if (token) {
      const key = await this.apiKeys.validate(token).catch(() => null);
      if (
        image.projectId &&
        key?.project.id === image.projectId &&
        key.project.owner.emailVerified &&
        (await this.mayRead(image.projectId, image.id, {
          userId: key.userId,
          credential: {
            kind: "api_key",
            id: key.id,
            permissions: key.permissions,
          },
        }))
      ) {
        return true;
      }
      throw new NotFoundException("Image not found");
    }

    if (request.cookies?.["auth_token"]) {
      // Runs the JWT strategy, which also rotates the session cookie when due.
      await super.canActivate(context);
      const user = request.user as AuthUser | null | undefined;
      // While the owner previews the world as a player, they see what the
      // player would; see view-as-cookie.ts.
      const viewAs =
        image.projectId &&
        viewAsFromCookie(request.cookies?.[VIEW_AS_COOKIE], image.projectId);
      if (
        !viewAs &&
        user?.emailVerified &&
        user.id === imageOwnerUserId(image)
      ) {
        return true;
      }
      if (
        user?.emailVerified &&
        image.projectId &&
        (await this.mayRead(
          image.projectId,
          image.id,
          principalFromUser(user),
          viewAs || undefined,
        ))
      ) {
        return true;
      }
    }
    throw new NotFoundException("Image not found");
  }

  /**
   * Whether someone with a role in the world may open the image: authors
   * any of them, a player only one a record they may see uses. The world
   * access rules decide who may read the world, a key's included.
   */
  private async mayRead(
    projectId: string,
    imageId: string,
    principal: WorldPrincipal,
    /** Whom an author previews the world as (see view-as-cookie.ts). */
    viewAs?: ViewAs,
  ): Promise<boolean> {
    const viewer = await this.worldAccess
      .resolveById(projectId, principal, "read", viewAs)
      .catch((error: unknown) => {
        // A refusal, whatever its reason, reads as "not found".
        if (
          error instanceof NotFoundException ||
          error instanceof ForbiddenException
        ) {
          return null;
        }
        throw error;
      });
    return (
      viewer !== null &&
      imageVisibleTo(this.prisma, projectId, imageId, await viewer.visibility())
    );
  }

  // An invalid or expired session reads as signed out, not as an error.
  handleRequest<TUser>(_err: unknown, user: TUser): TUser {
    return (user || null) as TUser;
  }
}
