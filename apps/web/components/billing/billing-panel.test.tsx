import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { BillingSummary } from "@loreum/types";
import { useState } from "react";
import { ApiError } from "@/lib/api";
import { BillingPanel } from "./billing-panel";

const GB = 1024 ** 3;
const apiCalls: [string, RequestInit | undefined][] = [];

/** Answers a request in place of the usual summary; see beforeEach. */
let answer: (path: string) => BillingSummary;

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: async (path: string, options?: RequestInit) => {
    apiCalls.push([path, options]);
    return answer(path);
  },
}));

const proLimits = {
  maxProjects: null,
  historyRetentionDays: 30,
  minHistoryEntries: 1_000,
  maxHistoryEntries: 25_000,
  maxImageStorageBytes: 10 * GB,
  addonBlockBytes: 10 * GB,
  playersPerWorldPerSeat: 10,
  includesAuthors: false,
};

function summary(overrides: Partial<BillingSummary>): BillingSummary {
  return {
    billingEnabled: true,
    plan: "PRO",
    planSource: "paid",
    complimentary: null,
    effectivePlan: "PRO",
    features: { mcp: true, api_keys: true, public_wiki: true },
    limits: proLimits,
    planLimits: proLimits,
    imageStorage: { usedBytes: 0, limitBytes: 10 * GB, source: "plan" },
    subscription: {
      plan: "PRO",
      status: "ACTIVE",
      billingInterval: "month",
      currentPeriodEnd: "2027-01-15T12:00:00.000Z",
      cancelAtPeriodEnd: false,
      addonBlocks: 0,
    },
    teamSeats: null,
    teamAvailable: false,
    canManageBilling: true,
    overLimit: null,
    membersOverLimit: null,
    worldAllowance: null,
    ...overrides,
  };
}

beforeEach(() => {
  apiCalls.length = 0;
  answer = () => summary({});
});

