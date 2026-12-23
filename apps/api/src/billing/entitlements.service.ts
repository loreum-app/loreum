import {
  ForbiddenException,
  Injectable,
  PayloadTooLargeException,
} from "@nestjs/common";
import { Plan } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import { Clock } from "../common/clock";
import { PrismaService } from "../prisma/prisma.service";
import { AppConfig } from "../config/app.config";
import { AccountPlan, grantedPlan, readAccountPlan } from "./account-plan";
import { TEAM_PLAN_AVAILABLE } from "./team-plan";

export type Feature = "mcp" | "api_keys" | "public_wiki";

/** See EntitlementsService.memberAllowance. */
export interface MemberAllowance {
  billingEnabled: boolean;
  plan: Plan;
  /** See TEAM_PLAN_AVAILABLE. */
  teamPlanAvailable: boolean;
  /** Whether the owner can add Authors/GMs besides themselves now. */
  includesAuthors: boolean;
  /** Distinct active Authors/GMs across the owner's worlds; null total: no limit. */
  authorSeats: { used: number; total: number | null };
  /** Active players in the world, and places held by live invites; null limit: no limit. */
  players: { used: number; held: number; limit: number | null };
}

export interface PlanLimits {
  /** null = unlimited */
  maxProjects: number | null;
  /** How long change history is kept and can be undone, in days. */
  historyRetentionDays: number;
  /**
   * The newest entries a project always keeps, however old. A quiet project
   * gains nothing from losing history, so the time window only trims beyond
   * this floor.
   */
  minHistoryEntries: number;
  /**
   * Safety cap on history entries per project, which wins over the window
   * and the floor. Entries hold full snapshots, so the cap bounds storage
   * when a script or agent writes in bulk; it sits well above normal use.
   */
  maxHistoryEntries: number;
  /** Uploaded image storage in bytes, per seat (only TEAM has more than one). */
  maxImageStorageBytes: number;
  /** Size of one purchasable storage add-on block; null where add-ons do not apply. */
  addonBlockBytes: number | null;
  /** Players in each world, per seat (only TEAM has more than one). */
  playersPerWorldPerSeat: number;
  /** Whether worlds can have Authors/GMs; each takes one of the owner's seats. */
  includesAuthors: boolean;
}

const MB = 1024 ** 2;
const GB = 1024 ** 3;

/**
 * What each plan includes. Edit this table when pricing changes; nothing else
 * needs to know plan names. Mirrors the public pricing page.
 */
export const PLAN_FEATURES: Record<Plan, Record<Feature, boolean>> = {
  FREE: { mcp: true, api_keys: true, public_wiki: true },
  PRO: { mcp: true, api_keys: true, public_wiki: true },
  TEAM: { mcp: true, api_keys: true, public_wiki: true },
};

export const PLAN_LIMITS: Record<Plan, PlanLimits> = {
  FREE: {
    maxProjects: 1,
    historyRetentionDays: 7,
    minHistoryEntries: 100,
    maxHistoryEntries: 2_000,
    maxImageStorageBytes: 250 * MB,
    // Free accounts upgrade to Pro for more storage.
    addonBlockBytes: null,
    playersPerWorldPerSeat: 3,
    includesAuthors: false,
  },
  PRO: {
    maxProjects: null,
    historyRetentionDays: 30,
    minHistoryEntries: 1_000,
    maxHistoryEntries: 25_000,
    maxImageStorageBytes: 10 * GB,
    addonBlockBytes: 10 * GB,
    playersPerWorldPerSeat: 10,
    includesAuthors: false,
  },
  TEAM: {
    maxProjects: null,
    historyRetentionDays: 60,
    minHistoryEntries: 5_000,
    maxHistoryEntries: 100_000,
    maxImageStorageBytes: 25 * GB,
    addonBlockBytes: 10 * GB,
    playersPerWorldPerSeat: 10,
    includesAuthors: true,
  },
};

/** How much image storage an account has, and what decided the limit. */
export interface ImageStorageUsage {
  usedBytes: number;
  limitBytes: number;
  /** "override": set by an admin; "plan": the plan, seats, and add-ons. */
  source: "override" | "plan";
}

/**
 * Bytes as a short size for messages, e.g. "20 KB", "250 MB", or "10.5 GB".
 * Rounds up below a gigabyte, so a nearly full allowance never reads as
 * having room. The web app's formatBytes (apps/web/lib/images.ts) matches.
 */
export function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 MB";
  if (bytes >= GB) return `${Number((bytes / GB).toFixed(1))} GB`;
  if (bytes >= MB) return `${Math.ceil(bytes / MB)} MB`;
  return `${Math.ceil(bytes / 1024)} KB`;
}

export const WORLD_READ_ONLY_MESSAGE =
  "This world is read-only because your plan includes fewer worlds than you have. Upgrade to Pro, or choose this world as the one you keep editing on your account page.";

/** The plan everyone is treated as while billing is disabled. */
const UNGATED_PLAN: Plan = "TEAM";

