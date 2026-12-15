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
  /** Accounts per sign-in provider, most first. */
  signInProviders: { provider: string; users: number }[];
  /** Worlds with the most changes in the last 30 days, most first, at most 10. */
  topWorlds: TopWorld[];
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
