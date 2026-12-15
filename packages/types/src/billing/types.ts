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

/** Response of GET /billing/me. */
export interface BillingSummary {
  /** False while billing is off; every account is then ungated. */
  billingEnabled: boolean;
  /** The plan the user is subscribed to (FREE when there is no subscription). */
  plan: Plan;
  /** The plan whose features and limits currently apply. */
  effectivePlan: Plan;
  features: Record<Feature, boolean>;
  /** Limits in force right now (from effectivePlan). */
  limits: PlanLimits;
  /** Limits of the subscribed plan, i.e. what will apply once billing is enabled. */
  planLimits: PlanLimits;
  /**
   * Enforced even while billing is off; then every account gets the Free
   * allowance unless an admin has set an override.
   */
  imageStorage: ImageStorageUsage;
  /** The paid plan the account is on, or null on Free. */
  subscription: PaidSubscription | null;
  /** Whether the account has a Stripe customer, so the billing portal can open. */
  canManageBilling: boolean;
  /** Set while the account has more worlds than its plan allows. */
  overLimit: OverLimitNotice | null;
}

/** Response of GET /billing/availability. */
export interface BillingAvailability {
  /** Whether plans can be bought on this server. */
  checkout: boolean;
}