/**
 * Plan gating. Dormant unless BILLING_ENABLED=true: with billing off every
 * user is treated as being on the top plan so no feature or limit applies,
 * except image storage, which is always enforced (see imageStorageLimit).
 * A user's plan is an active complimentary plan or the Subscription row,
 * which the Stripe webhook writes (see readAccountPlan and BillingService).
 */
@Injectable()
export class EntitlementsService {
  constructor(
    private prisma: PrismaService,
    private config: AppConfig,
    private clock: Clock,
  ) {}

  get enabled(): boolean {
    return this.config.billing.enabled;
  }

  /** The plan the account holds, paid or complimentary, and where it comes from. */
  accountPlan(userId: string, db: Tx = this.prisma): Promise<AccountPlan> {
    return readAccountPlan(db, userId, this.clock.now());
  }

  /** The plan whose features/limits actually apply right now. */
  async getEffectivePlan(userId: string): Promise<Plan> {
    if (!this.enabled) return UNGATED_PLAN;
    return (await this.accountPlan(userId)).plan;
  }

  async can(userId: string, feature: Feature): Promise<boolean> {
    const plan = await this.getEffectivePlan(userId);
    return PLAN_FEATURES[plan][feature];
  }

  async assertFeature(userId: string, feature: Feature): Promise<void> {
    if (!(await this.can(userId, feature))) {
      throw new ForbiddenException(
        `Your current plan does not include ${feature.replace("_", " ")}. Upgrade to continue.`,
      );
    }
  }

  async limits(userId: string): Promise<PlanLimits> {
    return PLAN_LIMITS[await this.getEffectivePlan(userId)];
  }

  /**
   * Refuses a write to a world its owner's plan made read-only (see
   * PlanLimitsService). Every write path calls it inside its transaction:
   * the audit ledger for each record it captures or records, undo, plain
   * project settings, and image uploads. Nothing is read-only while billing
   * is off.
   */
  async assertProjectWritable(db: Tx, projectId: string): Promise<void> {
    if (!this.enabled) return;
    const project = await db.project.findUnique({
      where: { id: projectId },
      select: { readOnlySince: true },
    });
    if (project && this.isReadOnly(project)) {
      throw new ForbiddenException(WORLD_READ_ONLY_MESSAGE);
    }
  }

  /**
   * Whether the owner's plan made the world read-only, the rule
   * assertProjectWritable applies. Nothing is read-only while billing is off.
   */
  isReadOnly(project: { readOnlySince: Date | null }): boolean {
    return this.enabled && project.readOnlySince !== null;
  }

