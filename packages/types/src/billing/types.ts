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
  /** "override": set by an admin, above what the plan, seats, and add-ons give. */
  source: "override" | "plan";
}

export type SubscriptionStatus = "ACTIVE" | "PAST_DUE" | "CANCELED";

/**
 * What a paid plan consists of. Every change to it names the plan that the
 * page showed (POST /billing/change/preview, PUT /billing/change).
 */
export interface PaidPlan {
  plan: "PRO" | "TEAM";
  interval: "month" | "year";
  /** Team seats, the owner's included; 1 on Pro. */
  seats: number;
  /** Storage add-on blocks. */
  blocks: number;
}

/** One change an owner can make to a paid plan. */
export type PlanChange =
  | { change: "seats"; seats: number }
  | { change: "storage"; blocks: number }
  | { change: "team"; seats: number }
  | { change: "pro" }
  | { change: "interval"; interval: "month" | "year" };

/** Response of POST /billing/change/preview. Amounts are in cents. */
export interface ChangeQuote {
  /** The moment the price was worked out for, in Unix seconds. */
  prorationDate: number;
  /** Charged now, tax included. */
  dueNow: number;
  /** The tax in it. */
  tax: number;
  /** Earlier credit that pays for part of the change. */
  creditUsed: number;
  /** Unused time that becomes credit for the coming payments. */
  credit: number;
  /** When the plan next renews; null when it is set to end. ISO date. */
  renewsAt: string | null;
}

/** A change that waits for its payment: what the plan becomes once paid. */
export interface PendingPlanChange {
  plan: "PRO" | "TEAM";
  billingInterval: "month" | "year";
  seats: number;
  addonBlocks: number;
  /** In cents, tax included; null when it isn't known. */
  amountDue: number | null;
}

/** A paid plan bought through Stripe. */
export interface PaidSubscription {
  plan: Plan;
  /** Team seats paid for, the owner's included; 1 on Pro. */
  seats: number;
  /** PAST_DUE keeps the plan while Stripe retries a failed payment. */
  status: SubscriptionStatus;
  billingInterval: "month" | "year" | null;
  /** When the plan renews, or ends when cancelAtPeriodEnd is set. ISO date. */
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  /** Storage add-on blocks bought, each PlanLimits.addonBlockBytes. */
  addonBlocks: number;
  /**
   * Set while a plan change waits for the owner to pay (POST
   * /billing/payment opens Stripe's page for it): when the change is dropped
   * if it is still unpaid. ISO date.
   */
  changePayBy: string | null;
  /** The change that waits, set with changePayBy. */
  pendingChange: PendingPlanChange | null;
}

/** Change history the account is about to lose because its plan keeps less. */
export interface HistoryCut {
  /** When older history is deleted. ISO date. */
  deleteAfter: string;
  /** The days of history the plan keeps. */
  keepsDays: number;
  /** The newest changes each world always keeps. */
  keepsChanges: number;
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
  /**
   * When the owner can choose another world to keep; null while they can now.
   * ISO date.
   */
  nextChoiceAt: string | null;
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
   * allowance, or its complimentary plan's, unless an admin has set a larger
   * limit.
   */
  imageStorage: ImageStorageUsage;
  /**
   * The subscription the account pays for, or null without one. An account on
   * a complimentary plan can have one too, and is charged for it.
   */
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
  /** Set while older change history waits to be deleted. */
  historyCut: HistoryCut | null;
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

/**
 * Response of POST /billing/checkout: a payment form to show in the page,
 * which `clientSecret` and `publishableKey` open, or the address of Stripe's
 * own page.
 */
export interface CheckoutStart {
  sessionId: string;
  /** Stripe's page; null when the form is shown in the page. */
  url: string | null;
  clientSecret: string | null;
  /** Null when this server sells plans only on Stripe's page. */
  publishableKey: string | null;
}

/** Response of POST /billing/checkout/confirm. */
export interface CheckoutResult {
  /**
   * "open" and "expired" checkouts weren't paid. "active" is paid, and the
   * account has the plan. "pending" is finished, and Stripe still waits for
   * the money. "ended" was paid, and its plan is over by now. "refunded" was
   * a second payment, and the account keeps the plan it had.
   */
  status: "open" | "expired" | "pending" | "active" | "ended" | "refunded";
  /** The plan the account has now, and its seats. */
  plan: Plan;
  seats: number;
}
