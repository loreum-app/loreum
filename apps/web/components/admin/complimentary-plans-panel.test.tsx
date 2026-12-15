import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type {
  AdminAccountPlan,
  AdminComplimentaryPlanListing,
} from "@loreum/types";
import { api } from "@/lib/api";
import { ComplimentaryPlansPanel } from "./complimentary-plans-panel";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const ryan = {
  id: "u-ryan",
  username: "ryan-dm",
  email: "ryan@example.test",
  name: "Ryan",
};

const listing: AdminComplimentaryPlanListing = {
  id: "comp-1",
  plan: "PRO",
  seats: 1,
  endsAt: "2027-03-01T00:00:00.000Z",
  note: "D&D tester",
  grantedBy: "site-admin",
  createdAt: "2027-01-01T12:00:00.000Z",
  account: { id: ryan.id, username: ryan.username, email: ryan.email },
  alsoPaying: true,
};

const freeAccount: AdminAccountPlan = {
  account: { ...ryan, plan: "FREE", planSource: "free" },
  complimentary: null,
  paidSubscription: null,
  history: [],
};

const compedAccount: AdminAccountPlan = {
  account: { ...ryan, plan: "PRO", planSource: "complimentary" },
  complimentary: {
    id: "comp-1",
    plan: "PRO",
    seats: 1,
    endsAt: "2027-03-01T00:00:00.000Z",
    note: "D&D tester",
    grantedBy: "site-admin",
    createdAt: "2027-01-01T12:00:00.000Z",
  },
  paidSubscription: {
    plan: "PRO",
    status: "ACTIVE",
    currentPeriodEnd: "2027-01-15T12:00:00.000Z",
    cancelAtPeriodEnd: false,
  },
  history: [
    {
      id: "a1",
      action: "complimentary_plan.granted",
      actor: "site-admin",
      details: {},
      createdAt: "2027-01-01T12:00:00.000Z",
    },
  ],
};

function routeApi(routes: Record<string, unknown>) {
  vi.mocked(api).mockImplementation(async (path: string, options) => {
    const key = `${options?.method ?? "GET"} ${path}`;
    if (!(key in routes)) throw new Error(`Unexpected request ${key}`);
    return routes[key];
  });
}

describe("ComplimentaryPlansPanel", () => {
  beforeEach(() => {
    vi.mocked(api).mockReset();
  });

  it("lists active complimentary plans and flags an account that also pays", async () => {
    routeApi({ "GET /admin/complimentary-plans": [listing] });
    render(<ComplimentaryPlansPanel />);

    const table = await screen.findByRole("table", {
      name: "Active complimentary plans",
    });
    const cells = within(within(table).getAllByRole("row")[1]!)
      .getAllByRole("cell")
      .map((cell) => cell.textContent);
    expect(cells).toEqual([
      "ryan-dmryan@example.test",
      "ProAlso paying in Stripe",
      "Until March 1, 2027",
      "D&D tester",
      "Open",
    ]);
  });

  it("finds an account and grants it Pro until a chosen day with a note", async () => {
    routeApi({
      "GET /admin/complimentary-plans": [],
      "GET /admin/accounts?q=ryan": [
        { ...ryan, plan: "FREE", planSource: "free" },
      ],
      "GET /admin/accounts/u-ryan/plan": freeAccount,
      "PUT /admin/accounts/u-ryan/complimentary-plan": compedAccount,
    });
    render(<ComplimentaryPlansPanel />);

    fireEvent.change(screen.getByLabelText("Username or email"), {
      target: { value: "ryan" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    const matches = await screen.findByRole("list", {
      name: "Matching accounts",
    });
    fireEvent.click(within(matches).getByRole("button", { name: "Open" }));
    await screen.findByText("Free");

    fireEvent.change(screen.getByLabelText("Ends on (optional)"), {
      target: { value: "2027-03-01" },
    });
    fireEvent.change(screen.getByLabelText("Private note"), {
      target: { value: " D&D tester " },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Grant complimentary plan" }),
    );

    await screen.findByText("Pro (complimentary, until March 1, 2027)");
    expect(api).toHaveBeenCalledWith(
      "/admin/accounts/u-ryan/complimentary-plan",
      {
        method: "PUT",
        body: JSON.stringify({
          plan: "PRO",
          seats: 1,
          endsAt: "2027-03-01T00:00:00.000Z",
          note: "D&D tester",
        }),
      },
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "This account also pays for Pro in Stripe. Loreum leaves the subscription running; cancel or refund it in the Stripe dashboard if the complimentary plan replaces it.",
    );
    expect(
      within(screen.getByRole("list", { name: "Admin history" })).getByRole(
        "listitem",
      ),
    ).toHaveTextContent(/: site-admin granted a complimentary plan\.$/);
  });
});
