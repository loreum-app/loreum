import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { WikiRevalidationService } from "../wiki-revalidation/wiki-revalidation.service";
import type { MyProfile, PublicProfile } from "@loreum/types";
import { Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { EntityImageUrls } from "../images/entity-image-urls";
import { UpdateProfileDto } from "./dto/update-profile.dto";
import { normalizeHandle, publicAvatar, storedLinks } from "./profile-rules";
import { EventEmitter2 } from "@nestjs/event-emitter";
import {
  PURGE_IMAGE_CACHE_EVENT,
  PurgeImageCache,
} from "../images/edge-cache-purger";

const myProfileSelect = {
  handle: true,
  displayName: true,
  bio: true,
  links: true,
  avatarStyle: true,
  avatarImageId: true,
  published: true,
} as const;

type StoredProfile = Prisma.UserProfileGetPayload<{
  select: typeof myProfileSelect;
}>;

const EMPTY_PROFILE: MyProfile = {
  handle: null,
  displayName: null,
  bio: null,
  links: [],
  avatarStyle: "NONE",
  avatarImageId: null,
  avatarImageUrl: null,
  published: false,
};

/*
 * The public profile is the only identity public endpoints serve for a user.
 * Reads for the public select from user_profiles only; the Google-sourced
 * name, email, and picture on users are never part of a public response.
 */
@Injectable()
export class ProfilesService {
  constructor(
    private prisma: PrismaService,
    private imageUrls: EntityImageUrls,
    private wikiRevalidation: WikiRevalidationService,
    private events: EventEmitter2,
  ) {}

  private toMyProfile(profile: StoredProfile | null): MyProfile {
    if (!profile) return EMPTY_PROFILE;
    return {
      ...profile,
      links: storedLinks(profile.links),
      avatarImageUrl: profile.avatarImageId
        ? this.imageUrls.urlFor(profile.avatarImageId)
        : null,
    };
  }

  async getMine(userId: string): Promise<MyProfile> {
    const profile = await this.prisma.userProfile.findUnique({
      where: { userId },
      select: myProfileSelect,
    });
    return this.toMyProfile(profile);
  }

  /**
   * Replaces the user's profile. Publishing needs a handle and a display
   * name. An IMAGE avatar needs one of the user's account images; any other
   * style clears the avatar image, which leaves it to the image sweep.
   */
  async updateMine(userId: string, dto: UpdateProfileDto): Promise<MyProfile> {
    if (dto.published && (!dto.handle || !dto.displayName)) {
      throw new BadRequestException(
        "Choose a handle and a display name before publishing your profile",
      );
    }

    const avatarImageId =
      dto.avatarStyle === "IMAGE" ? dto.avatarImageId : null;
    if (avatarImageId) {
      // The composite foreign key refuses another user's or a project's
      // image too; this check turns that into a clear message.
      const owned = await this.prisma.image.count({
        where: { id: avatarImageId, accountOwnerId: userId },
      });
      if (!owned) {
        throw new BadRequestException(
          "Upload an image to use it as your avatar",
        );
      }
    }

    const data = {
      handle: dto.handle,
      displayName: dto.displayName,
      bio: dto.bio,
      links: dto.links.map(({ label, url }) => ({ label, url })),
      avatarStyle: dto.avatarStyle,
      avatarImageId,
      published: dto.published,
    };

    const before = await this.prisma.userProfile.findUnique({
      where: { userId },
      select: { avatarImageId: true, published: true },
    });
    try {
      const profile = await this.prisma.userProfile.upsert({
        where: { userId },
        create: { userId, ...data },
        update: data,
        select: myProfileSelect,
      });
      await this.refreshCreditedWorlds(userId);
      // A published avatar may be cached at the edge as public. Once the
      // profile is unpublished or the avatar replaced, that copy must go.
      const shownBefore = before?.published ? before.avatarImageId : null;
      const shownNow = profile.published ? profile.avatarImageId : null;
      if (shownBefore && shownBefore !== shownNow) {
        this.events.emit(PURGE_IMAGE_CACHE_EVENT, {
          imageIds: [shownBefore],
        } satisfies PurgeImageCache);
      }
      return this.toMyProfile(profile);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ConflictException("That handle is already taken");
      }
      throw error;
    }
  }

  /**
   * Asks the wiki to refresh the owner's public and unlisted worlds that
   * credit their profile, whose pages show the profile's name and avatar.
   */
  private async refreshCreditedWorlds(userId: string) {
    const worlds = await this.prisma.project.findMany({
      where: {
        ownerId: userId,
        creditKind: "PROFILE",
        visibility: { not: "PRIVATE" },
      },
      select: { slug: true },
    });
    for (const world of worlds) {
      void this.wikiRevalidation.worldChanged(world.slug);
    }
  }

  /**
   * A published profile and the public worlds that credit it. Unlisted and
   * private worlds are never listed, whatever their credit setting.
   */
  async getPublic(handle: string): Promise<PublicProfile> {
    const profile = await this.prisma.userProfile.findUnique({
      where: { handle: normalizeHandle(handle) },
      select: {
        userId: true,
        handle: true,
        displayName: true,
        bio: true,
        links: true,
        avatarStyle: true,
        avatarImageId: true,
        published: true,
      },
    });
    if (!profile?.published || !profile.handle || !profile.displayName) {
      throw new NotFoundException("Profile not found");
    }

    const worlds = await this.prisma.project.findMany({
      where: {
        ownerId: profile.userId,
        visibility: "PUBLIC",
        creditKind: "PROFILE",
      },
      orderBy: { updatedAt: "desc" },
      select: { name: true, slug: true, description: true },
    });

    return {
      handle: profile.handle,
      displayName: profile.displayName,
      bio: profile.bio,
      links: storedLinks(profile.links),
      avatar: publicAvatar(
        { ...profile, displayName: profile.displayName },
        (id) => this.imageUrls.urlFor(id),
      ),
      worlds,
    };
  }
}