  /**
   * The account's image storage limit. Unlike other limits this one applies
   * while billing is off: storage costs money whatever the plan, so with
   * billing off an account gets the FREE allowance unless an admin gave it
   * a complimentary plan, which gives that plan's allowance either way. An
   * admin override replaces the allowance on any plan, complimentary ones
   * included: it is the narrower, deliberate setting for one account. TEAM
   * storage is per seat. Add-on storage counts while billing is on and the
   * account pays for a plan, including while a comp applies.
   */
  async imageStorageLimit(
    userId: string,
    db: Tx = this.prisma,
  ): Promise<Pick<ImageStorageUsage, "limitBytes" | "source">> {
    const user = await db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { imageStorageOverrideBytes: true },
    });
    if (user.imageStorageOverrideBytes !== null) {
      return {
        limitBytes: Number(user.imageStorageOverrideBytes),
        source: "override",
      };
    }
    const account = await this.accountPlan(userId, db);
    const counts = this.enabled || account.source === "complimentary";
    const plan: Plan = counts ? account.plan : "FREE";
    const seats = counts ? account.seats : 1;
    const sub = account.subscription;
    const addons =
      this.enabled && sub && grantedPlan(sub) !== "FREE"
        ? Number(sub.addonStorageBytes)
        : 0;
    return {
      limitBytes: PLAN_LIMITS[plan].maxImageStorageBytes * seats + addons,
      source: "plan",
    };
  }

  /**
   * Bytes of every image in projects the user owns plus the user's account
   * images (such as avatars). Images waiting for the sweep count until they
   * are deleted. Only the uploaded originals count: the resized variants
   * the API generates (image_variants) are its own overhead, not the user's
   * upload, so they are left out.
   */
  async imageStorageUsed(
    userId: string,
    db: Tx = this.prisma,
  ): Promise<number> {
    const [row] = await db.$queryRaw<{ used: bigint | null }[]>`
      SELECT SUM(i."byteSize")::bigint AS "used"
      FROM "images" i
      LEFT JOIN "projects" p ON p."id" = i."projectId"
      WHERE p."ownerId" = ${userId} OR i."accountOwnerId" = ${userId}
    `;
    return Number(row?.used ?? 0);
  }

  async imageStorage(userId: string): Promise<ImageStorageUsage> {
    const [usedBytes, limit] = await Promise.all([
      this.imageStorageUsed(userId),
      this.imageStorageLimit(userId),
    ]);
    return { usedBytes, ...limit };
  }

  /**
   * Refuses an upload that would take the owner past their image storage.
   * Call inside the transaction that inserts the image row: it takes the
   * owner's storage lock first, so concurrent uploads for one account are
   * checked one after another and cannot overshoot together.
   */
  async reserveImageStorage(
    tx: Tx,
    ownerId: string,
    bytes: number,
  ): Promise<void> {
    const key = `image-storage:${ownerId}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
    const usedBytes = await this.imageStorageUsed(ownerId, tx);
    const { limitBytes, source } = await this.imageStorageLimit(ownerId, tx);
    if (usedBytes + bytes <= limitBytes) return;
    throw new PayloadTooLargeException(
      `Image storage is full: ${formatBytes(usedBytes)} of ${formatBytes(limitBytes)} used, and this image is ${formatBytes(bytes)}. ` +
        (await this.moreStorageHint(ownerId, source)) +
        " Images you remove keep counting while your history can restore them.",
    );
  }

  private async moreStorageHint(
    userId: string,
    source: ImageStorageUsage["source"],
  ): Promise<string> {
    if (source === "override") {
      return "Contact support to change your storage limit.";
    }
    const account = await this.accountPlan(userId);
    if (account.source === "complimentary") {
      return "Contact support for more storage on your complimentary plan.";
    }
    if (!this.enabled) {
      return "Plans with more storage are not available yet.";
    }
    const block = PLAN_LIMITS[account.plan].addonBlockBytes;
    return block === null
      ? `Upgrade to Pro for ${formatBytes(PLAN_LIMITS.PRO.maxImageStorageBytes)} of storage.`
      : `Add storage in ${formatBytes(block)} blocks.`;
  }

  /**
   * The Authors/GMs and players the owner's plan allows, and how many there
   * are. A seat is a person: the owner takes the first, and each Author/GM
   * across all of the owner's worlds, counted once however many worlds they
   * help with, takes one more. Players count per world. Members who joined
   * while billing was off are grandfathered and don't count. While billing
   * is off no limit applies, like every limit but image storage.
   *
   * To check a change against it, call inside the change's transaction after
   * lockAccount(tx, ownerId), so two invites can't both take the last place.
   */
  async memberAllowance(
    db: Tx,
    ownerId: string,
    projectId: string,
  ): Promise<MemberAllowance> {
    const now = this.clock.now();
    const [account, authors, players, invites] = await Promise.all([
      this.accountPlan(ownerId, db),
      db.worldMember.findMany({
        where: {
          role: "AUTHOR",
          status: "ACTIVE",
          grandfathered: false,
          project: { ownerId },
        },
        select: { userId: true },
        distinct: ["userId"],
      }),
      db.worldMember.count({
        where: {
          projectId,
          role: "PLAYER",
          status: "ACTIVE",
          grandfathered: false,
        },
      }),
      db.worldInvite.findMany({
        where: {
          projectId,
          role: "PLAYER",
          revokedAt: null,
          expiresAt: { gt: now },
        },
        select: { maxUses: true, uses: true },
      }),
    ]);
    const held = invites.reduce(
      (sum, invite) => sum + Math.max(0, invite.maxUses - invite.uses),
      0,
    );
    const plan = account.plan;
    const limits = PLAN_LIMITS[plan];
    const includesAuthors =
      TEAM_PLAN_AVAILABLE && (!this.enabled || limits.includesAuthors);
    return {
      billingEnabled: this.enabled,
      plan,
      teamPlanAvailable: TEAM_PLAN_AVAILABLE,
      includesAuthors,
      authorSeats: {
        used: authors.length,
        total: !includesAuthors ? 0 : !this.enabled ? null : account.seats - 1,
      },
      players: {
        used: players,
        held,
        limit: this.enabled
          ? limits.playersPerWorldPerSeat * account.seats
          : null,
      },
    };
  }

  /** Summary for the account UI. */
  async summary(userId: string) {
    const [account, imageStorage] = await Promise.all([
      this.accountPlan(userId),
      this.imageStorage(userId),
    ]);
    const plan = account.plan;
    const effective = this.enabled ? plan : UNGATED_PLAN;
    const complimentary =
      account.source === "complimentary" && account.complimentary
        ? {
            plan: account.complimentary.plan,
            seats: account.complimentary.seats,
            endsAt: account.complimentary.endsAt,
          }
        : null;
    return {
      billingEnabled: this.enabled,
      plan,
      planSource: account.source,
      complimentary,
      effectivePlan: effective,
      features: PLAN_FEATURES[effective],
      limits: PLAN_LIMITS[effective],
      // What the subscribed plan will allow once billing is switched on, so
      // the UI can warn users while they are still ungated.
      planLimits: PLAN_LIMITS[plan],
      // Enforced whether or not billing is on; see imageStorageLimit().
      imageStorage,
    };
  }
}
