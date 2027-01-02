import type { PaidPlan, PlanSource } from "../billing";
import type { ProjectTheme } from "../projects";

/** What a world is made for. Its rules are in WORLD_KIND_RULES. */
export type WorldKind = "STORY" | "TABLETOP" | "VIDEO_GAME";

export interface WorldKindRules {
  /** What an AUTHOR member is called, and the owner's part in the world. */
  author: string;
  /** What a PLAYER member is called. */
  player: string;
  /**
   * Whether people play the world at a table: members are assigned
   * characters, write session notes, and see character sheets by the GM's
   * party and NPC switches. Elsewhere they read the world, and sheets follow
   * each type's public wiki switch.
   */
  playedAtTable: boolean;
  /** Whether the world has a Quests section, with its conversations. */
  hasQuests: boolean;
}

/** Everything that differs between world types; the API and web app both read it. */
export const WORLD_KIND_RULES: Record<WorldKind, WorldKindRules> = {
  STORY: {
    author: "Author",
    player: "Reader",
    playedAtTable: false,
    hasQuests: false,
  },
  TABLETOP: {
    author: "GM",
    player: "Player",
    playedAtTable: true,
    hasQuests: true,
  },
  VIDEO_GAME: {
    author: "Designer",
    player: "Reader",
    playedAtTable: false,
    hasQuests: true,
  },
};

/** A person's role in a world. The owner has no member row. */
export type WorldRole = "OWNER" | "AUTHOR" | "PLAYER";

/** AUTHOR is an Author/GM; PLAYER is a Player, or a Reader outside a tabletop game. */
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
  /**
   * Whether they count toward the seats of the owner's plan: the owner and
   * Authors/GMs, except those who joined before Authors/GMs needed a seat.
   * Null unless the viewer is the owner.
   */
  usesSeat: boolean | null;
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

/**
 * A live invite, for one address and one use.
 */
export interface WorldInviteView {
  id: string;
  role: MemberRole;
  /** Author/GM invites: whether they join with admin rights. */
  isAdmin: boolean;
  /**
   * The only address whose verified account can accept. Null only for an
   * invite made before invites named an address, which no longer works.
   */
  email: string | null;
  character: MemberCharacter | null;
  /**
   * The invite link. Null for an invite the caller can't manage, and for one
   * whose link the server can't work out again until the invite is resent.
   */
  url: string | null;
  /** The latest email with the link could not be sent; Loreum may still be retrying. */
  sendFailed: boolean;
  /** ISO date. */
  expiresAt: string;
  createdAt: string;
  createdBy: string;
}

/**
 * Players in one world. `held` counts the unused places of live player
 * invite links. Null limit means no limit, as while billing is off.
 */
export interface PlayerPlaces {
  used: number;
  held: number;
  limit: number | null;
}

/** How many Authors/GMs and players the owner's plan allows. */
export interface MemberAllowance {
  billingEnabled: boolean;
  plan: "FREE" | "PRO" | "TEAM";
  /** Where the plan comes from. */
  planSource: PlanSource;
  /**
   * The plan the owner pays for through Stripe, which a complimentary plan
   * can hide; null without one.
   */
  paidPlan: PaidPlan | null;
  /** Whether the owner has the Team plan or could buy it on this server. */
  teamPlanAvailable: boolean;
  /**
   * Whether the owner's plan has seats for other Authors/GMs. While billing
   * is off, only a complimentary Team plan does.
   */
  includesAuthors: boolean;
  /**
   * Author/GM seats across all of the owner's worlds: the plan's seats
   * minus the owner's own. `used` can exceed `total` after the plan loses
   * seats. Author/GM invite links hold no seat: accepting one needs a free
   * seat unless the person already takes one in another of the owner's
   * worlds.
   */
  authorSeats: { used: number; total: number };
  players: PlayerPlaces;
}

/** GET /projects/:slug/members */
export interface WorldMembersResponse {
  world: { slug: string; name: string; kind: WorldKind };
  viewer: { userId: string; role: WorldRole; isAdmin: boolean };
  /** The owner first, then Authors/GMs, then players. */
  members: WorldMemberView[];
  /** Live invites; empty unless the viewer has admin rights. */
  invites: WorldInviteView[];
  /** The owner's plan and its limits; null unless the viewer is the owner. */
  allowance: MemberAllowance | null;
  /** Null unless the viewer has admin rights. */
  playerPlaces: PlayerPlaces | null;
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
  /** Stays the same when the world is renamed, unlike its slug. */
  id: string;
  slug: string;
  name: string;
  description: string | null;
  kind: WorldKind;
  theme: ProjectTheme;
  ownerName: string;
  role: MemberRole;
  isAdmin: boolean;
  status: MemberStatus;
  /** The owner's plan made the whole world read-only, for everyone in it. */
  worldReadOnly: boolean;
}

/** How long an invite link works, in days. */
export type InviteExpiryDays = 1 | 7 | 30;

/**
 * POST /projects/:slug/members/invites. Loreum emails the link to `email`
 * when the server sends email to users, and only that address's verified
 * account can accept it. An earlier live invite to the same address is
 * revoked.
 */
export interface CreateInviteRequest {
  role: MemberRole;
  /** Author/GM invites; on by default. */
  isAdmin?: boolean;
  email: string;
  expiresInDays: InviteExpiryDays;
  /** Player invites: a character to assign on joining. */
  characterId?: string;
}

/** The answer to making an invite, or emailing one again. */
export interface CreatedInvite {
  invite: WorldInviteView;
  /** The invite link. */
  url: string;
  /** Loreum queued an email with the link to the invite's address. */
  emailSent: boolean;
}

/** `outdated`: made before invites named an address; ask for a new one. */
export type InviteState =
  "open" | "expired" | "revoked" | "used_up" | "outdated";

/**
 * GET /invites/:token, for the invite page. An invite that no longer works
 * tells only why, unless the signed-in account belongs to its world.
 */
export type InvitePreview =
  InviteDetails | { state: Exclude<InviteState, "open"> };

/** An invite as the invited person, or a member of its world, sees it. */
export interface InviteDetails {
  world: { name: string; kind: WorldKind };
  role: MemberRole;
  isAdmin: boolean;
  invitedBy: string;
  character: { name: string } | null;
  state: InviteState;
  /**
   * The address the invite is for, masked, such as "s•••@gmail.com", and
   * whether the signed-in, verified account has it (null when signed out).
   * An account with another address accepts with a code emailed to this one:
   * `canEmailCode` is false on a server that sends no email, and `codeSent`
   * says the signed-in account has a code that still works.
   * Null for an outdated invite.
   */
  emailLock: {
    hint: string;
    matchesYou: boolean | null;
    canEmailCode: boolean;
    codeSent: boolean;
  } | null;
  /**
   * The world's slug when the signed-in account already belongs to it, as
   * when someone opens their invite again after joining; otherwise null.
   */
  yourWorldSlug: string | null;
}

/** POST /invites/:token/accept */
export interface AcceptInviteRequest {
  /** From POST /invites/:token/code, for an account with another address. */
  code?: string;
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
