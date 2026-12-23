import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { AdminMetrics } from "@loreum/types";
import { api } from "@/lib/api";
import {
  installMatchMedia,
  installThemeRuntime,
  resetThemeDom,
} from "@/lib/themes/test-support";
import AdminPage from "./page";

let roles: string[] = [];

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    user: {
      id: "u1",
      email: "mara@example.com",
      username: "mara",
      displayName: "Mara Vell",
      avatarUrl: null,
      roles,
    },
    loading: false,
  }),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const WEEK_STARTS = [
  "2025-12-22",
  "2025-12-29",
  "2026-01-05",
  "2026-01-12",
  "2026-01-19",
  "2026-01-26",
  "2026-02-02",
  "2026-02-09",
  "2026-02-16",
  "2026-02-23",
  "2026-03-02",
  "2026-03-09",
  "2026-03-16",
  "2026-03-23",
  "2026-03-30",
  "2026-04-06",
  "2026-04-13",
  "2026-04-20",
  "2026-04-27",
  "2026-05-04",
  "2026-05-11",
  "2026-05-18",
  "2026-05-25",
  "2026-06-01",
  "2026-06-08",
  "2026-06-15",
];

const metrics: AdminMetrics = {
  generatedAt: "2026-06-17T12:00:00.000Z",
  users: { total: 150, newLast30Days: 24 },
  signUps: {
    last7Days: { current: 9, previous: 6 },
    last30Days: { current: 24, previous: 30 },
  },
  activeUsers: { last7Days: 41, last30Days: 77 },
  returningUsers: 52,
  usersWhoMadeChanges: {
    last7Days: { current: 18, previous: 18 },
    last30Days: { current: 40, previous: 0 },
  },
  aiConnections: { active: 12, usersWithActive: 10, connectedLast30Days: 3 },
  worlds: { total: 96, public: 14, createdLast30Days: 11 },
  imageStorage: {
    totalBytes: 3 * 1024 ** 3,
    originalBytes: 2.5 * 1024 ** 3,
    resizedBytes: 0.5 * 1024 ** 3,
    addedLast30DaysBytes: 200 * 1024 ** 2,
  },
  weeklySignUps: WEEK_STARTS.map((weekStart, i) => ({
    weekStart,
    count: i === 20 ? 14 : i === 25 ? 2 : 5,
  })),
  weeklyUsersWhoMadeChanges: WEEK_STARTS.map((weekStart) => ({
    weekStart,
    count: 0,
  })),
  funnel: {
    signedUp: 150,
    createdWorld: 90,
    worldWith10Entities: 45,
    worldWith50Entities: 9,
    connectedAiClient: 10,
  },
  signInProviders: [
    { provider: "google", users: 148, offered: true },
    { provider: "discord", users: 0, offered: true },
    { provider: "microsoft", users: 2, offered: false },
  ],
  topWorlds: [
    {
      visibility: "PUBLIC",
      name: "The Drowned Coast",
      slug: "drowned-coast",
      credit: { kind: "custom", name: "M. V. Quill", url: null },
      changesLast30Days: 320,
      entities: 140,
    },
    { visibility: "PRIVATE", changesLast30Days: 210, entities: 64 },
    {
      visibility: "PUBLIC",
      name: "Open Atlas",
      slug: "open-atlas",
      credit: null,
      changesLast30Days: 90,
      entities: 12,
    },
  ],
};

async function renderDashboard() {
  vi.mocked(api).mockImplementation(async (path: string) =>
    path === "/admin/metrics" ? metrics : [],
  );
  render(<AdminPage />);
  await screen.findByText("As of", { exact: false });
}

/** The tile whose label is exactly `label`. */
function tile(label: string): HTMLElement {
  const element = screen.getByText(label, { selector: "p" }).parentElement;
  if (!element) throw new Error(`No tile labelled ${label}`);
  return element;
}

