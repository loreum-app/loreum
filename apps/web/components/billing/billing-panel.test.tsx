import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type {
  BillingSummary,
  ChangeQuote,
  PaidSubscription,
} from "@loreum/types";
import { useState } from "react";
import { ApiError } from "@/lib/api";
import { BillingPanel } from "./billing-panel";

const GB = 1024 ** 3;
const apiCalls: [string, RequestInit | undefined][] = [];

/** Answers a request in place of the usual summary; see beforeEach. */
let answer: (path: string) => BillingSummary;
/** What a change costs, or why it can't be made; see beforeEach. */
let quote: () => ChangeQuote;

const QUOTE: ChangeQuote = {
  prorationDate: 1_798_000_000,
  dueNow: 2_940,
  tax: 140,
  creditUsed: 0,
  credit: 0,
  renewsAt: "2027-01-15T12:00:00.000Z",
};

/** The change that waits for a dialog's answer, once its price has loaded. */
async function confirmDialog(name: string) {
  const dialog = await screen.findByRole("dialog");
  const button = within(dialog).getByRole("button", { name });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  return dialog;
}

const changes = () =>
  apiCalls
    .filter(([path]) => path === "/billing/change")
    .map(([, options]) => JSON.parse(String(options?.body)));

/** The plan a page shows and the price in QUOTE, as a change names them. */
const monthlyPro = {
  currentPlan: "PRO",
  currentInterval: "month",
  currentSeats: 1,
  currentBlocks: 0,
};
const agreed = { prorationDate: 1_798_000_000, dueNow: 2_940, credit: 0 };

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: async (path: string, options?: RequestInit) => {
    apiCalls.push([path, options]);
    return path === "/billing/change/preview" ? quote() : answer(path);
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
      seats: 1,
      addonBlocks: 0,
      changePayBy: null,
      pendingChange: null,
    },
    teamSeats: null,
    teamAvailable: false,
    canManageBilling: true,
    overLimit: null,
    membersOverLimit: null,
    historyCut: null,
    worldAllowance: null,
    ...overrides,
  };
}

