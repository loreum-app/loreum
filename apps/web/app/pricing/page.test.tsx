import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import PricingPage from "./page";

const push = vi.fn();
const replace = vi.fn();
let searchParams = new URLSearchParams();
let user: { id: string } | null = null;
let checkoutAvailable = false;
let teamAvailable = false;
/** Co-authors the signed-in account's plan doesn't cover. */
let coAuthorsOverLimit = 0;
const apiCalls: [string, RequestInit | undefined][] = [];

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace }),
  useSearchParams: () => searchParams,
}));

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user, loading: false }),
}));

vi.mock("@/lib/api", () => ({
  ApiError: class ApiError extends Error {},
  api: async (path: string, options?: RequestInit) => {
    apiCalls.push([path, options]);
    if (path === "/billing/availability")
      return { checkout: checkoutAvailable, team: teamAvailable };
    if (path === "/billing/me") {
      return {
        teamSeats: null,
        membersOverLimit: coAuthorsOverLimit
          ? { authors: { count: coAuthorsOverLimit } }
          : null,
      };
    }
    if (path === "/billing/checkout") {
      return { url: "https://checkout.stripe.com/c/pay/cs_test_1" };
    }
    throw new Error(`unexpected ${path}`);
  },
}));

beforeEach(() => {
  push.mockReset();
  replace.mockReset();
  searchParams = new URLSearchParams();
  user = null;
  checkoutAvailable = false;
  teamAvailable = false;
  coAuthorsOverLimit = 0;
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

describe("Pricing page", () => {
  it("shows each plan's monthly price and, for paid plans, the yearly price", () => {
    render(<PricingPage />);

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

  it("marks only the Team plan as coming soon", () => {
    render(<PricingPage />);

    const badges = Object.fromEntries(
      ["Free", "Pro", "Team"].map((plan) => [
        plan,
        screen.getByRole("heading", { level: 2, name: plan }).nextElementSibling
          ?.textContent ?? null,
      ]),
    );
    expect(badges).toEqual({ Free: null, Pro: null, Team: "Coming soon" });
  });

  it("says once that prices are in USD before sales tax or VAT", () => {
    render(<PricingPage />);

    expect(screen.getAllByText(/sales tax or VAT/i)).toHaveLength(1);
    expect(
      screen.getByText(
        "Prices in USD. Sales tax or VAT is added at checkout where applicable.",
      ),
    ).toBeInTheDocument();
  });

  it("prices storage add-ons for Pro and Team only", () => {
    render(<PricingPage />);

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

  it("lists players per world on Free and Pro and per seat on Team", () => {
    render(<PricingPage />);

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

  it("works out the Team price for a team of five", () => {
    render(<PricingPage />);

    expect(
      screen.getByText("How does Team pricing work?").nextElementSibling,
    ).toHaveTextContent(
      "$12 per seat a month, or $120 per seat a year, which gives two months free. A team of five is $60 a month, or $600 a year. Each seat adds 25 GB of image storage to the team's shared pool.",
    );
  });

  it("shows Pro as coming soon while the server sells no plans, and Team as not on sale", async () => {
    render(<PricingPage />);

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
    render(<PricingPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Go Pro yearly" }),
    );

    expect(push).toHaveBeenCalledWith(
      "/auth/signin?return_to=%2Fpricing%3Fcheckout%3Dyear",
    );
    expect(apiCalls.map(([path]) => path)).toEqual(["/billing/availability"]);
  });

  it("sells Team by the seat once it is on sale", async () => {
    checkoutAvailable = true;
    teamAvailable = true;
    render(<PricingPage />);

    fireEvent.change(await screen.findByLabelText(/^Seats, counting yours/), {
      target: { value: "4" },
    });
    expect(screen.getByText("$48 a month or $480 a year")).toBeInTheDocument();
    expect(screen.queryByText("Coming soon")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Go Team monthly" }));

    expect(push).toHaveBeenCalledWith(
      `/auth/signin?return_to=${encodeURIComponent("/pricing?checkout=month&plan=team&seats=4")}`,
    );
  });

  it("suggests a seat for each co-author a lapsed plan made read-only", async () => {
    checkoutAvailable = true;
    teamAvailable = true;
    user = { id: "u1" };
    coAuthorsOverLimit = 3;

    render(<PricingPage />);

    await waitFor(() =>
      expect(screen.getByLabelText(/^Seats, counting yours/)).toHaveValue(4),
    );
  });

  it("starts only the Team checkout when a visitor who chose it comes back signed in", async () => {
    checkoutAvailable = true;
    teamAvailable = true;
    user = { id: "u1" };
    searchParams = new URLSearchParams("checkout=year&plan=team&seats=4");
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });

    render(<PricingPage />);

    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
    expect(apiCalls.filter(([path]) => path === "/billing/checkout")).toEqual([
      [
        "/billing/checkout",
        {
          method: "POST",
          body: JSON.stringify({ interval: "year", plan: "TEAM", seats: 4 }),
        },
      ],
    ]);
    vi.unstubAllGlobals();
  });

  it("starts the chosen checkout when a visitor comes back signed in", async () => {
    checkoutAvailable = true;
    user = { id: "u1" };
    searchParams = new URLSearchParams("checkout=month");
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });

    render(<PricingPage />);

    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith(
        "https://checkout.stripe.com/c/pay/cs_test_1",
      ),
    );
    expect(apiCalls).toEqual([
      ["/billing/availability", undefined],
      [
        "/billing/checkout",
        { method: "POST", body: JSON.stringify({ interval: "month" }) },
      ],
    ]);
    expect(replace).toHaveBeenCalledWith("/pricing", { scroll: false });
    vi.unstubAllGlobals();
  });
});
