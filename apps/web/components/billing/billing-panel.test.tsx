import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { BillingSummary } from "@loreum/types";
import { BillingPanel } from "./billing-panel";

const GB = 1024 ** 3;
const apiCalls: [string, RequestInit | undefined][] = [];

vi.mock("@/lib/api", () => ({
  ApiError: class ApiError extends Error {},
  api: async (path: string, options?: RequestInit) => {
    apiCalls.push([path, options]);
    return summary({});
  },
}));

const proLimits = {
  maxProjects: null,
  historyRetentionDays: 30,
  minHistoryEntries: 1_000,
  maxHistoryEntries: 25_000,
  maxImageStorageBytes: 10 * GB,
  addonBlockBytes: 10 * GB,
};

function summary(overrides: Partial<BillingSummary>): BillingSummary {
  return {
    billingEnabled: true,
    plan: "PRO",
    effectivePlan: "PRO",
    features: { mcp: true, api_keys: true, public_wiki: true },
    limits: proLimits,
    planLimits: proLimits,
    imageStorage: { usedBytes: 0, limitBytes: 10 * GB, source: "plan" },
    subscription: {
      status: "ACTIVE",
      billingInterval: "month",
      currentPeriodEnd: "2027-01-15T12:00:00.000Z",
      cancelAtPeriodEnd: false,
      addonBlocks: 0,
    },
    canManageBilling: true,
    overLimit: null,
    ...overrides,
  };
}

beforeEach(() => {
  apiCalls.length = 0;
});

describe("BillingPanel", () => {
  it("asks for a new card while Stripe retries a failed payment", () => {
    render(
      <BillingPanel
        billing={summary({
          subscription: {
            status: "PAST_DUE",
            billingInterval: "month",
            currentPeriodEnd: "2027-01-15T12:00:00.000Z",
            cancelAtPeriodEnd: false,
            addonBlocks: 0,
          },
        })}
        onChange={() => {}}
        checkoutReturned={false}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Your last payment didn't go through. Stripe is trying again; update your card under Manage billing to keep Pro.",
    );
    expect(
      screen.getByRole("button", { name: "Manage billing" }),
    ).toBeEnabled();
  });

  it("says when a cancelled yearly plan ends and prices its storage yearly", () => {
    render(
      <BillingPanel
        billing={summary({
          subscription: {
            status: "ACTIVE",
            billingInterval: "year",
            currentPeriodEnd: "2027-01-15T12:00:00.000Z",
            cancelAtPeriodEnd: true,
            addonBlocks: 0,
          },
        })}
        onChange={() => {}}
        checkoutReturned={false}
      />,
    );

    expect(
      screen.getByText(
        "Pro ends on January 15, 2027. You can renew it under Manage billing until then.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/10 GB blocks at \$20 a year each/),
    ).toBeInTheDocument();
  });

  it("switches a monthly plan to yearly billing", async () => {
    const onChange = vi.fn();
    render(
      <BillingPanel
        billing={summary({})}
        onChange={onChange}
        checkoutReturned={false}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Switch to yearly billing" }),
    );

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(apiCalls).toEqual([
      [
        "/billing/interval",
        { method: "PUT", body: JSON.stringify({ interval: "year" }) },
      ],
    ]);
  });

  it("saves the world the owner keeps editing while over the limit", async () => {
    const onChange = vi.fn();
    render(
      <BillingPanel
        billing={summary({
          plan: "FREE",
          subscription: null,
          overLimit: {
            since: "2027-01-01T12:00:00.000Z",
            readOnlyAfter: "2027-01-31T12:00:00.000Z",
            maxProjects: 1,
            keptProjectId: "w1",
            worlds: [
              { id: "w1", name: "Aurora", slug: "aurora", readOnly: false },
              { id: "w2", name: "Brine", slug: "brine", readOnly: false },
            ],
          },
        })}
        onChange={onChange}
        checkoutReturned={false}
      />,
    );

    expect(
      screen.getByText(
        "Choose the world you keep editing. On January 31, 2027 the others become read-only; nothing is deleted. Without a choice, the world you changed most recently stays editable.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep this one" }));

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(apiCalls).toEqual([
      [
        "/billing/kept-world",
        { method: "PUT", body: JSON.stringify({ projectId: "w2" }) },
      ],
    ]);
  });
});
