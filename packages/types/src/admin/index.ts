import type { Plan, PlanSource, SubscriptionStatus } from "../billing";
import type { WorldCredit } from "../profiles";

/**
 * The admin dashboard's usage figures (GET /v1/admin/metrics). Every window is
 * a rolling period ending at generatedAt: "last 7 days" means the 7 x 24 hours
 * before it, and "previous" is the equal period just before that. Weeks start
 * on Monday, 00:00 UTC.
 */
export interface AdminMetrics {
  generatedAt: string;
  users: {
    total: number;
    /** Accounts created in the last 30 days, the growth of total. */
    newLast30Days: number;
  };
  signUps: {
    last7Days: PeriodComparison;
    last30Days: PeriodComparison;
  };
  /**
   * From each account's latest activity, which is the only activity time the
   * app keeps, so there is no figure for an earlier period.
   */
  activeUsers: {
    last7Days: number;
    last30Days: number;
  };
  /** Signed up more than 30 days ago and active in the last 30 days. */
  returningUsers: number;
  /**
   * Distinct accounts behind at least one recorded change to a world, made
   * in the app, with an API key, or by a connected AI client.
   */
  usersWhoMadeChanges: {
    last7Days: PeriodComparison;
    last30Days: PeriodComparison;
  };
  aiConnections: {
    /** Connections not revoked. */
    active: number;
    /** Accounts with at least one connection not revoked. */
    usersWithActive: number;
    /** Connections made in the last 30 days that are still active. */
    connectedLast30Days: number;
  };
  worlds: {
    total: number;
    /** Worlds listed publicly; unlisted worlds are not counted. */
    public: number;
    createdLast30Days: number;
  };
  imageStorage: {
    /** Uploaded originals plus their resized copies. */
    totalBytes: number;
    originalBytes: number;
    resizedBytes: number;
    /** Originals and resized copies of images uploaded in the last 30 days. */
    addedLast30DaysBytes: number;
  };
  /** The last 26 weeks, oldest first; the last week is the current one. */
  weeklySignUps: WeeklyCount[];
  /** Distinct accounts that made changes each week; same weeks as weeklySignUps. */
  weeklyUsersWhoMadeChanges: WeeklyCount[];
  funnel: AdminFunnel;
  /**
   * Every provider the sign-in page offers, in its order, then providers
   * that still have accounts but are no longer offered, most accounts first.
   */
  signInProviders: SignInProviderCount[];
  /** Worlds with the most changes in the last 30 days, most first, at most 10. */
  topWorlds: TopWorld[];
}

export interface SignInProviderCount {
  /** An OAuthProvider, or the name of one the server no longer supports. */
  provider: string;
  /** Accounts that sign in with this provider. */
  users: number;
  /** Whether the sign-in page offers this provider now. */
  offered: boolean;
}

export interface PeriodComparison {
  current: number;
  previous: number;
}

export interface WeeklyCount {
  /** The Monday the week starts on, as YYYY-MM-DD (UTC). */
  weekStart: string;
  count: number;
}

/**
 * Accounts that reached each step. The first four steps are nested; an AI
 * connection counts for any account, whatever the size of its worlds.
 */
export interface AdminFunnel {
  signedUp: number;
  createdWorld: number;
  worldWith10Entities: number;
  worldWith50Entities: number;
  /** Accounts that have ever connected an AI client, revoked or not. */
  connectedAiClient: number;
}

/**
 * A busy world. Only a public world is named, with the credit its public wiki
 * shows (null when it credits no one), never its owner's account. A private
 * or unlisted world carries its counts and nothing that identifies it or its
 * owner.
 */
export type TopWorld =
  | {
      visibility: "PUBLIC";
      name: string;
      slug: string;
      credit: WorldCredit;
      changesLast30Days: number;
      entities: number;
    }
  | {
      visibility: "PRIVATE";
      changesLast30Days: number;
      entities: number;
    };

/**
 * An admin's operator alert setting (GET and PUT /v1/admin/operator-alerts).
 * Alerts about the service (abuse, outages, failed jobs) are emailed to
 * every admin who turned them on.
 */
export interface OperatorAlertSettings {
  enabled: boolean;
  /** Where alerts are sent; null means the sign-in email. */
  email: string | null;
  /** The account's sign-in email, used when email is null. */
  signInEmail: string;
}

export interface UpdateOperatorAlertSettingsRequest {
  enabled: boolean;
  /** Null or an empty string sends alerts to the sign-in email. */
  email: string | null;
}

/** An account as the admin dashboard finds it (GET /v1/admin/accounts). */
export interface AdminAccount {
  id: string;
  username: string;
  email: string;
  name: string | null;
  /** The plan the account holds and where it comes from. */
  plan: Plan;
  planSource: PlanSource;
}

/** A complimentary plan as admins see it. */
export interface AdminComplimentaryPlan {
  id: string;
  plan: Plan;
  /** Seats on a Team plan; 1 on Pro. */
  seats: number;
  /** When it ends by itself; null when an admin has to end it. ISO date. */
  endsAt: string | null;
  /** A private note for admins. */
  note: string | null;
  /** The admin who granted it; null once that account is deleted. */
  grantedBy: string | null;
  /** ISO date. */
  createdAt: string;
}

/** An active complimentary plan with its account (GET /v1/admin/complimentary-plans). */
export interface AdminComplimentaryPlanListing extends AdminComplimentaryPlan {
  account: Pick<AdminAccount, "id" | "username" | "email">;
  /** The account also pays for a plan in Stripe while the comp is active. */
  alsoPaying: boolean;
}

/** A record of what an admin did to the account. */
export interface AdminActionRecord {
  id: string;
  /** "complimentary_plan.granted", ".changed", ".ended", or ".expired". */
  action: string;
  /** The admin's username; null for the scheduled job or a deleted admin. */
  actor: string | null;
  details: Record<string, unknown>;
  /** ISO date. */
  createdAt: string;
}

/** One account's plan for the admin dashboard (GET /v1/admin/accounts/:id/plan). */
export interface AdminAccountPlan {
  account: AdminAccount;
  /** The active complimentary plan, whether or not it is the one that applies. */
  complimentary: AdminComplimentaryPlan | null;
  /** The account's Stripe subscription while it pays for a plan. */
  paidSubscription: {
    plan: Plan;
    status: SubscriptionStatus;
    /** ISO date. */
    currentPeriodEnd: string | null;
    cancelAtPeriodEnd: boolean;
  } | null;
  /** Admin actions on this account, newest first. */
  history: AdminActionRecord[];
}

/** Body of PUT /v1/admin/accounts/:id/complimentary-plan. */
export interface GrantComplimentaryPlanRequest {
  plan: "PRO" | "TEAM";
  /** Seats on a Team plan; must be 1 (or left out) on Pro. */
  seats?: number;
  /** When the plan ends, ISO date in the future; null or left out for no end date. */
  endsAt?: string | null;
  /** A private note for admins, up to 500 characters. */
  note?: string | null;
}