describe("BillingPanel", () => {
  it("shows a complimentary plan with its end date and offers no upgrade", () => {
    render(
      <BillingPanel
        billing={summary({
          planSource: "complimentary",
          complimentary: {
            plan: "PRO",
            seats: 1,
            endsAt: "2027-03-01T00:00:00.000Z",
          },
          subscription: null,
          canManageBilling: false,
        })}
        onChange={() => {}}
        checkoutReturned={false}
      />,
    );

    expect(screen.getByText(/^Pro/, { selector: "p" })).toHaveTextContent(
      "Pro (complimentary)",
    );
    expect(
      screen.getByText(/gave you Pro/, { selector: "p" }),
    ).toHaveTextContent(
      "The Loreum team gave you Pro until March 1, 2027, at no charge. Every feature and limit of the plan applies.",
    );
    expect(screen.queryByRole("link", { name: "See Pro" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Manage billing" })).toBeNull();
  });

  it("explains a complimentary plan with no end date while billing is off", () => {
    render(
      <BillingPanel
        billing={summary({
          billingEnabled: false,
          plan: "TEAM",
          planSource: "complimentary",
          complimentary: { plan: "TEAM", seats: 3, endsAt: null },
          effectivePlan: "TEAM",
          teamSeats: { used: 2, total: 3 },
          subscription: null,
          canManageBilling: false,
        })}
        onChange={() => {}}
        checkoutReturned={false}
      />,
    );

    expect(
      screen.getByText(/gave you Team/, { selector: "p" }),
    ).toHaveTextContent(
      "The Loreum team gave you Team for 3 seats at no charge. Loreum is in early access, so every feature is open to you, and your image storage is the plan's allowance.",
    );
    expect(screen.getByText("2 of 3 used")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /a seat/ })).toBeNull();
  });

  it("tells an account without Team in early access that co-authors are not included", () => {
    render(
      <BillingPanel
        billing={summary({
          billingEnabled: false,
          plan: "FREE",
          planSource: "free",
          subscription: null,
          canManageBilling: false,
        })}
        onChange={() => {}}
        checkoutReturned={false}
      />,
    );

    expect(
      screen.getByText(/early access/, { selector: "p" }),
    ).toHaveTextContent(
      "Loreum is in early access, so every feature is open to you except inviting co-authors and co-GMs, which comes with the Team plan. Image storage is the one limit that applies: every account gets the Free allowance for now.",
    );
  });

  it("moves a paid Pro plan to Team once its price is confirmed", async () => {
    const onChange = vi.fn();
    render(
      <BillingPanel
        billing={summary({ teamAvailable: true })}
        onChange={onChange}
        checkoutReturned={false}
      />,
    );

    fireEvent.change(screen.getByLabelText(/^Move to Team/), {
      target: { value: "3" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Move to Team" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(
      "Team with 3 seats is $36 a month, plus tax.",
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Move to Team" }),
    );

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(apiCalls).toEqual([
      [
        "/billing/team",
        {
          method: "PUT",
          body: JSON.stringify({
            seats: 3,
            currentPlan: "PRO",
            currentInterval: "month",
          }),
        },
      ],
    ]);
  });

  it("offers no move to Team while it isn't on sale", () => {
    render(
      <BillingPanel
        billing={summary({})}
        onChange={() => {}}
        checkoutReturned={false}
      />,
    );

    expect(screen.queryByText("Move to Team")).toBeNull();
  });

  it("offers Pro to a Free account once billing is on", () => {
    render(
      <BillingPanel
        billing={summary({
          plan: "FREE",
          planSource: "free",
          subscription: null,
          canManageBilling: false,
        })}
        onChange={() => {}}
        checkoutReturned={false}
      />,
    );

    expect(screen.getByRole("link", { name: "See Pro" })).toHaveAttribute(
      "href",
      "/pricing",
    );
  });

  it("asks for a new card while Stripe retries a failed payment", () => {
    render(
      <BillingPanel
        billing={summary({
          subscription: {
            plan: "PRO",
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
            plan: "PRO",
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

  /** The account page: it shows whatever summary the panel hands back. */
  function AccountPage({ loaded }: { loaded: BillingSummary }) {
    const [billing, setBilling] = useState(loaded);
    return (
      <BillingPanel
        billing={billing}
        onChange={setBilling}
        checkoutReturned={false}
      />
    );
  }

  /** The API refuses a change, and `now` is the plan the account has. */
  function refuseFor(now: BillingSummary) {
    answer = (path) => {
      if (path === "/billing/me") return now;
      throw new ApiError(409, { error: "plan_changed" }, "Your plan changed.");
    };
  }

  async function confirmMoveToTeam() {
    render(<AccountPage loaded={summary({ teamAvailable: true })} />);
    fireEvent.click(screen.getByRole("button", { name: "Move to Team" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Team with 2 seats is $24 a month");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Move to Team" }),
    );
    return dialog;
  }

  it("shows Team's yearly price before the move when billing was switched elsewhere", async () => {
    refuseFor(
      summary({
        teamAvailable: true,
        subscription: { ...summary({}).subscription!, billingInterval: "year" },
      }),
    );

    const dialog = await confirmMoveToTeam();

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Your plan changed.",
    );
    expect(dialog).toHaveTextContent("Team with 2 seats is $240 a year");
    expect(apiCalls.map(([path]) => path)).toEqual([
      "/billing/team",
      "/billing/me",
    ]);
  });

  it("says the move didn't happen when the account is already on Team", async () => {
    refuseFor(
      summary({
        plan: "TEAM",
        teamAvailable: true,
        teamSeats: { used: 1, total: 4 },
        subscription: { ...summary({}).subscription!, plan: "TEAM" },
      }),
    );

    await confirmMoveToTeam();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Your plan changed.",
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("1 of 4 used")).toBeInTheDocument();
  });

  describe("extra storage", () => {
    it("shows the yearly price before a block is bought when billing was switched elsewhere", async () => {
      refuseFor(
        summary({
          subscription: {
            ...summary({}).subscription!,
            billingInterval: "year",
          },
        }),
      );
      render(<AccountPage loaded={summary({})} />);
      expect(screen.getByText(/\$2 a month each/)).toBeInTheDocument();

      fireEvent.change(screen.getByLabelText(/^Extra storage/), {
        target: { value: "1" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Your plan changed.",
      );
      expect(screen.getByText(/\$20 a year each/)).toBeInTheDocument();
      expect(screen.getByLabelText(/^Extra storage/)).toHaveValue(0);
    });

    const withBlocks = (addonBlocks: number) =>
      summary({
        subscription: { ...summary({}).subscription!, addonBlocks },
      });

    it("sends the blocks the page showed with the new number", async () => {
      answer = () => withBlocks(4);
      render(<AccountPage loaded={withBlocks(5)} />);

      fireEvent.change(screen.getByLabelText(/^Extra storage/), {
        target: { value: "4" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Save" })).toBeDisabled(),
      );
      expect(apiCalls).toEqual([
        [
          "/billing/storage-addon",
          {
            method: "PUT",
            body: JSON.stringify({
              blocks: 4,
              currentBlocks: 5,
              currentPlan: "PRO",
              currentInterval: "month",
            }),
          },
        ],
      ]);
    });

    it("shows the current blocks when they changed elsewhere, and waits for another choice", async () => {
      answer = (path) => {
        if (path === "/billing/me") return withBlocks(3);
        throw new ApiError(
          409,
          { error: "plan_changed" },
          "Your plan changed.",
        );
      };
      render(<AccountPage loaded={withBlocks(5)} />);

      const field = screen.getByLabelText(/^Extra storage/);
      fireEvent.change(field, { target: { value: "4" } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Your plan changed.",
      );
      expect(field).toHaveValue(3);
      expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
      expect(apiCalls.map(([path]) => path)).toEqual([
        "/billing/storage-addon",
        "/billing/me",
      ]);
    });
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

  it("links each world the member notice touches to its Members page", () => {
    render(
      <BillingPanel
        billing={summary({
          membersOverLimit: {
            since: "2027-01-01T12:00:00.000Z",
            readOnlyAfter: "2099-01-31T12:00:00.000Z",
            authors: {
              limit: 1,
              count: 2,
              kinds: ["TABLETOP"],
              worlds: [
                { id: "w2", slug: "brine", name: "Brine", kind: "TABLETOP" },
              ],
            },
            worlds: [
              {
                id: "w1",
                slug: "aurora",
                name: "Aurora",
                kind: "STORY",
                limit: 10,
                count: 12,
                kinds: ["STORY"],
              },
            ],
          },
        })}
        onChange={() => {}}
        checkoutReturned={false}
      />,
    );

    expect(
      screen.getByText(
        /Your plan has 1 seat for GMs, and your worlds have 2\./,
      ),
    ).toBeInTheDocument();
    expect(
      screen
        .getAllByRole("listitem")
        .map((item) => [
          item.textContent,
          within(item)
            .getByRole("link", { name: "Choose" })
            .getAttribute("href"),
        ]),
    ).toEqual([
      ["Aurora12 readers, 10 allowedChoose", "/projects/aurora/members"],
      ["BrineGMsChoose", "/projects/brine/members"],
    ]);
  });
});