beforeEach(() => {
  apiCalls.length = 0;
  answer = () => summary({});
  quote = () => QUOTE;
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
      "Your plan goes from $8 a month to $36 a month, plus tax.",
    );
    expect(await within(dialog).findByText(/^You pay/)).toHaveTextContent(
      "You pay $29.40 now, including $1.40 tax.",
    );
    expect(dialog).toHaveTextContent("Your plan renews on January 15, 2027.");
    expect(changes()).toEqual([]);
    await confirmDialog("Move to Team");

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(changes()).toEqual([
      { change: "team", seats: 3, ...monthlyPro, ...agreed },
    ]);
  });

  it("shows the new price when it changed meanwhile, and charges only after another yes", async () => {
    const onChange = vi.fn();
    const prices = [
      QUOTE,
      { ...QUOTE, prorationDate: 1_798_000_900, dueNow: 3_150 },
    ];
    quote = () => prices.shift()!;
    let refused = false;
    answer = () => {
      if (refused) return summary({});
      refused = true;
      throw new ApiError(
        409,
        { error: "quote_outdated" },
        "The price changed, so nothing was charged. Check the new one.",
      );
    };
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

    const dialog = await confirmDialog("Switch");

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "The price changed, so nothing was charged. Check the new one.",
    );
    expect(await within(dialog).findByText("$31.50")).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
    await confirmDialog("Switch");
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(
      changes().map(({ prorationDate, dueNow }) => [prorationDate, dueNow]),
    ).toEqual([
      [1_798_000_000, 2_940],
      [1_798_000_900, 3_150],
    ]);
  });

  it("says why a change can't be made, and doesn't offer it", async () => {
    quote = () => {
      throw new ApiError(409, null, "3 seats are in use, counting yours.");
    };
    render(
      <AccountPage
        loaded={summary({
          plan: "TEAM",
          teamSeats: { used: 1, total: 2 },
          subscription: {
            ...summary({}).subscription!,
            plan: "TEAM",
            seats: 2,
          },
        })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Remove a seat" }));

    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "3 seats are in use, counting yours.",
    );
    expect(
      within(dialog).getByRole("button", { name: "Remove seat" }),
    ).toBeDisabled();
  });

  it("moves a Team plan to Pro and says what becomes of the co-authors", async () => {
    quote = () => ({ ...QUOTE, dueNow: 0, tax: 0, credit: 2_800 });
    render(
      <AccountPage
        loaded={summary({
          plan: "TEAM",
          teamSeats: { used: 2, total: 3 },
          subscription: {
            ...summary({}).subscription!,
            plan: "TEAM",
            seats: 3,
            addonBlocks: 1,
          },
        })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Move to Pro" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(
      "Your plan goes from $38 a month to $10 a month, plus tax.",
    );
    expect(dialog).toHaveTextContent(
      "Your co-authors will become read-only. We'll email you the date.",
    );
    expect(await within(dialog).findByText(/^You get/)).toHaveTextContent(
      "You get $28.00 credit for your next payments.",
    );
    await confirmDialog("Move to Pro");

    await waitFor(() =>
      expect(changes()).toEqual([
        {
          change: "pro",
          currentPlan: "TEAM",
          currentInterval: "month",
          currentSeats: 3,
          currentBlocks: 1,
          prorationDate: 1_798_000_000,
          dueNow: 0,
          credit: 2_800,
        },
      ]),
    );
  });

  it("says that a plan set to end gives no credit", async () => {
    quote = () => ({ ...QUOTE, dueNow: 0, tax: 0, renewsAt: null });
    render(
      <AccountPage
        loaded={withSubscription({ addonBlocks: 2, cancelAtPeriodEnd: true })}
      />,
    );
    fireEvent.change(screen.getByLabelText(/^Extra storage/), {
      target: { value: "1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Change" }));

    expect(
      await screen.findByText("Your plan is set to end, so you get no credit."),
    ).toBeInTheDocument();
  });

  it("says when older change history is deleted", () => {
    render(
      <AccountPage
        loaded={summary({
          historyCut: {
            deleteAfter: "2027-01-31T12:00:00.000Z",
            keepsDays: 7,
            keepsChanges: 100,
          },
        })}
      />,
    );

    expect(
      screen.getByText(
        "On January 31, 2027, we delete change history older than 7 days. Each world keeps its last 100 changes. Upgrade before then to keep more.",
      ),
    ).toBeInTheDocument();
  });

  describe("a complimentary plan", () => {
    const given = (overrides: Partial<BillingSummary>) =>
      summary({
        planSource: "complimentary",
        complimentary: { plan: "PRO", seats: 1, endsAt: null },
        teamAvailable: true,
        ...overrides,
      });

    it("offers Team to an account that was given Pro", () => {
      render(<AccountPage loaded={given({ subscription: null })} />);

      expect(screen.getByRole("link", { name: "See Team" })).toHaveAttribute(
        "href",
        "/pricing",
      );
    });

    it("shows the subscription the account still pays for, and how to cancel it", () => {
      render(<AccountPage loaded={given({})} />);

      expect(
        screen.getByText(
          "You also pay for Pro, billed monthly. You can cancel it under Manage billing.",
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByText("Renews on January 15, 2027."),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Manage billing" }),
      ).toBeEnabled();
      expect(
        screen.getByRole("button", { name: "Move to Team" }),
      ).toBeEnabled();
    });
  });

  it("frees the billing button when the browser's Back button returns here", async () => {
    vi.stubGlobal("location", { ...window.location, assign: vi.fn() });
    answer = () => ({ url: "https://billing.example.com/1" }) as never;
    render(<AccountPage loaded={summary({})} />);
    fireEvent.click(screen.getByRole("button", { name: "Manage billing" }));
    expect(
      await screen.findByRole("button", { name: "Opening..." }),
    ).toBeDisabled();

    act(() => {
      window.dispatchEvent(
        Object.assign(new Event("pageshow"), { persisted: true }),
      );
    });

    expect(
      screen.getByRole("button", { name: "Manage billing" }),
    ).toBeEnabled();
    vi.unstubAllGlobals();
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

  it("offers to pay a renewal that failed", () => {
    render(
      <BillingPanel
        billing={summary({
          subscription: {
            plan: "PRO",
            status: "PAST_DUE",
            billingInterval: "month",
            currentPeriodEnd: "2027-01-15T12:00:00.000Z",
            cancelAtPeriodEnd: false,
            seats: 1,
            addonBlocks: 0,
            changePayBy: null,
            pendingChange: null,
          },
        })}
        onChange={() => {}}
        checkoutReturned={false}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Your last payment didn't go through. Pay it to keep Pro.",
    );
    expect(screen.getByRole("button", { name: "Pay now" })).toBeEnabled();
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
            seats: 1,
            addonBlocks: 0,
            changePayBy: null,
            pendingChange: null,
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

  it("doesn't offer another billing period on a plan that is set to end", () => {
    render(
      <AccountPage loaded={withSubscription({ cancelAtPeriodEnd: true })} />,
    );

    expect(screen.queryByRole("button", { name: /^Switch to/ })).toBeNull();
  });

  function withSubscription(change: Partial<PaidSubscription>) {
    return summary({
      subscription: { ...summary({}).subscription!, ...change },
    });
  }

  describe("a plan change that waits for its payment", () => {
    const waiting = () =>
      withSubscription({
        changePayBy: "2027-01-02T12:00:00.000Z",
        pendingChange: {
          plan: "PRO",
          billingInterval: "year",
          seats: 1,
          addonBlocks: 0,
          amountDue: 7_560,
        },
      });
    const payBy = new Date("2027-01-02T12:00:00.000Z").toLocaleString("en-US", {
      month: "long",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });

    it("shows the button to Stripe's page once the change is refused as unpaid", async () => {
      answer = (path) => {
        if (path === "/billing/me") return waiting();
        throw new ApiError(
          402,
          { error: "payment_unfinished" },
          "Your payment isn't finished.",
        );
      };
      render(<AccountPage loaded={summary({})} />);

      fireEvent.click(
        screen.getByRole("button", { name: "Switch to yearly billing" }),
      );
      await confirmDialog("Switch");

      expect(
        await screen.findByRole("button", { name: "Finish payment" }),
      ).toBeEnabled();
      expect(
        screen.getByText(
          `Your switch to yearly billing costs $75.60. Pay by ${payBy}.`,
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByText("Your payment isn't finished."),
      ).toBeInTheDocument();
    });

    it("names a move to Team and added storage that wait", () => {
      render(
        <AccountPage
          loaded={withSubscription({
            changePayBy: "2027-01-02T12:00:00.000Z",
            pendingChange: {
              plan: "TEAM",
              billingInterval: "month",
              seats: 3,
              addonBlocks: 1,
              amountDue: null,
            },
          })}
        />,
      );

      expect(
        screen.getByText(
          `Your move to Team with 3 seats and change to 1 block of extra storage is waiting for your payment. Pay by ${payBy}.`,
        ),
      ).toBeInTheDocument();
    });

    it("shows the changed plan when the owner comes back after paying", async () => {
      answer = () => withSubscription({ billingInterval: "year" });
      render(<AccountPage loaded={waiting()} />);

      fireEvent.focus(window);

      expect(await screen.findByText("yearly")).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Finish payment" }),
      ).toBeNull();
    });
  });

  describe("after checkout", () => {
    const free = () =>
      summary({ plan: "FREE", planSource: "free", subscription: null });

    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    const seconds = (count: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(count * 1_000);
      });

    it("shows the new plan when it arrives a few seconds late, and offers no second purchase meanwhile", async () => {
      answer = free;
      render(<AccountPage loaded={free()} checkoutReturned />);
      await seconds(4);
      expect(screen.getByRole("status")).toHaveTextContent(
        "Thanks for subscribing. Your new plan shows here in a moment.",
      );
      expect(screen.queryByRole("link", { name: "See Pro" })).toBeNull();

      answer = () => summary({});
      await seconds(2);

      expect(screen.getByRole("status")).toHaveTextContent(
        "Thanks for subscribing. You're on Pro now.",
      );
      const reads = apiCalls.length;
      await seconds(10);
      expect(apiCalls).toHaveLength(reads);
    });

    it("says to reload when the plan doesn't arrive", async () => {
      answer = free;
      render(<AccountPage loaded={free()} checkoutReturned />);

      for (let waited = 0; waited < 30; waited += 2) await seconds(2);

      expect(screen.getByRole("status")).toHaveTextContent(
        "Your new plan isn't here yet. Reload this page in a minute.",
      );
      expect(apiCalls).toHaveLength(10);
    });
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

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(
      "Your plan goes from $8 a month to $80 a year, plus tax.",
    );
    expect(changes()).toEqual([]);
    await confirmDialog("Switch");

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(changes()).toEqual([
      { change: "interval", interval: "year", ...monthlyPro, ...agreed },
    ]);
  });

  /** The account page: it shows whatever summary the panel hands back. */
  function AccountPage({
    loaded,
    checkoutReturned = false,
  }: {
    loaded: BillingSummary;
    checkoutReturned?: boolean;
  }) {
    const [billing, setBilling] = useState(loaded);
    return (
      <BillingPanel
        billing={billing}
        onChange={setBilling}
        checkoutReturned={checkoutReturned}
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
    expect(dialog).toHaveTextContent("to $24 a month");
    return confirmDialog("Move to Team");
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
    expect(dialog).toHaveTextContent("from $80 a year to $240 a year");
    await waitFor(() =>
      expect(apiCalls.map(([path]) => path)).toEqual([
        "/billing/change/preview",
        "/billing/change",
        "/billing/me",
        "/billing/change/preview",
      ]),
    );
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
      fireEvent.click(screen.getByRole("button", { name: "Change" }));
      await confirmDialog("Change storage");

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
      fireEvent.click(screen.getByRole("button", { name: "Change" }));
      await confirmDialog("Change storage");

      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Change" })).toBeDisabled(),
      );
      expect(changes()).toEqual([
        {
          change: "storage",
          blocks: 4,
          ...monthlyPro,
          currentBlocks: 5,
          ...agreed,
        },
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
      fireEvent.click(screen.getByRole("button", { name: "Change" }));
      await confirmDialog("Change storage");

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Your plan changed.",
      );
      expect(field).toHaveValue(3);
      expect(screen.getByRole("button", { name: "Change" })).toBeDisabled();
      expect(apiCalls.map(([path]) => path)).toEqual([
        "/billing/change/preview",
        "/billing/change",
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
            nextChoiceAt: null,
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
        "Choose the world you keep editing. On January 31, 2027 the others become read-only, and you can still read and export them. Without a choice, the world you changed most recently stays editable.",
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

  it("says when the owner can choose another world, and offers no choice before then", () => {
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
            nextChoiceAt: "2027-03-03T12:00:00.000Z",
            worlds: [
              { id: "w1", name: "Aurora", slug: "aurora", readOnly: false },
              { id: "w2", name: "Brine", slug: "brine", readOnly: true },
            ],
          },
        })}
        onChange={() => {}}
        checkoutReturned={false}
      />,
    );

    expect(
      screen.getByText(
        "Your other worlds are read-only. You can choose another world to edit on March 3, 2027, or upgrade to Pro to edit them all.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Keep this one" })).toBeNull();
  });

  it("suggests a Team seat for each co-author, read-only ones included", () => {
    render(
      <BillingPanel
        billing={summary({
          teamAvailable: true,
          membersOverLimit: {
            since: "2027-01-01T12:00:00.000Z",
            readOnlyAfter: "2027-01-31T12:00:00.000Z",
            authors: { limit: 0, count: 3, kinds: ["STORY"], worlds: [] },
            worlds: [],
          },
        })}
        onChange={() => {}}
        checkoutReturned={false}
      />,
    );

    expect(screen.getByLabelText(/Move to Team/)).toHaveValue(4);
  });

  it("says how to free a seat when every seat is in use", () => {
    render(
      <BillingPanel
        billing={summary({
          plan: "TEAM",
          teamSeats: { used: 2, total: 2 },
          subscription: {
            plan: "TEAM",
            status: "ACTIVE",
            billingInterval: "month",
            currentPeriodEnd: "2027-01-15T12:00:00.000Z",
            cancelAtPeriodEnd: false,
            seats: 2,
            addonBlocks: 0,
            changePayBy: null,
            pendingChange: null,
          },
        })}
        onChange={() => {}}
        checkoutReturned={false}
      />,
    );

    expect(
      screen.getByText(
        "Every seat is in use. To free one, remove someone on a world's Members page.",
      ),
    ).toBeInTheDocument();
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
