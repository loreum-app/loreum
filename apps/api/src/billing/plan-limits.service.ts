import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
} from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";
import type { Subscription, WorldKind } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import { AccessChanges } from "../collab/access-changes";
import { Clock } from "../common/clock";
import { AppConfig } from "../config/app.config";
import type { OutgoingMessage } from "../mail/outbound-mail";
import { PrismaService } from "../prisma/prisma.service";
import { roleLabel } from "../members/member-labels";
import { PLAN_LIMIT_REASON } from "../world-access/world-viewer";
import { PLAN_LIMITS } from "./entitlements.service";
import { HistoryNotices } from "./history-notices";
import { activeComplimentaryWhere, readAccountPlan } from "./account-plan";
import { StripePrices } from "./stripe-prices";
import { DAY_MS, longDate, NOTICE_DAYS, noticeLeftMs } from "./notice-period";
import {
  isOverLimit,
  type MemberLimitGroup,
  type MemberLimits,
  type MemberLimitWorld,
  readMemberLimits,
  stayingKeys,
} from "./member-limits";

/** Days between the owner's moves of their one editable world. */
const KEPT_WORLD_DAYS = 30;
/**
 * How long after a notice opened the hourly check still sends its email when
 * no try of it is recorded. Not at once: the email may be on its way.
 */
const RESEND_AFTER_MS = 30 * 60_000;
const RESEND_WITHIN_MS = 7 * DAY_MS;

/** An account with more worlds than its plan allows, as the account page shows it. */
export interface OverLimitNotice {
  since: Date;
  /** When the worlds past the limit become (or became) read-only. */
  readOnlyAfter: Date;
  /** How many worlds created after billing started the plan allows. */
  maxProjects: number;
  /** The world the owner chose to keep editing, if any. */
  keptProjectId: string | null;
  /** When the owner can choose another world; null while they can now. */
  nextChoiceAt: Date | null;
  /** The worlds the limit applies to, most recently changed first. */
  worlds: { id: string; name: string; slug: string; readOnly: boolean }[];
}

/**
 * An account whose plan no longer covers all its Authors/GMs, or all the
 * players of one of its worlds, as the account page shows it.
 */
export interface MemberLimitNotice {
  since: Date;
  /** When the members past the limits become (or became) read-only. */
  readOnlyAfter: Date;
  /** Set when the account has more Authors/GMs than its plan's seats. */
  authors: (MemberLimitCount & { worlds: MemberLimitWorld[] }) | null;
  /** The worlds that have more players than the plan allows. */
  worlds: (MemberLimitWorld & MemberLimitCount)[];
}

export interface MemberLimitCount {
  limit: number;
  /** Members the limit counts, read-only ones included. */
  count: number;
  /** For Authors/GMs, the kinds of world they are in, to name the role. */
  kinds: WorldKind[];
}

/** One world's members under an open member notice, for its Members page. */
export interface WorldMemberLimits {
  since: Date;
  readOnlyAfter: Date;
  authors: MemberLimitCount | null;
  players: MemberLimitCount | null;
  /** Members of a group past its limit: whether the owner kept them, and whether they stay active. */
  members: Map<string, { kept: boolean; staysActive: boolean }>;
}

/** The new worlds a plan allows and those that count against it. */
export interface WorldAllowance {
  limit: number;
  /** Worlds the account owns that were made after billing started. */
  used: number;
}

/**
 * Applies a plan's world limit to an account that has more worlds than the
 * plan allows, which happens when a paid plan ends. Grandfathered worlds,
 * created while billing was off, never count and are never touched.
 *
 * The account is told (by email and on its account page) and has
 * NOTICE_DAYS to choose which world stays editable; after that
 * the other worlds are made read-only, or the most recently changed one is
 * kept when the owner has not chosen. Nothing is deleted. Once the account
 * is within its limit again, by upgrading or deleting worlds, the notice
 * ends and every world is editable. A plan that ends again soon after gets
 * only the days that were left of it (see noticeLeftMs).
 *
 * The limit is the account's plan's (see readAccountPlan), so an active
 * complimentary plan counts like a paid one.
 *
 * reconcile() is the one place these transitions happen. The webhook calls
 * it when a subscription changes, ComplimentaryPlansService when an admin
 * grants or ends a complimentary plan and when one reaches its end date,
 * ProjectsService when a world is deleted, and the hourly plan-limits job
 * for every account that may be past its deadline, so the read-only switch
 * never depends on a request arriving. Inert while billing is off.
 */
