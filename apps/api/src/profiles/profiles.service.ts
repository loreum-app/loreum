import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { MyProfile, PublicProfile } from "@loreum/types";
import { Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { UpdateProfileDto } from "./dto/update-profile.dto";
import { normalizeHandle, publicAvatar, storedLinks } from "./profile-rules";

const myProfileSelect = {
  handle: true,
  displayName: true,
  bio: true,
  links: true,
  avatarStyle: true,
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
  published: false,
};

function toMyProfile(profile: StoredProfile | null): MyProfile {
  if (!profile) return EMPTY_PROFILE;
  return { ...profile, links: storedLinks(profile.links) };
}

/*
 * The public profile is the only identity public endpoints serve for a user.
 * Reads for the public select from user_profiles only; the Google-sourced
 * name, email, and picture on users are never part of a public response.
 */
@Injectable()
export class ProfilesService {
  constructor(private prisma: PrismaService) {}

  async getMine(userId: string): Promise<MyProfile> {
    const profile = await this.prisma.userProfile.findUnique({
      where: { userId },
      select: myProfileSelect,
    });
    return toMyProfile(profile);
  }

  /** Replaces the user's profile. Publishing needs a handle and a display name. */
  async updateMine(userId: string, dto: UpdateProfileDto): Promise<MyProfile> {
    if (dto.published && (!dto.handle || !dto.displayName)) {
      throw new BadRequestException(
        "Choose a handle and a display name before publishing your profile",
      );
    }

    const data = {
      handle: dto.handle,
      displayName: dto.displayName,
      bio: dto.bio,
      links: dto.links.map(({ label, url }) => ({ label, url })),
      avatarStyle: dto.avatarStyle,
      published: dto.published,
    };

    try {
      const profile = await this.prisma.userProfile.upsert({
        where: { userId },
        create: { userId, ...data },
        update: data,
        select: myProfileSelect,
      });
      return toMyProfile(profile);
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
      avatar: publicAvatar(profile.avatarStyle, profile.displayName),
      worlds,
    };
  }
}
