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

/** Response of GET /billing/me. */
export interface BillingSummary {
  /** False until a payment provider is wired up; every account is then ungated. */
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
}