@Injectable()
export class PlanLimitsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(PlanLimitsService.name);

  constructor(
    private prisma: PrismaService,
    private config: AppConfig,
    private clock: Clock,
    private events: EventEmitter2,
    private accessChanges: AccessChanges,
    private prices: StripePrices,
    private history: HistoryNotices,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.config.billing.enabled) return;
    if ((await this.prisma.billingStart.count()) > 0) {
      void this.prices.alertIfWrong();
      return;
    }
    await this.prices.assertReadyToStart();
    await this.assertPlansArePaid();
    await this.recordBillingStart();
  }

  /**
   * Refuses to start billing while a subscription row grants a paid plan
   * that nobody pays for: one without a Stripe subscription, which no event
   * from Stripe would ever end. An account whose complimentary plan covers
   * that plan may have one.
   */
  private async assertPlansArePaid(): Promise<void> {
    const rows = await this.prisma.subscription.findMany({
      where: {
        plan: { not: "FREE" },
        status: { not: "CANCELED" },
        externalSubscriptionId: null,
      },
      select: { userId: true },
      orderBy: { userId: "asc" },
    });
    const unpaid: string[] = [];
    for (const { userId } of rows) {
      const account = await readAccountPlan(
        this.prisma,
        userId,
        this.clock.now(),
      );
      if (account.source === "paid") unpaid.push(userId);
    }
    if (unpaid.length === 0) return;
    throw new Error(
      `Billing can't start: ${unpaid.length === 1 ? "1 account has" : `${unpaid.length} accounts have`} a paid plan without a Stripe subscription: ${unpaid.join(", ")}. ` +
        "Set their plan to FREE in the subscriptions table, and give a complimentary plan to those who should keep one.",
    );
  }

  /**
   * Records the moment billing first starts and grandfathers every world
   * and player that exists then. Does nothing once billing has started before.
   *
   * Every API process with billing on runs this before it serves requests,
   * so the first one to insert the row knows that no process has yet created
   * a world with billing on: every world that exists was made while billing
   * was off, whatever its flag says. That covers worlds a release without
   * the grandfathered column created during the billing migration's deploy
   * window, which got the column's default of false. A second process that
   * starts at the same moment waits for the first one's insert and then
   * finds the row.
   */
  async recordBillingStart(): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const started = await tx.$queryRaw<{ id: number }[]>`
        INSERT INTO "billing_start" ("id", "startedAt")
        VALUES (1, CURRENT_TIMESTAMP)
        ON CONFLICT ("id") DO NOTHING
        RETURNING "id"
      `;
      if (started.length === 0) return;
      const { count } = await tx.project.updateMany({
        where: { grandfathered: false },
        data: { grandfathered: true },
      });
      // Players who joined while billing was off are grandfathered the same
      // way, including any a release without the column added. Authors/GMs
      // are left as they are: those who joined on a complimentary Team plan
      // took one of its seats, and keep counting against the plan.
      const players = await tx.worldMember.updateMany({
        where: { grandfathered: false, role: "PLAYER" },
        data: { grandfathered: true },
      });
      this.logger.log(
        `Billing started; marked ${count} more world${count === 1 ? "" : "s"} and ${players.count} player${players.count === 1 ? "" : "s"} from while it was off as grandfathered`,
      );
    });
  }

  /**
   * Refuses a new world past the owner's plan limit. Call inside the
   * transaction that creates the world: it takes the account's billing lock
   * and counts under it, so concurrent creates are checked one after another
   * and cannot pass the limit together. Grandfathered worlds never count.
   * Does nothing while billing is off.
   */
  async assertRoomForWorld(tx: Tx, userId: string): Promise<void> {
    if (!this.config.billing.enabled) return;
    await lockAccount(tx, userId);
    const { plan } = await readAccountPlan(tx, userId, this.clock.now());
    const limit = PLAN_LIMITS[plan].maxProjects;
    if (limit === null) return;
    const count = await tx.project.count({
      where: { ownerId: userId, grandfathered: false },
    });
    if (count >= limit) {
      throw new ForbiddenException(
        `Your plan allows ${limit} project${limit === 1 ? "" : "s"}. Upgrade to create more.`,
      );
    }
  }

  /**
   * How many new worlds the account's plan allows and how many count against
   * it, by the rule assertRoomForWorld applies, so the new-world page can
   * offer a plan before the API would refuse. Null while billing is off and
   * on a plan without a world limit.
   */
  async worldAllowance(userId: string): Promise<WorldAllowance | null> {
    if (!this.config.billing.enabled) return null;
    const { plan } = await readAccountPlan(
      this.prisma,
      userId,
      this.clock.now(),
    );
    const limit = PLAN_LIMITS[plan].maxProjects;
    if (limit === null) return null;
    const used = await this.prisma.project.count({
      where: { ownerId: userId, grandfathered: false },
    });
    return { limit, used };
  }

  /**
   * Brings one account's notices, read-only worlds, read-only members, and
   * change history up to date with its plan.
   */
  async reconcile(userId: string): Promise<void> {
    await this.reconcileAccount(userId);
  }

  /** reconcile; whether the owner was emailed about their change history. */
  private async reconcileAccount(userId: string): Promise<boolean> {
    if (!this.config.billing.enabled) return false;
    const now = this.clock.now();
    const { opened, openedMembers, losesHistory } =
      await this.prisma.$transaction(async (tx) => ({
        opened: await this.settle(tx, userId, now),
        openedMembers: await this.settleMembers(tx, userId),
        losesHistory: await this.history.settle(tx, userId, now),
      }));
    await this.accessChanges.publish({ ownerId: userId });
    if (opened) await this.sendNotice(userId, opened);
    if (openedMembers) await this.sendMembersNotice(userId, openedMembers);
    if (losesHistory) await this.history.notify(userId);
    return losesHistory;
  }

  /**
   * Sends the emails of the account's open notices that have no recorded
   * try: the process stopped between opening the notice and queueing the
   * email, or the owner's address wasn't verified yet.
   */
  private async sendUnsentNotices(userId: string): Promise<void> {
    const now = this.clock.now().getTime();
    const unsent = async (
      kind: OutgoingMessage["kind"],
      since: Date,
      periodKey: string,
    ) => {
      const age = now - since.getTime();
      if (age < RESEND_AFTER_MS || age > RESEND_WITHIN_MS) return false;
      const tried = await this.prisma.outboundEmail.count({
        where: { kind, periodKey },
      });
      return tried === 0;
    };
    const worlds = await this.notice(userId);
    if (
      worlds &&
      (await unsent(
        "PLAN_LIMIT_NOTICE",
        worlds.since,
        worldsNoticeKey(userId, worlds.since),
      ))
    ) {
      await this.sendNotice(userId, {
        since: worlds.since,
        readOnlyAfter: worlds.readOnlyAfter,
        worlds: worlds.worlds.length,
        limit: worlds.maxProjects,
      });
    }
    const members = await this.membersNotice(userId);
    if (
      members &&
      (await unsent(
        "MEMBER_LIMIT_NOTICE",
        members.since,
        membersNoticeKey(userId, members.since),
      ))
    ) {
      await this.sendMembersNotice(userId, members);
    }
  }

  /**
   * Applies the member limits in the caller's transaction, for a change to
   * an owner's members that frees a seat or a place: a member who was made
   * read-only becomes active in the same transaction, before anyone else
   * can take it. Returns the notice when this call opened it; pass it to
   * sendMembersNotice after commit. Does nothing while billing is off.
   */
  async settleMembers(
    tx: Tx,
    ownerId: string,
  ): Promise<OpenedMemberNotice | null> {
    if (!this.config.billing.enabled) return null;
    const now = this.clock.now();
    await lockAccount(tx, ownerId);
    const account = await readAccountPlan(tx, ownerId, now);
    const limits = await readMemberLimits(tx, ownerId, account);
    const subscription = account.subscription;
    const current: MemberCaps = {
      authors: limits.authors.limit,
      players: limits.playerLimit,
    };

    if (!memberGroups(limits).some(isOverLimit)) {
      if (subscription?.membersOverLimitSince != null) {
        await tx.subscription.update({
          where: { userId: ownerId },
          data: {
            membersOverLimitSince: null,
            membersOverLimitEndedAt: now,
            membersEnforcedAuthorLimit: null,
            membersEnforcedPlayerLimit: null,
          },
        });
      }
      await this.applyMemberCaps(tx, ownerId, limits, null);
      // A later notice starts without the choices made for this one.
      await tx.worldMember.updateMany({
        where: { project: { ownerId }, keptOverLimit: true },
        data: { keptOverLimit: false },
      });
      return null;
    }

    const open = subscription?.membersOverLimitSince != null;
    // A notice opened before notices recorded their limits announced the
    // limits in force now.
    const announced: MemberCaps | null = open
      ? {
          authors: subscription.membersNoticeAuthorLimit ?? current.authors,
          players: subscription.membersNoticePlayerLimit ?? current.players,
        }
      : null;
    const deadlinePassed =
      open &&
      subscription.membersReadOnlyAfter !== null &&
      now >= subscription.membersReadOnlyAfter;
    let enforced: MemberCaps | null =
      subscription?.membersEnforcedAuthorLimit != null &&
      subscription.membersEnforcedPlayerLimit != null
        ? {
            authors: subscription.membersEnforcedAuthorLimit,
            players: subscription.membersEnforcedPlayerLimit,
          }
        : null;

    if (
      !announced ||
      current.authors < announced.authors ||
      current.players < announced.players
    ) {
      // A cut no notice announced: it gets its own notice period. The
      // limits whose deadline passed stay in force meanwhile, so members
      // already read-only stay so and the newly affected stay active.
      if (announced && deadlinePassed) enforced = announced;
      const earlier = announced ? null : earlierMemberNotice(subscription, now);
      // The earlier notice goes on if it announced these limits or lower.
      const resumed =
        earlier &&
        current.authors >= earlier.caps.authors &&
        current.players >= earlier.caps.players
          ? earlier
          : null;
      const readOnlyAfter = new Date(
        now.getTime() + (resumed?.leftMs ?? NOTICE_DAYS * DAY_MS),
      );
      const notice = {
        membersOverLimitSince: now,
        membersReadOnlyAfter: readOnlyAfter,
        membersOverLimitEndedAt: null,
        membersNoticeAuthorLimit: resumed?.caps.authors ?? current.authors,
        membersNoticePlayerLimit: resumed?.caps.players ?? current.players,
        membersEnforcedAuthorLimit: enforced?.authors ?? null,
        membersEnforcedPlayerLimit: enforced?.players ?? null,
      };
      await tx.subscription.upsert({
        where: { userId: ownerId },
        create: { userId: ownerId, plan: "FREE", status: "ACTIVE", ...notice },
        update: notice,
      });
      await this.applyMemberCaps(
        tx,
        ownerId,
        limits,
        now >= readOnlyAfter ? current : enforced,
      );
      const counts = overLimitCounts(limits);
      return {
        since: now,
        readOnlyAfter,
        // The email names only what this notice newly cuts.
        authors:
          !announced || current.authors < announced.authors
            ? counts.authors
            : null,
        worlds:
          !announced || current.players < announced.players
            ? counts.worlds
            : [],
      };
    }

    // The limits are those announced, or higher after an upgrade that
    // still leaves the account over. The notice keeps the lowest limits it
    // announced, so going back down to them later is no new cut and can't
    // move the deadline. Limits in force follow an upgrade up.
    if (enforced) {
      enforced = {
        authors: Math.max(enforced.authors, current.authors),
        players: Math.max(enforced.players, current.players),
      };
    }
    await tx.subscription.update({
      where: { userId: ownerId },
      data: {
        membersNoticeAuthorLimit: announced.authors,
        membersNoticePlayerLimit: announced.players,
        membersEnforcedAuthorLimit: enforced?.authors ?? null,
        membersEnforcedPlayerLimit: enforced?.players ?? null,
      },
    });
    await this.applyMemberCaps(
      tx,
      ownerId,
      limits,
      deadlinePassed ? current : enforced,
    );
    return null;
  }

  /**
   * Makes the members past `caps` read-only and the others active, by
   * stayingKeys. With no caps every member the plan made read-only is
   * active again.
   */
  private async applyMemberCaps(
    tx: Tx,
    ownerId: string,
    limits: MemberLimits,
    caps: MemberCaps | null,
  ): Promise<void> {
    if (!caps) {
      await tx.worldMember.updateMany({
        where: {
          project: { ownerId },
          status: "READ_ONLY",
          statusReason: PLAN_LIMIT_REASON,
        },
        data: { status: "ACTIVE", statusReason: null },
      });
      return;
    }
    const readOnly: string[] = [];
    const active: string[] = [];
    const groups = [
      { ...limits.authors, limit: caps.authors },
      ...limits.players.map(({ group }) => ({ ...group, limit: caps.players })),
    ];
    for (const group of groups) {
      const staying = stayingKeys(group);
      for (const entry of group.entries) {
        (staying.has(entry.key) ? active : readOnly).push(...entry.memberIds);
      }
    }
    await tx.worldMember.updateMany({
      where: { id: { in: readOnly }, status: "ACTIVE" },
      data: { status: "READ_ONLY", statusReason: PLAN_LIMIT_REASON },
    });
    await tx.worldMember.updateMany({
      where: {
        id: { in: active },
        status: "READ_ONLY",
        statusReason: PLAN_LIMIT_REASON,
      },
      data: { status: "ACTIVE", statusReason: null },
    });
  }

  /**
   * Reconciles every account that may be over a limit: those with a
   * subscription row or a complimentary plan, accounts without either (on
   * Free) that own more counted worlds than Free allows, owners of worlds
   * with members, and those whose change history has a date (see
   * HistoryNotices). Run hourly by the plan-limits maintenance job. Returns
   * how many accounts it checked.
   */
  async reconcileAll(): Promise<number> {
    if (!this.config.billing.enabled) return 0;
    const subscribed = await this.prisma.subscription.findMany({
      select: { userId: true },
    });
    const complimentary = await this.prisma.complimentaryPlan.findMany({
      where: activeComplimentaryWhere(this.clock.now()),
      select: { userId: true },
    });
    const freeLimit = PLAN_LIMITS.FREE.maxProjects;
    const unsubscribed =
      freeLimit === null
        ? []
        : await this.prisma.project.groupBy({
            by: ["ownerId"],
            where: {
              grandfathered: false,
              owner: { subscription: { is: null } },
            },
            having: { ownerId: { _count: { gt: freeLimit } } },
          });
    const withMembers = await this.prisma.project.findMany({
      where: { members: { some: { status: { not: "REMOVED" } } } },
      select: { ownerId: true },
      distinct: ["ownerId"],
    });
    const accounts = [
      ...new Set([
        ...subscribed.map(({ userId }) => userId),
        ...complimentary.map(({ userId }) => userId),
        ...unsubscribed.map(({ ownerId }) => ownerId),
        ...withMembers.map(({ ownerId }) => ownerId),
        ...(await this.history.accountsToCheck()),
      ]),
    ];
    for (const userId of accounts) {
      try {
        const toldOfHistory = await this.reconcileAccount(userId);
        await this.sendUnsentNotices(userId);
        // Sent now if an earlier one never was.
        if (!toldOfHistory) await this.history.notify(userId);
      } catch (error) {
        // One account's failure must not hold back the others; the next
        // run tries it again.
        this.logger.error(
          `Could not apply the plan limit to account ${userId}: ${(error as Error).message}`,
        );
      }
    }
    return accounts.length;
  }

  /**
   * Chooses the world that stays editable while the account is over its
   * limit. After the deadline the choice applies at once. The owner can then
   * move their one editable world, once in KEPT_WORLD_DAYS, so that they
   * can't edit all their worlds in turn.
   */
  async keepWorld(userId: string, projectId: string): Promise<void> {
    if (!this.config.billing.enabled) {
      throw new NotFoundException("Billing is not enabled.");
    }
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      await lockAccount(tx, userId);
      const subscription = await tx.subscription.findUnique({
        where: { userId },
        select: {
          overLimitSince: true,
          readOnlyAfter: true,
          keptProjectId: true,
          keptWorldChangedAt: true,
        },
      });
      if (!subscription?.overLimitSince) {
        throw new ConflictException(
          "Your plan covers all your worlds, so there is no world to choose.",
        );
      }
      const project = await tx.project.findFirst({
        where: { id: projectId, ownerId: userId },
        select: { grandfathered: true },
      });
      if (!project) throw new NotFoundException("Project not found");
      if (project.grandfathered) {
        throw new BadRequestException(
          "This world was created before billing started and stays editable on every plan; choose one of your other worlds.",
        );
      }
      const moves =
        subscription.keptProjectId !== null &&
        subscription.keptProjectId !== projectId &&
        subscription.readOnlyAfter !== null &&
        now >= subscription.readOnlyAfter;
      const nextChoiceAt = nextWorldChoiceAt(subscription, now);
      if (moves && nextChoiceAt) {
        throw new ConflictException(
          `You can choose another world on ${longDate(nextChoiceAt)}.`,
        );
      }
      await tx.subscription.update({
        where: { userId },
        data: {
          keptProjectId: projectId,
          ...(moves && { keptWorldChangedAt: now }),
        },
      });
      await this.settle(tx, userId, now);
    });
    await this.accessChanges.publish({ ownerId: userId });
  }

  /**
   * Chooses whether a member stays active while the account has more
   * members than its plan allows. Keeping an Author/GM keeps the person in
   * every one of the owner's worlds, since their seat is one. The owner
   * can keep at most as many as the limit; after the deadline the choice
   * applies at once.
   */
  async keepMember(
    ownerId: string,
    projectId: string,
    memberId: string,
    kept: boolean,
  ): Promise<void> {
    if (!this.config.billing.enabled) {
      throw new NotFoundException("Billing is not enabled.");
    }
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      await lockAccount(tx, ownerId);
      const member = await tx.worldMember.findFirst({
        where: {
          id: memberId,
          projectId,
          project: { ownerId },
          status: { not: "REMOVED" },
        },
        select: {
          id: true,
          userId: true,
          role: true,
          project: { select: { name: true, kind: true } },
        },
      });
      if (!member) throw new NotFoundException("Member not found");
      const account = await readAccountPlan(tx, ownerId, now);
      if (account.subscription?.membersOverLimitSince == null) {
        throw new ConflictException(
          "Your plan covers everyone in your worlds, so there is no one to choose.",
        );
      }
      const limits = await readMemberLimits(tx, ownerId, account);
      const { kind, name } = member.project;
      const isAuthor = member.role === "AUTHOR";
      const group = isAuthor
        ? limits.authors
        : limits.players.find((p) => p.world.id === projectId)?.group;
      const label = `${roleLabel(kind, member.role)}s`;
      if (!group || !isOverLimit(group)) {
        throw new ConflictException(
          isAuthor
            ? `Your plan has a seat for each of your ${label}, so they all stay active.`
            : `${name} has room for all its ${label.toLowerCase()}, so they all stay active.`,
        );
      }
      const key = isAuthor ? member.userId : member.id;
      if (kept) {
        const others = group.entries.filter(
          (entry) => entry.kept && entry.key !== key,
        ).length;
        if (others >= group.limit) {
          throw new ConflictException(
            group.limit === 0
              ? `Your plan has no ${roleLabel(kind, "AUTHOR")} seats, so none can stay active. The Team plan adds seats.`
              : `You can keep ${group.limit} ${group.limit === 1 ? roleLabel(kind, member.role) : label}${isAuthor ? "" : ` in ${name}`} active. Stop keeping someone else first.`,
          );
        }
      }
      await tx.worldMember.updateMany({
        where: isAuthor
          ? {
              userId: member.userId,
              role: "AUTHOR",
              status: { not: "REMOVED" },
              project: { ownerId },
            }
          : { id: member.id },
        data: { keptOverLimit: kept },
      });
      await this.settleMembers(tx, ownerId);
    });
    await this.accessChanges.publish({ ownerId });
  }

  /** The account's open member notice, or null when its plan covers its members. */
  async membersNotice(ownerId: string): Promise<MemberLimitNotice | null> {
    const state = await this.memberLimitState(ownerId);
    if (!state) return null;
    return {
      since: state.since,
      readOnlyAfter: state.readOnlyAfter,
      ...overLimitCounts(state.limits),
    };
  }

  /**
   * One world's members under an open member notice: the counts of the
   * groups past their limit, and for each of their members whether the
   * owner kept them and whether they stay active. Null when no notice is
   * open.
   */
  async worldMemberLimits(
    ownerId: string,
    projectId: string,
  ): Promise<WorldMemberLimits | null> {
    const state = await this.memberLimitState(ownerId);
    if (!state) return null;
    const { limits } = state;
    const members = new Map<string, { kept: boolean; staysActive: boolean }>();
    const describe = (
      group: MemberLimitGroup,
      inWorld: (id: string) => boolean,
    ) => {
      if (!isOverLimit(group)) return;
      const staying = stayingKeys(group);
      for (const entry of group.entries) {
        for (const id of entry.memberIds.filter(inWorld)) {
          members.set(id, {
            kept: entry.kept,
            staysActive: staying.has(entry.key),
          });
        }
      }
    };
    const worldPlayers = limits.players.find((p) => p.world.id === projectId);
    const worldMemberIds = new Set(
      (
        await this.prisma.worldMember.findMany({
          where: { projectId, role: "AUTHOR" },
          select: { id: true },
        })
      ).map(({ id }) => id),
    );
    describe(limits.authors, (id) => worldMemberIds.has(id));
    if (worldPlayers) describe(worldPlayers.group, () => true);
    return {
      since: state.since,
      readOnlyAfter: state.readOnlyAfter,
      authors: isOverLimit(limits.authors) ? authorCount(limits) : null,
      players:
        worldPlayers && isOverLimit(worldPlayers.group)
          ? {
              limit: worldPlayers.group.limit,
              count: worldPlayers.group.entries.length,
              kinds: [worldPlayers.world.kind],
            }
          : null,
      members,
    };
  }

  private async memberLimitState(ownerId: string) {
    if (!this.config.billing.enabled) return null;
    const account = await readAccountPlan(
      this.prisma,
      ownerId,
      this.clock.now(),
    );
    const subscription = account.subscription;
    if (
      !subscription?.membersOverLimitSince ||
      !subscription.membersReadOnlyAfter
    ) {
      return null;
    }
    return {
      since: subscription.membersOverLimitSince,
      readOnlyAfter: subscription.membersReadOnlyAfter,
      limits: await readMemberLimits(this.prisma, ownerId, account),
    };
  }

  /** The account's open notice, or null when it is within its limit. */
  async notice(userId: string): Promise<OverLimitNotice | null> {
    if (!this.config.billing.enabled) return null;
    const now = this.clock.now();
    const { plan, subscription } = await readAccountPlan(
      this.prisma,
      userId,
      now,
    );
    if (!subscription?.overLimitSince || !subscription.readOnlyAfter) {
      return null;
    }
    const worlds = await this.prisma.project.findMany({
      where: { ownerId: userId, grandfathered: false },
      select: { id: true, name: true, slug: true, readOnlySince: true },
      orderBy: { updatedAt: "desc" },
    });
    return {
      since: subscription.overLimitSince,
      readOnlyAfter: subscription.readOnlyAfter,
      maxProjects: PLAN_LIMITS[plan].maxProjects ?? worlds.length,
      keptProjectId: subscription.keptProjectId,
      nextChoiceAt:
        now >= subscription.readOnlyAfter
          ? nextWorldChoiceAt(subscription, now)
          : null,
      worlds: worlds.map(({ readOnlySince, ...world }) => ({
        ...world,
        readOnly: readOnlySince !== null,
      })),
    };
  }

  /**
   * One account's transition at `now`, in the caller's transaction. Returns
   * the notice when this call opened it, so the caller can email the owner
   * after commit.
   */
  private async settle(
    tx: Tx,
    userId: string,
    now: Date,
  ): Promise<OpenedNotice | null> {
    await lockAccount(tx, userId);
    const { plan, subscription } = await readAccountPlan(tx, userId, now);
    const limit = PLAN_LIMITS[plan].maxProjects;
    const worlds = await tx.project.findMany({
      where: { ownerId: userId, grandfathered: false },
      select: { id: true },
      // The default kept world, when the owner has not chosen, is the one
      // changed most recently.
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    });

    if (limit === null || worlds.length <= limit) {
      if (subscription?.overLimitSince != null) {
        // The deadline and the kept world stay, for a plan that ends again
        // soon (see noticeLeftMs).
        await tx.subscription.update({
          where: { userId },
          data: { overLimitSince: null, overLimitEndedAt: now },
        });
      }
      await tx.project.updateMany({
        where: { ownerId: userId, readOnlySince: { not: null } },
        data: { readOnlySince: null },
      });
      return null;
    }

    let opened: OpenedNotice | null = null;
    let readOnlyAfter = subscription?.readOnlyAfter ?? null;
    let keptProjectId = subscription?.keptProjectId ?? null;
    if (subscription?.overLimitSince == null) {
      const leftMs = noticeLeftMs(
        readOnlyAfter,
        subscription?.overLimitEndedAt ?? null,
        now,
      );
      if (leftMs === null) keptProjectId = null;
      readOnlyAfter = new Date(
        now.getTime() + (leftMs ?? NOTICE_DAYS * DAY_MS),
      );
      const notice = {
        overLimitSince: now,
        readOnlyAfter,
        overLimitEndedAt: null,
        keptProjectId,
        ...(leftMs === null && { keptWorldChangedAt: null }),
      };
      await tx.subscription.upsert({
        where: { userId },
        create: { userId, plan: "FREE", status: "ACTIVE", ...notice },
        update: notice,
      });
      opened = { since: now, readOnlyAfter, worlds: worlds.length, limit };
    }

    if (readOnlyAfter !== null && now >= readOnlyAfter) {
      const chosen = worlds.find((world) => world.id === keptProjectId);
      const kept = [
        ...(chosen ? [chosen.id] : []),
        ...worlds.map((world) => world.id).filter((id) => id !== chosen?.id),
      ].slice(0, limit);
      if (keptProjectId !== kept[0]) {
        // The owner didn't choose this one, so they can move from it at once.
        await tx.subscription.update({
          where: { userId },
          data: { keptProjectId: kept[0], keptWorldChangedAt: null },
        });
      }
      await tx.project.updateMany({
        where: {
          ownerId: userId,
          grandfathered: false,
          id: { notIn: kept },
          readOnlySince: null,
        },
        data: { readOnlySince: now },
      });
      await tx.project.updateMany({
        where: { id: { in: kept }, readOnlySince: { not: null } },
        data: { readOnlySince: null },
      });
    }
    return opened;
  }

  private async sendNotice(userId: string, notice: OpenedNotice) {
    const key = worldsNoticeKey(userId, notice.since);
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, emailVerified: true },
    });
    // Mail goes only to an address the account proved it receives; the
    // account page shows the notice either way.
    if (!user?.emailVerified) return;
    const worlds = (count: number) =>
      count === 1 ? "1 world" : `${count} worlds`;
    const passed = notice.readOnlyAfter <= this.clock.now();
    const plan = `${this.config.webUrl}/account#plan`;
    this.events.emit("email.send", {
      kind: "PLAN_LIMIT_NOTICE",
      // One notice email per notice, however often it is reconciled.
      periodKey: key,
      idempotencyKey: key,
      to: [user.email],
      subject: "Choose the Loreum world you keep editing",
      text: [
        `Your Loreum plan now includes ${worlds(notice.limit)}, and you have ${worlds(notice.worlds)} created since billing started. Worlds you made before then are not affected.`,
        passed
          ? `Your other worlds are read-only now. Your account page shows which one you keep editing: ${plan}`
          : `Choose the world you want to keep editing by ${longDate(notice.readOnlyAfter)}: ${plan}`,
        `${passed ? "" : "After that date your other worlds become read-only. "}None of your worlds is deleted: you can still open and export every one, and upgrading to Pro makes them all editable again.`,
      ].join("\n\n"),
    } satisfies OutgoingMessage);
  }

  /** Emails the owner that the member notice opened. */
  async sendMembersNotice(
    ownerId: string,
    notice: OpenedMemberNotice,
  ): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: ownerId },
      select: { email: true, emailVerified: true },
    });
    // As with the world notice, mail goes only to a verified address; the
    // account page and the Members pages show the notice either way.
    if (!user?.emailVerified) return;
    const key = membersNoticeKey(ownerId, notice.since);
    const passed = notice.readOnlyAfter <= this.clock.now();
    const lines: string[] = [];
    if (notice.authors) {
      const label = authorsLabel(notice.authors.kinds);
      lines.push(
        notice.authors.limit === 0
          ? `Your Loreum plan doesn't include ${label}, and your worlds have ${notice.authors.count}.`
          : `Your Loreum plan has ${notice.authors.limit === 1 ? "1 seat" : `${notice.authors.limit} seats`} for ${label}, and your worlds have ${notice.authors.count}.`,
      );
    }
    for (const world of notice.worlds) {
      const players = `${roleLabel(world.kind, "PLAYER").toLowerCase()}s`;
      lines.push(
        `${world.name} has ${world.count} ${players}, and your plan allows ${world.limit}: ${this.config.webUrl}/projects/${world.slug}/members`,
      );
    }
    this.events.emit("email.send", {
      kind: "MEMBER_LIMIT_NOTICE",
      // One email per notice, however often it is reconciled.
      periodKey: key,
      idempotencyKey: key,
      to: [user.email],
      subject: "Choose who stays active in your Loreum worlds",
      text: [
        ...lines,
        ...(passed
          ? [
              "The people past your plan's limits are read-only now: they can still read the world, but they can't change it. No one is removed, and adding seats or upgrading your plan makes them active again.",
            ]
          : [
              `Choose who stays active by ${longDate(notice.readOnlyAfter)} on each world's Members page. Without a choice, the people who joined most recently become read-only first.`,
              "After that date the others become read-only: they can still read the world, but they can't change it. No one is removed, and adding seats or upgrading your plan makes them active again.",
            ]),
        `Your plan: ${this.config.webUrl}/account#plan`,
      ].join("\n\n"),
    } satisfies OutgoingMessage);
  }
}

