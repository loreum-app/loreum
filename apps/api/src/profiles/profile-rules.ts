import type { IsUrl } from "class-validator";
import type { ProfileLink, PublicAvatar, WorldCredit } from "@loreum/types";
import type {
  ProfileAvatarStyle,
  WorldCreditKind,
} from "../../generated/prisma/client";

export const HANDLE_MIN = 3;
export const HANDLE_MAX = 30;
export const DISPLAY_NAME_MAX = 60;
export const BIO_MAX = 500;
export const LINKS_MAX = 5;
export const LINK_LABEL_MAX = 40;
export const URL_MAX = 300;
export const CREDIT_NAME_MAX = 80;

/**
 * Lowercase letters, digits, hyphens, and underscores, starting and ending
 * with a letter or digit. Handles are stored lowercase, which is what makes
 * the unique index case-insensitive.
 */
export const HANDLE_PATTERN = /^[a-z0-9][a-z0-9_-]*[a-z0-9]$/;

/**
 * Handles that would read as the site speaking, or collide with a route if
 * profiles ever move to a shorter URL.
 */
export const RESERVED_HANDLES: readonly string[] = [
  "about",
  "account",
  "admin",
  "administrator",
  "api",
  "app",
  "auth",
  "authorize",
  "billing",
  "blog",
  "compare",
  "creators",
  "docs",
  "features",
  "help",
  "loreum",
  "me",
  "mcp",
  "migrate",
  "moderator",
  "new",
  "null",
  "official",
  "pricing",
  "privacy",
  "profile",
  "projects",
  "roadmap",
  "root",
  "settings",
  "signin",
  "signup",
  "staff",
  "support",
  "system",
  "templates",
  "terms",
  "undefined",
  "whats-new",
  "worlds",
];

/** Trims a string; an empty result becomes null. Non-strings pass through to validation. */
export const trimToNull = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.trim() || null : value;

/** URL validator options: links must never be javascript: or data: URLs. */
export const HTTP_URL: Parameters<typeof IsUrl>[0] = {
  protocols: ["http", "https"],
  require_protocol: true,
};

/** The stored form of a handle as typed: trimmed, no leading @, lowercase. */
export function normalizeHandle(value: string): string {
  return value.trim().replace(/^@/, "").toLowerCase();
}

/** Up to two initials from a display name, e.g. "Ada Lovelace" -> "AL". */
export function initialsFor(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => Array.from(word)[0]?.toUpperCase() ?? "")
    .join("");
}

/** Builds the URL an uploaded image is served at, from current configuration. */
export type ImageUrlFor = (imageId: string) => string;

export function publicAvatar(
  profile: {
    avatarStyle: ProfileAvatarStyle;
    avatarImageId: string | null;
    displayName: string;
  },
  imageUrl: ImageUrlFor,
): PublicAvatar {
  switch (profile.avatarStyle) {
    case "INITIALS":
      return { kind: "initials", initials: initialsFor(profile.displayName) };
    case "IMAGE":
      // Writes keep the id set for IMAGE; a row without one shows no avatar.
      return profile.avatarImageId
        ? { kind: "image", url: imageUrl(profile.avatarImageId) }
        : { kind: "none" };
    case "NONE":
      return { kind: "none" };
  }
}

/**
 * Links are validated on write, but the column is untyped JSON, so anything
 * that is not a well-formed link is dropped on read rather than served.
 */
export function storedLinks(value: unknown): ProfileLink[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown) => {
    if (entry === null || typeof entry !== "object") return [];
    const { label, url } = entry as Record<string, unknown>;
    if (typeof label !== "string" || typeof url !== "string") return [];
    if (!/^https?:\/\//i.test(url)) return [];
    return [{ label, url }];
  });
}

/**
 * The profile fields a public world needs to resolve its credit. Selected
 * through the owner relation, so callers never load the owner's account row.
 */
export const creditProfileSelect = {
  handle: true,
  displayName: true,
  avatarStyle: true,
  avatarImageId: true,
  published: true,
} as const;

/** Project columns plus owner profile needed by `worldCredit`. */
export const worldCreditSelect = {
  creditKind: true,
  creditName: true,
  creditUrl: true,
  owner: { select: { profile: { select: creditProfileSelect } } },
} as const;

export interface WorldCreditSource {
  creditKind: WorldCreditKind;
  creditName: string | null;
  creditUrl: string | null;
  owner: {
    profile: {
      handle: string | null;
      displayName: string | null;
      avatarStyle: ProfileAvatarStyle;
      avatarImageId: string | null;
      published: boolean;
    } | null;
  };
}

/**
 * The credit a public world shows. A profile credit resolves only while the
 * owner's profile is published and complete; otherwise the world shows none,
 * so unpublishing a profile removes it from every world at once.
 */
export function worldCredit(
  source: WorldCreditSource,
  imageUrl: ImageUrlFor,
): WorldCredit {
  switch (source.creditKind) {
    case "NONE":
      return null;
    case "CUSTOM":
      return source.creditName
        ? { kind: "custom", name: source.creditName, url: source.creditUrl }
        : null;
    case "PROFILE": {
      const profile = source.owner.profile;
      if (!profile?.published || !profile.handle || !profile.displayName) {
        return null;
      }
      return {
        kind: "profile",
        handle: profile.handle,
        name: profile.displayName,
        avatar: publicAvatar(
          { ...profile, displayName: profile.displayName },
          imageUrl,
        ),
      };
    }
  }
}
