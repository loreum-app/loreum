import type { PaidPlan } from "@loreum/types";

/**
 * What each plan offers, as the pricing page and the new-world page show it.
 * Keep these in step with the API's PLAN_LIMITS in billing/entitlements.
 */

export type PlanKey = "FREE" | "PRO" | "TEAM";

export interface PlanFacts {
  key: PlanKey;
  name: string;
  price: string;
  period: string;
  /** The yearly price, shown under the monthly one. */
  yearly: string | null;
  description: string;
  features: string[];
}

export const PLANS: PlanFacts[] = [
  {
    key: "FREE",
    name: "Free",
    price: "$0",
    period: "forever",
    yearly: null,
    description:
      "Every worldbuilding feature for one world. Bring your own AI through MCP.",
    features: [
      "1 world",
      "All entity types (characters, locations, organizations, and custom)",
      "Image galleries and images in your text, with 250 MB of storage",
      "Knowledge graph with a visual editor",
      "Timeline with a Gantt chart and eras",
      "Lore wiki with categories and sub-articles",
      "Storyboard with your manuscript (plotlines, works, chapters, and scenes)",
      "Style guide (voice, tone, POV, pacing, and character voices)",
      "MCP server with read and write tools",
      "Connect Claude, Cursor, and other AI apps with OAuth",
      "Public wiki",
      "7 days of change history, and always your last 100 changes",
      "3 players per world",
    ],
  },
  {
    key: "PRO",
    name: "Pro",
    price: "$8",
    period: "/month",
    yearly: "or $80 a year, two months free",
    description: "Unlimited worlds and room for all your art.",
    features: [
      "Everything in Free, plus:",
      "Unlimited worlds",
      "10 GB of image storage",
      "More storage at $2 a month or $20 a year per 10 GB",
      "30 days of change history, and always your last 1,000 changes",
      "Up to 10 players per world for game masters and their tabletop groups",
    ],
  },
  {
    key: "TEAM",
    name: "Team",
    price: "$12",
    period: "/seat/month",
    yearly: "or $120 per seat a year, two months free",
    description: "For co-authors who build worlds together.",
    features: [
      "Everything in Pro, plus:",
      "Invite co-authors and co-GMs to edit your worlds with you",
      "Role-based permissions",
      "25 GB of image storage per seat, shared by the team",
      "More storage at $2 a month or $20 a year per 10 GB",
      "60 days of change history, and always your last 5,000 changes",
      "10 players per seat",
    ],
  },
];

/** Prices in dollars, before tax, as Stripe charges them. */
const PRO_DOLLARS = { month: 8, year: 80 } as const;
const TEAM_SEAT_DOLLARS = { month: 12, year: 120 } as const;
const STORAGE_BLOCK_DOLLARS = { month: 2, year: 20 } as const;
/** The most seats the API sells one account (MAX_TEAM_SEATS). */
export const MAX_TEAM_SEATS = 100;

/** What Team costs for a number of seats: "$36 a month". */
export function teamPrice(seats: number, interval: "month" | "year"): string {
  return `$${seats * TEAM_SEAT_DOLLARS[interval]} a ${interval}`;
}

/** What a paid plan costs with its seats and extra storage: "$38 a month". */
export function planPrice({ plan, interval, seats, blocks }: PaidPlan): string {
  const base =
    plan === "TEAM"
      ? seats * TEAM_SEAT_DOLLARS[interval]
      : PRO_DOLLARS[interval];
  return `$${base + blocks * STORAGE_BLOCK_DOLLARS[interval]} a ${interval}`;
}

/** The facts of one plan. */
export function planFacts(key: PlanKey): PlanFacts {
  const plan = PLANS.find((p) => p.key === key);
  if (!plan) throw new Error(`Unknown plan ${key}`);
  return plan;
}

/**
 * Who can join a world on each plan, shown where only Free and Pro are
 * offered, and whether Team can be bought.
 */
export function joiningNote(teamAvailable: boolean): string {
  return teamAvailable
    ? "Players can join worlds on every plan. Team, on the pricing page, gives co-authors and co-GMs a seat each."
    : "Players can join worlds on every plan. Team, which gives co-authors and co-GMs a seat each, isn't on sale yet.";
}

/** Sales tax note shown with prices. */
export const PRICES_TAX_NOTE =
  "Prices in USD. Sales tax or VAT is added at checkout where applicable.";
