import type { ApiKeyPermission, Project } from "../../generated/prisma/client";
import type { AuthUser } from "../auth/types/jwt.types";

/**
 * A person's role in a world. The owner (Project.ownerId) is the world's
 * admin. Members arrive later as AUTHOR (an Author/GM, with or without admin
 * rights) and PLAYER; see
 * docs/superpowers/specs/2026-12-15-collaboration-and-knowledge.md.
 */
export type WorldRole = "OWNER";

/**
 * What a world route lets its caller do, from least to most:
 * - read: read the world as the viewer may see it.
 * - write: actions a player may take, such as editing an assigned character,
 *   uploading its pictures, or undoing their own history entries.
 * - author: create and edit the world's records, calendar, and story cutoff.
 * - admin: the owner and Authors/GMs with admin rights: world settings such as
 *   visibility and address, full export, and managing players.
 * - owner: the owner alone: billing, seats, and deleting the world.
 */
const WORLD_ACCESS_LEVELS = [
  "read",
  "write",
  "author",
  "admin",
  "owner",
] as const;
export type WorldAccessLevel = (typeof WORLD_ACCESS_LEVELS)[number];

const LEVELS_BY_ROLE: Record<WorldRole, ReadonlySet<WorldAccessLevel>> = {
  OWNER: new Set(WORLD_ACCESS_LEVELS),
};

export function isWorldAccessLevel(value: string): value is WorldAccessLevel {
  return (WORLD_ACCESS_LEVELS as readonly string[]).includes(value);
}

export function roleAllows(role: WorldRole, level: WorldAccessLevel): boolean {
  return LEVELS_BY_ROLE[role].has(level);
}

/**
 * The person making a request, and the credential they used when it is not
 * a signed-in session. Credentials act as the user who created them.
 */
export interface WorldPrincipal {
  userId: string;
  credential?: {
    kind: "api_key" | "oauth";
    id: string;
    permissions: ApiKeyPermission;
  };
}

declare const constructedByWorldAccess: unique symbol;

/**
 * The world a request is about and who is looking at it. Only
 * WorldAccessService makes one: the brand can't be written outside this
 * file, so an object literal can't pass for a viewer without a cast, and a
 * service handed a WorldViewer knows access was checked.
 */
export interface WorldViewer {
  readonly project: Project;
  readonly principal: WorldPrincipal;
  readonly role: WorldRole;
  readonly [constructedByWorldAccess]: true;
}

export function principalFromUser(user: AuthUser): WorldPrincipal {
  return user.apiKey
    ? {
        userId: user.id,
        credential: {
          kind: "api_key",
          id: user.apiKey.id,
          permissions: user.apiKey.permissions,
        },
      }
    : { userId: user.id };
}