/** Author/GM seats and players per world that a notice or a deadline applies. */
interface MemberCaps {
  authors: number;
  players: number;
}

/** What was left of the last member notice, and the limits it announced. */
function earlierMemberNotice(
  subscription: Subscription | null,
  now: Date,
): { leftMs: number; caps: MemberCaps } | null {
  if (
    subscription?.membersNoticeAuthorLimit == null ||
    subscription.membersNoticePlayerLimit == null
  ) {
    return null;
  }
  const leftMs = noticeLeftMs(
    subscription.membersReadOnlyAfter,
    subscription.membersOverLimitEndedAt,
    now,
  );
  return leftMs === null
    ? null
    : {
        leftMs,
        caps: {
          authors: subscription.membersNoticeAuthorLimit,
          players: subscription.membersNoticePlayerLimit,
        },
      };
}

/** When the owner can move their editable world again; null when they can now. */
function nextWorldChoiceAt(
  { keptWorldChangedAt }: Pick<Subscription, "keptWorldChangedAt">,
  now: Date,
): Date | null {
  if (!keptWorldChangedAt) return null;
  const next = new Date(
    keptWorldChangedAt.getTime() + KEPT_WORLD_DAYS * DAY_MS,
  );
  return now < next ? next : null;
}

/** The member notice as it opened, for its email. */
export type OpenedMemberNotice = MemberLimitNotice;

