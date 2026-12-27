import type { WorldKind } from "../members";

export type Plan = "FREE" | "PRO" | "TEAM";

export type Feature = "mcp" | "api_keys" | "public_wiki";

export interface PlanLimits {
  /** null = unlimited */
  maxProjects: number | null;
  /** How long change history is kept and can be undone, in days. */
  historyRetentionDays: number;
  /** The newest entries a project always keeps, however old. */
  minHistoryEntries: number;
  /** Safety cap on history entries per project; the older ones go first. */
  maxHistoryEntries: number;
  /** Uploaded image storage in bytes, per seat (only Team has more than one). */
  maxImageStorageBytes: number;
  /** Size of one purchasable storage add-on block; null where add-ons don't apply. */
  addonBlockBytes: number | null;
  /** Players in each world, per seat (only Team has more than one). */
  playersPerWorldPerSeat: number;
  /** Whether worlds can have Authors/GMs; each takes one of the owner's seats. */
  includesAuthors: boolean;
}

/** Image storage of an account: every image in projects it owns. */
export interface ImageStorageUsage {
  usedBytes: number;
  limitBytes: number;
  /** "override": set by an admin; "plan": the plan, seats, and add-ons. */
  source: "override" | "plan";
}

export type SubscriptionStatus = "ACTIVE" | "PAST_DUE" | "CANCELED";

/** A paid plan bought through Stripe. */
export interface PaidSubscription {
  plan: Plan;
  /** PAST_DUE keeps the plan while Stripe retries a failed payment. */
  status: SubscriptionStatus;
  billingInterval: "month" | "year" | null;
  /** When the plan renews, or ends when cancelAtPeriodEnd is set. ISO date. */
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  /** Storage add-on blocks bought, each PlanLimits.addonBlockBytes. */
  addonBlocks: number;
}

/** An account with more worlds than its plan allows (see the API's PlanLimitsService). */
export interface OverLimitNotice {
  /** When the owner was told. ISO date. */
  since: string;
  /** When the worlds past the limit become read-only, or became so. ISO date. */
  readOnlyAfter: string;
  /** Worlds created after billing started that the plan allows. */
  maxProjects: number;
  /** The world the owner chose to keep editing, if any. */
  keptProjectId: string | null;
  /** Worlds the limit applies to, most recently changed first. Grandfathered worlds are left out. */
  worlds: { id: string; name: string; slug: string; readOnly: boolean }[];
}

/**
 * An account whose plan no longer covers all its Authors/GMs, or all the
 * players of a world (see the API's PlanLimitsService). Members past the
 * limits stay active until `readOnlyAfter` and are read-only after it; the
 * owner chooses who stays on each world's Members page.
 */
export interface MemberLimitNotice {
  /** When the owner was told. ISO date. */
  since: string;
  /** When the members past the limits become read-only, or became so. ISO date. */
  readOnlyAfter: string;
  /** Set when the owner's worlds have more Authors/GMs than the plan's seats. */
  authors:
    | (MemberLimitCount & {
        /** The worlds the Authors/GMs are in, by name. */
        worlds: { id: string; slug: string; name: string; kind: WorldKind }[];
      })
    | null;
  /** The worlds with more players than the plan allows. */
  worlds: ({
    id: string;
    slug: string;
    name: string;
    kind: WorldKind;
  } & MemberLimitCount)[];
}

export interface MemberLimitCount {
  limit: number;
  /** Members the limit counts, read-only ones included. */
  count: number;
  /** The kinds of world the members are in, to name the role. */
  kinds: WorldKind[];
}

/** Where the plan an account holds comes from. */
export type PlanSource = "complimentary" | "paid" | "free";

/** A plan an admin gave the account without payment. */
export interface ComplimentaryPlanSummary {
  plan: Plan;
  /** Seats on a Team plan; 1 on Pro. */
  seats: number;
  /** When it ends; null when it has no end date. ISO date. */
  endsAt: string | null;
}

/** Response of GET /billing/me. */
export interface BillingSummary {
  /** False while billing is off; every account is then ungated. */
  billingEnabled: boolean;
  /**
   * The plan the account holds: an active complimentary plan, else the paid
   * plan, else FREE. A complimentary plan applies unless the account pays
   * for a higher plan.
   */
  plan: Plan;
  planSource: PlanSource;
  /** Set while a complimentary plan is the plan that applies. */
  complimentary: ComplimentaryPlanSummary | null;
  /** The plan whose features and limits currently apply. */
  effectivePlan: Plan;
  features: Record<Feature, boolean>;
  /** Limits in force right now (from effectivePlan). */
  limits: PlanLimits;
  /** Limits of the subscribed plan, i.e. what will apply once billing is enabled. */
  planLimits: PlanLimits;
  /**
   * Enforced even while billing is off; then an account gets the Free
   * allowance, or its complimentary plan's, unless an admin has set an
   * override.
   */
  imageStorage: ImageStorageUsage;
  /** The paid plan the account is on, or null on Free. */
  subscription: PaidSubscription | null;
  /**
   * Seats of the Team plan the account holds, the owner's own included, and
   * how many people take one. Null on a plan without seats. While billing is
   * off, only a complimentary Team plan has them.
   */
  teamSeats: { used: number; total: number } | null;
  /** Whether accounts can buy the Team plan on this server. */
  teamAvailable: boolean;
  /** Whether the account has a Stripe customer, so the billing portal can open. */
  canManageBilling: boolean;
  /** Set while the account has more worlds than its plan allows. */
  overLimit: OverLimitNotice | null;
  /** Set while the account has more members than its plan allows. */
  membersOverLimit: MemberLimitNotice | null;
  /**
   * The new worlds the plan allows and how many the account has made, by the
   * rule the API applies when a world is created. Null while billing is off
   * and on a plan without a world limit.
   */
  worldAllowance: WorldAllowance | null;
}

/** See BillingSummary.worldAllowance. */
export interface WorldAllowance {
  limit: number;
  /** Worlds the account owns that were made after billing started. */
  used: number;
}

/** Response of GET /billing/availability. */
export interface BillingAvailability {
  /** Whether Pro can be bought on this server. */
  checkout: boolean;
  /** Whether Team can be bought on this server. */
  team: boolean;
}
