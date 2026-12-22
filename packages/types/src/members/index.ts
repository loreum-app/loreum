import type { ProjectTheme } from "../projects";

/**
 * Whether a world is a story or a game. It decides what members are called:
 * Authors and Readers in a story, GMs and Players in a game.
 */
export type WorldKind = "STORY" | "GAME";

/** A person's role in a world. The owner has no member row. */
export type WorldRole = "OWNER" | "AUTHOR" | "PLAYER";

/** AUTHOR is an Author/GM; PLAYER is a Player, or a Reader in a story. */
export type MemberRole = "AUTHOR" | "PLAYER";

/** READ_ONLY: over the owner's plan limits; reads, edits nothing. */
export type MemberStatus = "ACTIVE" | "READ_ONLY";

export interface MemberCharacter {
  id: string;
  slug: string;
  name: string;
}

export interface WorldMemberView {
  /** Null for the owner, who has no member row. */
  id: string | null;
  userId: string;
  name: string;
  username: string;
  /** Shown to the owner and Authors/GMs with admin rights; null otherwise. */
  email: string | null;
  avatarUrl: string | null;
  role: WorldRole;
  /** The owner, or an Author/GM with admin rights. */
  isAdmin: boolean;
  status: MemberStatus;
  characters: MemberCharacter[];
  /** Players' switches; always true for the owner and Authors/GMs. */
  abilities: MemberAbilities;
  /** ISO date; the world's creation for the owner. */
  joinedAt: string;
  /**
   * Shown to the owner and Authors/GMs with admin rights while the owner's
   * plan doesn't cover everyone in this member's group (see
   * WorldMemberLimitNotice); null otherwise.
   */
  overLimit: {
    /** The owner chose to keep them active. */
    kept: boolean;
    /** Whether they stay active after the deadline, by choice or by default. */
    staysActive: boolean;
  } | null;
}

/**
 * The owner's plan no longer covers this world's Authors/GMs or players.
 * Until `readOnlyAfter` everyone stays active; after it, the members whose
 * `overLimit.staysActive` is false are read-only. The owner chooses who
 * stays; without a choice the people who joined most recently become
 * read-only first.
 */
export interface WorldMemberLimitNotice {
  /** ISO date. */
  readOnlyAfter: string;
  /** The deadline has passed. */
  passed: boolean;
  /** Authors/GMs across the owner's worlds, when there are more than seats. */
  authors: { limit: number; count: number } | null;
  /** This world's players, when there are more than the plan allows. */
  players: { limit: number; count: number } | null;
}

/** What a player may do beyond reading; set by the world's admins. */
export interface MemberAbilities {
  /** Comment on records and wiki pages. */
  comment: boolean;
  /** Write party notes and help write session notes. */
  partyNotes: boolean;
  /** Connect AI apps to the world, with an API key or an AI connection. */
  connectAi: boolean;
}

/** PATCH /projects/:slug/members/:memberId/abilities (players only) */
export type UpdateMemberAbilitiesRequest = Partial<MemberAbilities>;

/** A live invite link. The token itself is shown only when it is made. */
export interface WorldInviteView {
  id: string;
  role: MemberRole;
  /** Author/GM invites: whether they join with admin rights. */
  isAdmin: boolean;
  /** Who the link is for, as the inviter wrote it. */
  label: string | null;
  character: MemberCharacter | null;
  maxUses: number;
  uses: number;
  /** ISO date. */
  expiresAt: string;
  createdAt: string;
  createdBy: string;
}

/**
 * How many Authors/GMs and players the owner's plan allows. Limits are null
 * while billing is off, when none applies.
 */