function memberGroups(limits: MemberLimits): MemberLimitGroup[] {
  return [limits.authors, ...limits.players.map(({ group }) => group)];
}

function authorCount(
  limits: MemberLimits,
): MemberLimitCount & { worlds: MemberLimitWorld[] } {
  return {
    limit: limits.authors.limit,
    count: limits.authors.entries.length,
    kinds: [...new Set(limits.authorWorlds.map((world) => world.kind))].sort(),
    worlds: limits.authorWorlds,
  };
}

function overLimitCounts(
  limits: MemberLimits,
): Pick<MemberLimitNotice, "authors" | "worlds"> {
  return {
    authors: isOverLimit(limits.authors) ? authorCount(limits) : null,
    worlds: limits.players
      .filter(({ group }) => isOverLimit(group))
      .map(({ world, group }) => ({
        ...world,
        limit: group.limit,
        count: group.entries.length,
        kinds: [world.kind],
      })),
  };
}

/** "Authors", "GMs", or "Authors, GMs, and Designers", by the kinds of world they're in. */
function authorsLabel(kinds: WorldKind[]): string {
  const labels = [...new Set(kinds.map((kind) => roleLabel(kind, "AUTHOR")))];
  return labels.length === 0
    ? "Authors"
    : authorList.format(labels.map((l) => `${l}s`));
}

const authorList = new Intl.ListFormat("en", { type: "conjunction" });

/** Name a notice's email, which is sent once per notice. */
function worldsNoticeKey(userId: string, since: Date): string {
  return `${userId}:${since.toISOString()}`;
}

function membersNoticeKey(ownerId: string, since: Date): string {
  return `${ownerId}:members:${since.toISOString()}`;
}

interface OpenedNotice {
  since: Date;
  readOnlyAfter: Date;
  worlds: number;
  limit: number;
}

/** Serializes billing changes to one account: webhooks, notices, and checkout. */
export async function lockAccount(tx: Tx, userId: string): Promise<void> {
  const key = `billing-account:${userId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
}
