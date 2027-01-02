import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { renderToString } from "react-dom/server";
import type { BillingAvailability } from "@loreum/types";
import { rememberCheckout, unfinishedCheckout } from "@/lib/checkout";
import PricingPage from "./page";

const push = vi.fn();
let user: { id: string; plan?: string } | null = null;
let checkoutAvailable = false;
let teamAvailable = false;
/** Co-authors the signed-in account's plan doesn't cover. */
let coAuthorsOverLimit = 0;
let checkoutStatus = "open";
/** Whether the signed-in account pays for its plan, or an admin gave it. */
let pays = false;
const apiCalls: [string, RequestInit | undefined][] = [];

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user, loading: false }),
}));

vi.mock("@/lib/api", () => ({
  API_ORIGIN: "http://localhost:3021",
  ApiError: class ApiError extends Error {},
  api: async (path: string, options?: RequestInit) => {
    apiCalls.push([path, options]);
    if (path === "/billing/availability")
      return { checkout: checkoutAvailable, team: teamAvailable };
    if (path === "/billing/me") {
      return {
        teamSeats: null,
        subscription: pays ? { plan: user?.plan } : null,
        membersOverLimit: coAuthorsOverLimit
          ? { authors: { count: coAuthorsOverLimit } }
          : null,
      };
    }
    if (path === "/billing/checkout/confirm")
      return { status: checkoutStatus, plan: "FREE", seats: 1 };
    throw new Error(`unexpected ${path}`);
  },
}));

/** The page as its server read which plans are on sale; null when it couldn't. */
let serverAvailability: BillingAvailability | null = null;
vi.mock("@/lib/server-billing", () => ({
  readBillingAvailability: async () => serverAvailability,
}));
const renderPage = async () => render(await PricingPage());

beforeEach(() => {
  serverAvailability = null;
  push.mockReset();
  window.localStorage.clear();
  user = null;
  checkoutAvailable = false;
  teamAvailable = false;
  coAuthorsOverLimit = 0;
  pays = false;
  apiCalls.length = 0;
});

/** The text of a plan's card above its description: price and yearly price. */
function cardPrices(plan: string): string {
  const heading = screen.getByRole("heading", { level: 2, name: plan });
  const card = heading.closest("div.flex.h-full") as HTMLElement;
  const lines = [...card.children].slice(1);
  const description = lines.findIndex((line) =>
    line.classList.contains("leading-relaxed"),
  );
  return lines
    .slice(0, description)
    .map((line) => line.textContent)
    .join(" | ");
}

/** The text of a plan's card in the HTML the server sends. */
async function serverCard(plan: string): Promise<string> {
  const html = document.createElement("div");
  html.innerHTML = renderToString(await PricingPage());
  const heading = [...html.querySelectorAll("h2")].find(
    (h2) => h2.textContent === plan,
  )!;
  return heading.closest("div.flex.h-full")!.textContent!;
}

describe("the pricing page's HTML from the server", () => {
  it("offers Pro and Team when both are on sale", async () => {
    serverAvailability = { checkout: true, team: true };

    const pro = await serverCard("Pro");
    const team = await serverCard("Team");

    expect(pro).toContain("Go Pro monthlyGo Pro yearly");
    expect(team).toContain("Go Team monthlyGo Team yearly");
    expect(pro + team).not.toMatch(/coming soon|not on sale/i);
  });

  it("gives only the prices when it can't read what is on sale", async () => {
    const pro = await serverCard("Pro");
    const team = await serverCard("Team");

    expect(pro).toContain("Pro is $8 a month or $80 a year.");
    expect(team).toContain("Team is $12 a month or $120 a year for each seat.");
    expect(pro + team).not.toMatch(/coming soon|not on sale/i);
  });

  it("says that Team isn't on sale on a server that sells only Pro", async () => {
    serverAvailability = { checkout: true, team: false };

    expect(await serverCard("Pro")).toContain("Go Pro monthly");
    expect(await serverCard("Team")).toContain("Not on sale yet");
  });
});