describe("Admin page", () => {
  beforeEach(() => {
    roles = ["USER", "ADMIN"];
    vi.mocked(api).mockReset();
    // The not-found page resets the world theme through the theme runtime.
    resetThemeDom();
    installMatchMedia(false);
    installThemeRuntime("/admin");
  });

  it("shows the not-found page to an account without the admin role and never asks for the figures", () => {
    roles = ["USER"];
    render(<AdminPage />);
    expect(
      screen.getByRole("heading", { name: /This page isn.t on the map/ }),
    ).toBeInTheDocument();
    expect(api).not.toHaveBeenCalled();
  });

  it("loads the figures from the admin metrics endpoint", async () => {
    await renderDashboard();
    expect(api).toHaveBeenCalledWith("/admin/metrics");
  });

  it("shows sign-ups with their change from the period before", async () => {
    await renderDashboard();
    expect(tile("Sign-ups, last 7 days")).toHaveTextContent(
      "Sign-ups, last 7 days9+3 (+50%) vs the 7 days before (6)",
    );
    expect(tile("Sign-ups, last 30 days")).toHaveTextContent(
      "Sign-ups, last 30 days24-6 (-20%) vs the 30 days before (30)",
    );
  });

  it("shows an unchanged count, and a rise from nothing without a percentage", async () => {
    await renderDashboard();
    expect(tile("Users who made changes, last 7 days")).toHaveTextContent(
      "Users who made changes, last 7 days18No change from the 7 days before (18)",
    );
    expect(tile("Users who made changes, last 30 days")).toHaveTextContent(
      "Users who made changes, last 30 days40+40 vs the 30 days before (0)",
    );
  });

  it("says why active users have no earlier figure", async () => {
    await renderDashboard();
    expect(tile("Active users, last 7 days")).toHaveTextContent(
      "Active users, last 7 days41Signed in or used the appOnly each account's latest visit is kept, so there is no earlier figure.",
    );
  });

  it("shows totals with their growth over the last 30 days", async () => {
    await renderDashboard();
    expect(tile("Accounts")).toHaveTextContent(
      "Accounts150+24 in the last 30 days",
    );
    expect(tile("Worlds")).toHaveTextContent(
      "Worlds96+11 created in the last 30 days",
    );
    expect(tile("Public worlds")).toHaveTextContent(
      "Public worlds14Listed in the worlds directoryChanges to a world's visibility are not recorded, so there is no earlier figure.",
    );
    expect(tile("AI client connections")).toHaveTextContent(
      "AI client connections1210 accounts connected+3 connected in the last 30 days",
    );
    expect(tile("Image storage")).toHaveTextContent(
      "Image storage3 GB2.5 GB originals, 512 MB resized copies+200 MB uploaded in the last 30 days",
    );
  });

  it("shows each funnel step's share of sign-ups and of the step above", async () => {
    await renderDashboard();
    const steps = within(screen.getByRole("list", { name: "Funnel steps" }))
      .getAllByRole("listitem")
      .map((item) => item.textContent);
    expect(steps).toEqual([
      "Signed up150Every account",
      "Created a world9060% of sign-ups, 60% of the step above",
      "Has a world with 10+ entities4530% of sign-ups, 50% of the step above",
      "Has a world with 50+ entities96% of sign-ups, 20% of the step above",
      "Connected an AI client107% of sign-ups",
    ]);
  });

  it("lists every offered sign-in provider with its account count, including one nobody uses yet, and marks a provider no longer offered", async () => {
    await renderDashboard();
    const providers = within(
      screen.getByRole("list", { name: "Sign-in providers" }),
    )
      .getAllByRole("listitem")
      .map((item) => item.textContent);
    expect(providers).toEqual([
      "Google148",
      "Discord0",
      "MicrosoftNot offered2",
    ]);
  });

  it("names a public world by its wiki credit with a link to its wiki and shows a private one by its counts only", async () => {
    await renderDashboard();
    const table = screen.getByRole("table", { name: "Most active worlds" });
    const rows = within(table)
      .getAllByRole("row")
      .slice(1)
      .map((row) =>
        within(row)
          .getAllByRole("cell")
          .map((cell) => cell.textContent),
      );
    expect(rows).toEqual([
      ["The Drowned Coastdrowned-coast", "By M. V. Quill", "320", "140"],
      ["Private world", "Not shown", "210", "64"],
      ["Open Atlasopen-atlas", "No credit", "90", "12"],
    ]);
    expect(
      screen.getByRole("link", { name: "The Drowned Coast" }),
    ).toHaveAttribute("href", "/worlds/drowned-coast");
  });

  it("reads out a week's sign-ups when the pointer is over its column", async () => {
    await renderDashboard();
    const chart = screen.getByRole("group", { name: /^Sign-ups, by week/ });
    const columns = within(chart).getAllByTestId("week-column");
    expect(columns).toHaveLength(26);

    fireEvent.pointerEnter(columns[20]!);
    expect(chart).toHaveTextContent("14 sign-upsWeek of May 11");

    fireEvent.pointerEnter(columns[25]!);
    expect(chart).toHaveTextContent("2 sign-upsThis week so far");
  });
});
