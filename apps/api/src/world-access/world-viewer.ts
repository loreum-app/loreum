import { ForbiddenException } from "@nestjs/common";
import type { ApiKeyPermission, Project } from "../../generated/prisma/client";
import type { AuthUser } from "../auth/types/jwt.types";
import type { Visibility } from "./visibility";

/**
 * A person's role in a world. The owner (Project.ownerId) is the world's
 * admin. An AUTHOR is an Author/GM, with or without admin rights; a PLAYER
 * is a player (a Reader outside tabletop games). See
 * docs/superpowers/specs/2026-12-15-collaboration-and-knowledge.md.
 */
export type WorldRole = "OWNER" | "AUTHOR" | "PLAYER";

/**
 * What a world route lets its caller do:
 * - member: anyone with a role in the world, such as reading their own
 *   membership.
 * - read: read the world as the viewer may see it. Players read through
 *   their Visibility (see visibility.ts), which every response passes.
 * - read-all: read what only authors may read at all, such as the
 *   storyboard and the style guide, the GM's preparation.
 * - write: actions a player may take, such as editing an assigned character,
 *   uploading its pictures, or undoing their own history entries.
 * - author: create and edit the world's records, calendar, and story cutoff.
 * - admin: the owner and Authors/GMs with admin rights: world settings such as
 *   visibility and address, full export, and managing players.
 * - owner: the owner alone: billing, seats, and deleting the world.
 */
const WORLD_ACCESS_LEVELS = [
  "member",
  "read",
  "read-all",
  "write",
  "author",
  "admin",
  "owner",
] as const;
export type WorldAccessLevel = (typeof WORLD_ACCESS_LEVELS)[number];

/** Who someone is in a world, before it is checked against a level. */
export interface WorldAccessGrant {
  role: WorldRole;
  /** The owner, or an Author/GM with admin rights. */
  isAdmin: boolean;
  /** Null for the owner, who has no member row. */
  member: {
    id: string;
    status: "ACTIVE" | "READ_ONLY";
    /** A player's "AI apps" ability; see canConnectMcp. */
    canConnectAi: boolean;
  } | null;
}

/**
 * The levels a grant reaches. A player reads through their visibility and
 * writes only what assertPlayerCanWrite allows; a READ_ONLY member keeps
 * reading what their role allows and edits nothing.
 */
export function levelsFor(
  grant: WorldAccessGrant,
): ReadonlySet<WorldAccessLevel> {
  if (grant.role === "OWNER") return new Set(WORLD_ACCESS_LEVELS);
  const readOnly = grant.member?.status === "READ_ONLY";
  if (grant.role === "PLAYER") {
    return new Set<WorldAccessLevel>(
      readOnly ? ["member", "read"] : ["member", "read", "write"],
    );
  }
  if (readOnly) return new Set(["member", "read", "read-all"]);
  return new Set<WorldAccessLevel>(
    grant.isAdmin
      ? ["member", "read", "read-all", "write", "author", "admin"]
      : ["member", "read", "read-all", "write", "author"],
  );
}

/** Why a request is refused while an author views the world as a player. */
export const VIEW_AS_WRITE_REFUSED =
  "You are viewing the world as a player, so nothing can be changed. Stop viewing as the player to edit.";

/** Whom an author views the world as, and at what point in the story. */
export interface ViewAs {
  /** The player's member row. */
  memberId: string;
  /** An event that stands in for the players' present; see VIEW_AS_AT_HEADER. */
  atEventId?: string;
}

/** The levels of an author viewing the world as a player: reads only. */
export const VIEW_AS_LEVELS: ReadonlySet<WorldAccessLevel> = new Set([
  "member",
  "read",
]);

/**
 * Whether the person may connect an AI client (MCP) to the world, by API key
 * or OAuth, or make an API key: the owner and Authors/GMs, and players whose
 * "AI apps" ability is on. A read-only member connects with read-only
 * access. The MCP endpoint checks every request with it and the OAuth
 * consent page lists the worlds it allows, so the two can't disagree. Tools
 * follow the role and status (see McpService.createServer).
 */
export function canConnectMcp(grant: WorldAccessGrant): boolean {
  if (!grantAllows(grant, "read")) return false;
  return grant.role !== "PLAYER" || grant.member?.canConnectAi === true;
}

export function isWorldAccessLevel(value: string): value is WorldAccessLevel {
  return (WORLD_ACCESS_LEVELS as readonly string[]).includes(value);
}

export function grantAllows(
  grant: WorldAccessGrant,
  level: WorldAccessLevel,
): boolean {
  return levelsFor(grant).has(level);
}

/**
 * The status that applies to a member row. A member made read-only by the
 * owner's plan ("plan_limit") is active again while billing is off, when no
 * plan limit applies, matching how read-only worlds are treated.
 */
export function memberStatusInEffect(
  member: { status: "ACTIVE" | "READ_ONLY"; statusReason: string | null },
  billingEnabled: boolean,
): "ACTIVE" | "READ_ONLY" {
  return member.status === "READ_ONLY" &&
    (member.statusReason !== PLAN_LIMIT_REASON || billingEnabled)
    ? "READ_ONLY"
    : "ACTIVE";
}

/** WorldMember.statusReason of a member the owner's plan made read-only. */
export const PLAN_LIMIT_REASON = "plan_limit";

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
  /** The owner, or an Author/GM with admin rights. */
  readonly isAdmin: boolean;
  /** The viewer's member row; null for the owner. */
  readonly member: WorldAccessGrant["member"];
  /**
   * Set while an owner or Author/GM views the world as one of its players.
   * `role` and `member` are then the player's, `principal` the author's,
   * and every write is refused.
   */
  readonly viewingAs: { memberId: string; userId: string } | null;
  /** What this viewer may see; loaded on first use, once per request. */
  visibility(): Promise<Visibility>;
  readonly [constructedByWorldAccess]: true;
}

/**
 * Throws unless the viewer may make or manage API keys and AI connections
 * in the world (see canConnectMcp).
 */
export function assertMayConnectAi(viewer: WorldViewer): void {
  if (!canConnectMcp(viewer)) {
    throw new ForbiddenException(
      "Your role in this world can't connect AI tools; ask the world's admins to turn on AI apps for you",
    );
  }
}

/**
 * The person whose view a viewer reads with: the previewed player while an
 * author views the world as one, otherwise the person making the request.
 */
export function readerUserId(viewer: WorldViewer): string {
  return viewer.viewingAs?.userId ?? viewer.principal.userId;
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

/**
 * The owner manages every API key and AI connection in the world; anyone
 * else sees and revokes only their own. The user to filter by, or undefined
 * for no filter.
 */
export function ownCredentialsOnly(viewer: WorldViewer): string | undefined {
  return viewer.role === "OWNER" ? undefined : viewer.principal.userId;
}