describe("Pricing page", () => {
  it("shows each plan's monthly price and, for paid plans, the yearly price", async () => {
    await renderPage();

    expect({
      Free: cardPrices("Free"),
      Pro: cardPrices("Pro"),
      Team: cardPrices("Team"),
    }).toEqual({
      Free: "$0forever",
      Pro: "$8/month | or $80 a year, two months free",
      Team: "$12/seat/month | or $120 per seat a year, two months free",
    });
  });

  it("marks only the Team plan as coming soon", async () => {
    await renderPage();

    await screen.findByText("Coming soon", { selector: "[aria-disabled]" });
    const badges = Object.fromEntries(
      ["Free", "Pro", "Team"].map((plan) => [
        plan,
        screen.getByRole("heading", { level: 2, name: plan }).nextElementSibling
          ?.textContent ?? null,
      ]),
    );
    expect(badges).toEqual({ Free: null, Pro: null, Team: "Coming soon" });
  });

  it("says once that prices are in USD before sales tax or VAT", async () => {
    await renderPage();

    expect(screen.getAllByText(/sales tax or VAT/i)).toHaveLength(1);
    expect(
      screen.getByText(
        "Prices in USD. Sales tax or VAT is added at checkout where applicable.",
      ),
    ).toBeInTheDocument();
  });

  it("prices storage add-ons for Pro and Team only", async () => {
    await renderPage();

    const row = screen.getByRole("row", { name: /Storage add-ons/ });
    expect(
      within(row)
        .getAllByRole("cell")
        .map(
          (cell) =>
            cell.textContent ||
            cell.querySelector("[aria-label]")?.getAttribute("aria-label"),
        ),
    ).toEqual([
      "Storage add-ons",
      "Not included",
      "$2/month or $20/year per 10 GB",
      "$2/month or $20/year per 10 GB",
    ]);
  });

  it("lists players per world on Free and Pro and per seat on Team", async () => {
    await renderPage();

    const row = screen.getByRole("row", { name: /Players per world/ });
    expect(
      within(row)
        .getAllByRole("cell")
        .map((cell) => cell.textContent),
    ).toEqual(["Players per world", "3", "Up to 10", "10 per seat"]);
    expect(screen.getByText("3 players per world")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Up to 10 players per world for game masters and their tabletop groups",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("10 players per seat")).toBeInTheDocument();
  });

  it("works out the Team price for a team of five", async () => {
    await renderPage();

    expect(
      screen.getByText("How does Team pricing work?").nextElementSibling,
    ).toHaveTextContent(
      "$12 per seat a month, or $120 per seat a year, which gives two months free. A team of five is $60 a month, or $600 a year. Each seat adds 25 GB of image storage to the team's shared pool.",
    );
  });

  it("shows Pro as coming soon while the server sells no plans, and Team as not on sale", async () => {
    await renderPage();

    await waitFor(() =>
      expect(apiCalls.map(([path]) => path)).toEqual(["/billing/availability"]),
    );
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(
      ["Get started free"],
    );
    expect(screen.queryAllByRole("button")).toEqual([]);
    expect(screen.getByText("Not on sale yet")).toHaveAttribute(
      "aria-disabled",
    );
  });

  it("sends a signed-out visitor to sign in, to come back to the chosen checkout", async () => {
    checkoutAvailable = true;
    await renderPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "Go Pro yearly" }),
    );

    expect(push).toHaveBeenCalledWith(
      `/auth/signin?return_to=${encodeURIComponent("/checkout?plan=pro&interval=year")}`,
    );
    expect(apiCalls.map(([path]) => path)).toEqual(["/billing/availability"]);
  });

  it("sells Team by the seat once it is on sale", async () => {
    checkoutAvailable = true;
    teamAvailable = true;
    await renderPage();

    fireEvent.change(await screen.findByLabelText(/^Seats, counting yours/), {
      target: { value: "4" },
    });
    expect(screen.getByText("$48 a month or $480 a year")).toBeInTheDocument();
    expect(screen.queryByText("Coming soon")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Go Team monthly" }));

    expect(push).toHaveBeenCalledWith(
      `/auth/signin?return_to=${encodeURIComponent("/checkout?plan=team&seats=4&interval=month")}`,
    );
  });

  it("suggests a seat for each co-author a lapsed plan made read-only", async () => {
    checkoutAvailable = true;
    teamAvailable = true;
    user = { id: "u1" };
    coAuthorsOverLimit = 3;

    await renderPage();

    await waitFor(() =>
      expect(screen.getByLabelText(/^Seats, counting yours/)).toHaveValue(4),
    );
  });

  it("opens the checkout page as a new document for someone signed in", async () => {
    checkoutAvailable = true;
    user = { id: "u1", plan: "FREE" };
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });

    await renderPage();
    fireEvent.click(
      await screen.findByRole("button", { name: "Go Pro monthly" }),
    );

    expect(assign).toHaveBeenCalledExactlyOnceWith(
      "/checkout?plan=pro&interval=month",
    );
    expect(push).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("marks the plan someone already has instead of selling it", async () => {
    checkoutAvailable = true;
    user = { id: "u1", plan: "PRO" };

    await renderPage();

    expect(
      await screen.findByRole("link", { name: "Your plan" }),
    ).toHaveAttribute("href", "/account#plan");
    expect(screen.queryByRole("button", { name: /Go Pro/ })).toBeNull();
  });

  describe("for an account with a plan", () => {
    beforeEach(() => {
      serverAvailability = { checkout: true, team: true };
      checkoutAvailable = true;
      teamAvailable = true;
    });

    it("sends someone who pays for Pro to their account page for Team", async () => {
      user = { id: "u1", plan: "PRO" };
      pays = true;

      await renderPage();

      expect(
        await screen.findByRole("link", { name: "Move to Team" }),
      ).toHaveAttribute("href", "/account#plan");
      expect(screen.queryByRole("button", { name: /Go Team/ })).toBeNull();
    });

    it("sells Team to someone whose Pro plan is complimentary", async () => {
      user = { id: "u1", plan: "PRO" };

      await renderPage();

      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Go Team monthly" }),
        ).toBeEnabled(),
      );
      expect(screen.queryByRole("link", { name: "Move to Team" })).toBeNull();
    });

    it("doesn't sell Pro to someone on Team", async () => {
      user = { id: "u1", plan: "TEAM" };

      await renderPage();

      expect(
        await screen.findByRole("link", { name: "See your plan" }),
      ).toHaveAttribute("href", "/account#plan");
      expect(screen.queryByRole("button", { name: /Go Pro/ })).toBeNull();
    });
  });

  describe("for someone who left the checkout", () => {
    const choice = {
      plan: "PRO",
      interval: "month",
      seats: 1,
      returnTo: null,
    } as const;

    it("says that nothing was charged and leads back to the same checkout", async () => {
      rememberCheckout("cs_test_1", choice);

      await renderPage();

      expect(
        await screen.findByText(
          "You left before paying, so nothing was charged.",
        ),
      ).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Continue" })).toHaveAttribute(
        "href",
        "/checkout?plan=pro&interval=month",
      );
    });

    it("says that a second payment was refunded", async () => {
      checkoutStatus = "refunded";
      rememberCheckout("cs_test_1", choice);

      await renderPage();

      expect(
        await screen.findByText(
          "We refunded your second payment, and your plan stays the same.",
        ),
      ).toBeInTheDocument();
      checkoutStatus = "open";
    });

    it("says so once when the checkout has timed out", async () => {
      checkoutStatus = "expired";
      rememberCheckout("cs_test_1", choice);

      const { unmount } = await renderPage();
      await screen.findByText(
        "Your checkout timed out, and nothing was charged.",
      );
      unmount();
      checkoutStatus = "open";

      expect(unfinishedCheckout()).toBeNull();
    });
  });
});
