import type { HistoryRetention, Plan } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import { higherPlan, PLAN_RANK } from "./account-plan";
import { DAY_MS, NOTICE_DAYS, noticeLeftMs } from "./notice-period";

/** The plan whose history everyone had while billing was off. */
const PLAN_BEFORE_BILLING: Plan = "TEAM";

/** When the history kept since before billing started can be deleted. */
function billingStartDeadline(startedAt: Date | null): Date | null {
  return startedAt && new Date(startedAt.getTime() + NOTICE_DAYS * DAY_MS);
}

async function billingStartedAt(db: Tx): Promise<Date | null> {
  const start = await db.billingStart.findUnique({ where: { id: 1 } });
  return start?.startedAt ?? null;
}

/**
 * The plan whose change history an account on `plan` keeps at `now`: an
 * earlier, higher plan's until the date HistoryNotices stored. Before it has
 * seen that a plan ended, or that billing started, the higher plan's still
 * applies, so nothing is deleted ahead of the notice.
 */
export async function readHistoryPlan(
  db: Tx,
  userId: string,
  plan: Plan,
  now: Date,
): Promise<Plan> {
  const row = await db.historyRetention.findUnique({ where: { userId } });
  if (row) {
    const held = row.until === null || now < row.until;
    return higherPlan(plan, held ? row.plan : (row.nextPlan ?? plan));
  }
  const deadline = billingStartDeadline(await billingStartedAt(db));
  return deadline && now < deadline ? PLAN_BEFORE_BILLING : plan;
}

export type RetentionState = Pick<
  HistoryRetention,
  "plan" | "nextPlan" | "until" | "announcedUntil" | "lastUntil" | "endedAt"
>;

/** A first row for an account; null when it needs none. */
async function firstState(
  tx: Tx,
  plan: Plan,
  now: Date,
): Promise<RetentionState | null> {
  const state = (kept: Plan): RetentionState => ({
    plan: kept,
    nextPlan: null,
    until: null,
    announcedUntil: null,
    lastUntil: null,
    endedAt: null,
  });
  const deadline = billingStartDeadline(await billingStartedAt(tx));
  if (deadline && now < deadline && plan !== PLAN_BEFORE_BILLING) {
    return { ...state(PLAN_BEFORE_BILLING), nextPlan: plan, until: deadline };
  }
  return plan === "FREE" ? null : state(plan);
}

/** The account's retention once its plan is `plan` at `now`. */
export function nextRetention(
  before: RetentionState,
  plan: Plan,
  now: Date,
): RetentionState {
  const state: RetentionState = {
    plan: before.plan,
    nextPlan: before.nextPlan,
    until: before.until,
    announcedUntil: before.announcedUntil,
    lastUntil: before.lastUntil,
    endedAt: before.endedAt,
  };
  if (state.until && now >= state.until) {
    state.plan = state.nextPlan ?? plan;
    state.lastUntil = state.until;
    state.endedAt = state.until;
    state.until = null;
  }
  if (PLAN_RANK[plan] >= PLAN_RANK[state.plan]) {
    if (state.until) {
      state.lastUntil = state.until;
      state.endedAt = now;
      state.until = null;
    } else if (
      PLAN_RANK[plan] > PLAN_RANK[state.plan] &&
      state.lastUntil &&
      state.endedAt &&
      state.endedAt >= state.lastUntil
    ) {
      // The last period ran out, and the plan covers the account from now.
      state.endedAt = now;
    }
    state.plan = plan;
    return state;
  }
  const announced = state.nextPlan;
  if (state.until) {
    if (announced && PLAN_RANK[plan] >= PLAN_RANK[announced]) return state;
    return { ...state, nextPlan: plan, until: daysFrom(now) };
  }
  // A plan that ended lately goes on with that notice, if its owner had one
  // and it announced this plan or a lower one.
  const leftMs =
    announced &&
    PLAN_RANK[plan] >= PLAN_RANK[announced] &&
    state.announcedUntil?.getTime() === state.lastUntil?.getTime()
      ? noticeLeftMs(state.lastUntil, state.endedAt, now)
      : null;
  return leftMs === null
    ? { ...state, nextPlan: plan, until: daysFrom(now) }
    : { ...state, until: new Date(now.getTime() + leftMs) };
}

function daysFrom(now: Date): Date {
  return new Date(now.getTime() + NOTICE_DAYS * DAY_MS);
}

/**
 * Saves what nextRetention gives for the account. Call holding the
 * account's lock. Null for an account that needs no row.
 */
export async function settleRetention(
  tx: Tx,
  userId: string,
  plan: Plan,
  now: Date,
): Promise<RetentionState | null> {
  const row = await tx.historyRetention.findUnique({ where: { userId } });
  if (!row) {
    const first = await firstState(tx, plan, now);
    if (first) await tx.historyRetention.create({ data: { userId, ...first } });
    return first;
  }
  const next = nextRetention(row, plan, now);
  await tx.historyRetention.update({ where: { userId }, data: next });
  return next;
}