export interface MemberAllowance {
  billingEnabled: boolean;
  plan: "FREE" | "PRO" | "TEAM";
  /**
   * Whether the Team plan is available yet. Until it is, no plan includes
   * Authors/GMs besides the owner.
   */
  teamPlanAvailable: boolean;
  /** Whether the owner can add Authors/GMs besides themselves now (Team only). */
  includesAuthors: boolean;
  /**
   * Author/GM seats across all of the owner's worlds: the owner's paid seats
   * minus the owner's own. Null total means no limit. Author/GM invite links
   * hold no seat: accepting one needs a free seat unless the person is
   * already an Author/GM in another of the owner's worlds.
   */
  authorSeats: { used: number; total: number | null };
  /**
   * Players in this world. `held` counts the unused places of live player
   * invite links. Null limit means no limit.
   */
  players: { used: number; held: number; limit: number | null };
}

/** GET /projects/:slug/members */
export interface WorldMembersResponse {
  world: { slug: string; name: string; kind: WorldKind };
  viewer: { userId: string; role: WorldRole; isAdmin: boolean };
  /** The owner first, then Authors/GMs, then players. */
  members: WorldMemberView[];
  /** Live invites; empty unless the viewer has admin rights. */
  invites: WorldInviteView[];
  /** The owner's plan limits; null unless the viewer has admin rights. */
  allowance: MemberAllowance | null;
  /**
   * Shown to the owner and Authors/GMs with admin rights while the owner's
   * plan doesn't cover everyone; null otherwise. Only the owner chooses who
   * stays active.
   */
  limitNotice: WorldMemberLimitNotice | null;
}

/** PUT /projects/:slug/members/:memberId/kept */
export interface KeepMemberRequest {
  kept: boolean;
}

/**
 * The request header an owner or Author/GM sends to see the world as one of
 * its players: the player's member id. While it is set the API answers every
 * read as that player would get it and refuses every write.
 */
export const VIEW_AS_HEADER = "Loreum-View-As";

/**
 * GET /projects/:slug/members/me. While an author views the world as a
 * player (VIEW_AS_HEADER), it describes that player, and `viewingAs` is set.
 */
export interface MyWorldMembership {
  world: {
    slug: string;
    name: string;
    description: string | null;
    kind: WorldKind;
    theme: ProjectTheme;
    ownerName: string;
  };
  role: WorldRole;
  isAdmin: boolean;
  status: MemberStatus;
  /** A player's assigned characters, which they may edit. */
  characters: MemberCharacter[];
  /** Set while an author views the world as this player. */
  viewingAs: { memberId: string; name: string } | null;
  /**
   * What the viewer may do now: their switches, and false for everything
   * while their membership is read-only.
   */
  abilities: MemberAbilities;
}

/** GET /memberships: worlds the user belongs to without owning them. */
export interface SharedWorld {
  slug: string;
  name: string;
  description: string | null;
  kind: WorldKind;
  theme: ProjectTheme;
  role: MemberRole;
  isAdmin: boolean;
  status: MemberStatus;
}

/** How long an invite link works, in days. */
export type InviteExpiryDays = 1 | 7 | 30;

export interface CreateInviteRequest {
  role: MemberRole;
  /** Author/GM invites; on by default. */
  isAdmin?: boolean;
  /**
   * How many people the link admits, 1 to 10. Player invites without a
   * character only; Author/GM and character links work once.
   */
  maxUses?: number;
  expiresInDays: InviteExpiryDays;
  /** Player invites: a character to assign on joining. */
  characterId?: string;
  label?: string;
}

export interface CreatedInvite {
  invite: WorldInviteView;
  /** The invite link. Shown once; only its hash is stored. */
  url: string;
}

export type InviteState = "open" | "expired" | "revoked" | "used_up";

/** GET /invites/:token, for the invite page. */
export interface InvitePreview {
  world: { name: string; kind: WorldKind };
  role: MemberRole;
  isAdmin: boolean;
  invitedBy: string;
  character: { name: string } | null;
  state: InviteState;
}

/** POST /invites/:token/accept */
export interface AcceptedInvite {
  projectSlug: string;
  role: MemberRole;
}

export interface UpdateMemberRequest {
  role?: MemberRole;
  isAdmin?: boolean;
}

export interface SetMemberCharactersRequest {
  /** Every character the member plays; replaces the current set. */
  entityIds: string[];
}
