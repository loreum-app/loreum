import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  BillingSummary,
  PlanLimits,
  Project,
  WorldTemplateSummary,
} from "@loreum/types";
import { ApiError, api } from "@/lib/api";
import {
  installMatchMedia,
  installThemeRuntime,
  resetThemeDom,
} from "@/lib/themes/test-support";
import NewWorldPage from "./page";

const push = vi.fn();
const replace = vi.fn();
let search = "";
let user: { id: string } | null = { id: "u1" };

// One router object, as Next.js gives every render.
const router = { push, replace };

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(search),
}));

vi.mock("@/lib/use-imports-available", () => ({
  useImportsAvailable: () => true,
}));

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user, loading: false }),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const mockedApi = vi.mocked(api);

const CREATED: Project = {
  id: "p2",
  name: "Second World",
  slug: "second-world",
  description: null,
  visibility: "PRIVATE",
  ownerId: "u1",
  usePronouns: false,
  kind: "STORY",
  playersSeePartySheets: true,
  playersSeeNpcSheets: false,
  playersSeeStoryboard: false,
  theme: "loreum",
  creditKind: "NONE",
  creditName: null,
  creditUrl: null,
  grandfathered: false,
  readOnlySince: null,
  createdAt: "2026-09-16T00:00:00.000Z",
  updatedAt: "2026-09-16T00:00:00.000Z",
};

const CAMPAIGN: WorldTemplateSummary = {
  key: "5e-campaign",
  version: 1,
  name: "5e campaign",
  summary: "A tabletop campaign compatible with fifth edition.",
  attribution: "This work includes material from the SRD 5.2.1.",
  worldKind: "TABLETOP",
  customTypes: [{ name: "Spells", icon: "sparkles", color: "#8b5cf6" }],
  firstEntities: [
    {
      type: "CHARACTER",
      kind: "Player character",
      prompt: "Who is in the party?",
      placeholder: "Type a name, then press Enter",
    },
    {
      type: "LOCATION",
      kind: "Town",
      prompt: "Where does the adventure start?",
      placeholder: "Type a place, then press Enter",
    },
  ],
};

const FREE_LIMITS: PlanLimits = {
  maxProjects: 1,
  historyRetentionDays: 7,
  minHistoryEntries: 100,
  maxHistoryEntries: 2_000,
  maxImageStorageBytes: 250 * 1024 ** 2,
  addonBlockBytes: null,
  playersPerWorldPerSeat: 3,
  includesAuthors: false,
};

function freeAccount(overrides: Partial<BillingSummary>): BillingSummary {
  return {
    billingEnabled: true,
    plan: "FREE",
    planSource: "free",
    complimentary: null,
    effectivePlan: "FREE",
    features: { mcp: true, api_keys: true, public_wiki: true },
    limits: FREE_LIMITS,
    planLimits: FREE_LIMITS,
    imageStorage: { usedBytes: 0, limitBytes: 250 * 1024 ** 2, source: "plan" },
    subscription: null,
    teamSeats: null,
    teamAvailable: false,
    canManageBilling: false,
    overLimit: null,
    historyCut: null,
    membersOverLimit: null,
    worldAllowance: { limit: 1, used: 0 },
    ...overrides,
  };
}

const BILLING_OFF = freeAccount({
  billingEnabled: false,
  worldAllowance: null,
});

/**
 * Answers the page's reads: the templates, the billing summaries in turn
 * (the last repeats), and whether checkout is sold. Writes go to `write`.
 */
function serve({
  billing = [BILLING_OFF],
  checkout = false,
  write = async () => CREATED,
}: {
  billing?: BillingSummary[];
  checkout?: boolean;
  write?: (path: string, init?: RequestInit) => Promise<unknown>;
} = {}) {
  let billingReads = 0;
  mockedApi.mockImplementation(async (path, init) => {
    if (init?.method === "POST") return write(path, init);
    if (path === "/templates") return [CAMPAIGN];
    if (path === "/billing/me") {
      return billing[Math.min(billingReads++, billing.length - 1)];
    }
    if (path === "/billing/availability") return { checkout, team: false };
    throw new Error(`unexpected ${path}`);
  });
}

function writes() {
  return mockedApi.mock.calls
    .filter(([, init]) => init?.method === "POST")
    .map(([path, init]) => [path, JSON.parse(String(init?.body))]);
}

async function renderPage() {
  render(<NewWorldPage />);
  return screen.findByLabelText("Name");
}

function nameWorld(name = "Second World") {
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: name } });
}

function enterName(label: string, text: string) {
  const box = screen.getByLabelText(label);
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
}

beforeEach(() => {
  mockedApi.mockReset();
  push.mockReset();
  replace.mockReset();
  search = "";
  user = { id: "u1" };
  localStorage.clear();
  // The site's boot script installs the theme runtime the page uses.
  resetThemeDom();
  installMatchMedia(false);
  installThemeRuntime("/projects/new");
});

describe("NewWorldPage", () => {
  it("sends a signed-out visitor to sign up and back here with the same template", () => {
    user = null;
    search = "template=5e-campaign";

    render(<NewWorldPage />);

    expect(replace).toHaveBeenCalledWith(
      "/auth/signup?return_to=%2Fprojects%2Fnew%3Ftemplate%3D5e-campaign",
    );
    expect(mockedApi).not.toHaveBeenCalled();
  });

  it("creates a blank world and opens it", async () => {
    serve();
    await renderPage();
    nameWorld();
    fireEvent.click(screen.getByRole("button", { name: "Create world" }));

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/projects/second-world"),
    );
    expect(writes()).toEqual([
      [
        "/projects",
        {
          name: "Second World",
          visibility: "PRIVATE",
          theme: "loreum",
          kind: "STORY",
        },
      ],
    ]);
  });

  it("starts with the template named in the address chosen", async () => {
    search = "template=5e-campaign";
    serve();
    await renderPage();

    expect(screen.getByRole("radio", { name: "5e campaign" })).toBeChecked();
    expect(
      screen.getByText("This work includes material from the SRD 5.2.1."),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Who is in the party?")).toBeInTheDocument();
  });

  it("asks what the world is for, with the template's type chosen", async () => {
    serve();
    await renderPage();
    expect(screen.getByRole("radio", { name: /Story/ })).toBeChecked();

    fireEvent.click(screen.getByRole("radio", { name: "5e campaign" }));
    expect(screen.getByRole("radio", { name: /Tabletop game/ })).toBeChecked();

    fireEvent.click(screen.getByRole("radio", { name: "Blank world" }));
    expect(screen.getByRole("radio", { name: /Story/ })).toBeChecked();
  });

  it("says that only tabletop players get characters", async () => {
    serve();
    await renderPage();

    expect(
      screen.getByText(
        /Readers read the world and comment on it\. In a tabletop game, each Player plays the characters you give them\./,
      ),
    ).toBeInTheDocument();
  });

  it("creates a blank world of the type the owner picks", async () => {
    serve();
    await renderPage();
    nameWorld();
    fireEvent.click(screen.getByRole("radio", { name: /Video game/ }));
    fireEvent.click(screen.getByRole("button", { name: "Create world" }));

    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(writes()).toEqual([
      [
        "/projects",
        {
          name: "Second World",
          visibility: "PRIVATE",
          theme: "loreum",
          kind: "VIDEO_GAME",
        },
      ],
    ]);
  });

  it("starts blank when the address names a template that doesn't exist", async () => {
    search = "template=no-such-template";
    serve();
    await renderPage();

    expect(screen.getByRole("radio", { name: "Blank world" })).toBeChecked();
  });

  it("creates the world from the template, then each name entered, skipping repeats", async () => {
    search = "template=5e-campaign";
    serve({ write: async (path) => (path.endsWith("/worlds") ? CREATED : {}) });
    await renderPage();
    nameWorld();
    enterName("Who is in the party?", "Tamsin Reed");
    enterName("Who is in the party?", "  Brother Ash ");
    enterName("Who is in the party?", "tamsin reed");
    fireEvent.change(screen.getByLabelText("Where does the adventure start?"), {
      target: { value: "Phandalin" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create world" }));

    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(writes()).toEqual([
      [
        "/templates/5e-campaign/worlds",
        {
          name: "Second World",
          visibility: "PRIVATE",
          theme: "loreum",
          kind: "TABLETOP",
        },
      ],
      [
        "/projects/second-world/entities",
        { type: "CHARACTER", name: "Tamsin Reed", kind: "Player character" },
      ],
      [
        "/projects/second-world/entities",
        { type: "CHARACTER", name: "Brother Ash", kind: "Player character" },
      ],
      [
        "/projects/second-world/entities",
        { type: "LOCATION", name: "Phandalin", kind: "Town" },
      ],
    ]);
  });

  it("keeps Enter in a first-entry box from creating the world", async () => {
    search = "template=5e-campaign";
    serve();
    await renderPage();
    nameWorld();

    const party = screen.getByLabelText("Who is in the party?");
    fireEvent.change(party, { target: { value: "Tamsin Reed" } });
    // false: the handler cancelled Enter's default, the form submission.
    expect(fireEvent.keyDown(party, { key: "Enter" })).toBe(false);
    expect(writes()).toEqual([]);
  });

  it("keeps the created world and names the entries that couldn't be added", async () => {
    search = "template=5e-campaign";
    serve({
      write: async (path, init) => {
        if (path.endsWith("/worlds")) return CREATED;
        if (String(init?.body).includes("Bad|Name")) {
          throw new ApiError(400, {}, "Names can't contain |.");
        }
        return {};
      },
    });
    await renderPage();
    nameWorld();
    enterName("Where does the adventure start?", "Bad|Name");
    fireEvent.click(screen.getByRole("button", { name: "Create world" }));

    expect(
      await screen.findByText(
        "Your world was created, but some entries weren't added. Bad|Name: Names can't contain |.",
      ),
    ).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Open world" }));
    expect(push).toHaveBeenCalledWith("/projects/second-world");
  });

  it("shows the server's own message when the API refuses the world", async () => {
    serve({
      write: async () => {
        throw new ApiError(403, {}, "Your plan allows 1 project.");
      },
    });
    await renderPage();
    nameWorld();
    fireEvent.click(screen.getByRole("button", { name: "Create world" }));

    expect(
      await screen.findByText("Your plan allows 1 project."),
    ).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it("falls back to a generic message for failures that carry no API message", async () => {
    serve({
      write: async () => {
        throw new TypeError("Failed to fetch");
      },
    });
    await renderPage();
    nameWorld();
    fireEvent.click(screen.getByRole("button", { name: "Create world" }));

    expect(
      await screen.findByText("Couldn't create the world."),
    ).toBeInTheDocument();
  });

  it("sends the chosen theme and remembers it so the workspace opens in it", async () => {
    serve({ write: async () => ({ ...CREATED, theme: "fantasy" }) });
    await renderPage();
    nameWorld();
    fireEvent.click(screen.getByRole("radio", { name: /^Fantasy/ }));
    fireEvent.click(screen.getByRole("button", { name: "Create world" }));

    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(writes()).toEqual([
      [
        "/projects",
        {
          name: "Second World",
          visibility: "PRIVATE",
          theme: "fantasy",
          kind: "STORY",
        },
      ],
    ]);
    expect(JSON.parse(localStorage.getItem("loreum-project-themes")!)).toEqual({
      "second-world": "fantasy",
    });
  });

  it("shows the visibility by name with what it means", async () => {
    serve();
    await renderPage();

    expect(
      screen
        .getByLabelText("Visibility")
        .querySelector('[data-slot="select-value"]')?.textContent,
    ).toBe("Private");
    expect(
      screen.getByText(
        "Only you and the people you invite can see this world.",
      ),
    ).toBeInTheDocument();
  });

  it("restores what was entered on an earlier visit", async () => {
    serve();
    const { unmount } = render(<NewWorldPage />);
    await screen.findByLabelText("Name");
    nameWorld("Half-typed World");
    unmount();

    await renderPage();

    expect(screen.getByLabelText("Name")).toHaveValue("Half-typed World");
    expect(
      screen.getByText("Restored unsaved changes from your last visit."),
    ).toBeInTheDocument();
  });
});

describe("NewWorldPage plan step", () => {
  it("lets anyone create while billing is off and says plans aren't sold yet", async () => {
    serve({ billing: [BILLING_OFF], checkout: false });
    await renderPage();
    nameWorld();

    expect(
      screen.getByText(/Billing hasn't started yet, so during early access/),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Coming soon", { selector: "span" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Go Pro monthly" })).toBeNull();
    expect(screen.getByRole("button", { name: "Create world" })).toBeEnabled();
  });

  it("says players can join on every plan and Team isn't on sale, wherever plans are offered", async () => {
    serve();
    await renderPage();

    expect(
      screen.getByText(
        "Players can join worlds on every plan. Team, which gives co-authors and co-GMs a seat each, isn't on sale yet.",
      ),
    ).toBeInTheDocument();
  });

  it("lets a Free account with room create its world", async () => {
    serve({ billing: [freeAccount({})], checkout: true });
    await renderPage();
    nameWorld();

    expect(
      screen.getByText(
        "This world will be the one world your Free plan includes. Pro includes unlimited worlds if you want more later.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create world" })).toBeEnabled();
  });

  it("holds creation for a Free account at its limit and starts Pro checkout that returns here", async () => {
    search = "template=5e-campaign";
    serve({
      billing: [freeAccount({ worldAllowance: { limit: 1, used: 1 } })],
      checkout: true,
      write: async (path) => {
        if (path === "/billing/checkout") {
          throw new ApiError(502, {}, "Stripe is unavailable.");
        }
        return CREATED;
      },
    });
    await renderPage();
    nameWorld();

    expect(screen.getByRole("alert").textContent).toBe(
      "Your Free plan includes 1 world, and you have already created it. Choose Pro to create this world. What you entered on this page is kept while you check out.",
    );
    expect(screen.getByRole("button", { name: "Create world" })).toBeDisabled();

    fireEvent.click(
      await screen.findByRole("button", { name: "Go Pro monthly" }),
    );

    expect(await screen.findByText("Stripe is unavailable.")).toBeVisible();
    expect(writes()).toEqual([
      [
        "/billing/checkout",
        { interval: "month", returnTo: "/projects/new?template=5e-campaign" },
      ],
    ]);
  });

  // Runs on real time: the page reads the summary again after two seconds.
  it("enables creation once a finished checkout's plan reaches the account", async () => {
    search = "template=5e-campaign&checkout=success";
    serve({
      billing: [
        freeAccount({ worldAllowance: { limit: 1, used: 1 } }),
        freeAccount({
          plan: "PRO",
          effectivePlan: "PRO",
          worldAllowance: null,
        }),
      ],
      checkout: true,
    });
    await renderPage();
    nameWorld();

    expect(screen.getByRole("status").textContent).toBe(
      "Thanks for upgrading. Your Pro plan is being confirmed, which usually takes a few seconds.",
    );
    expect(screen.getByRole("button", { name: "Create world" })).toBeDisabled();

    expect(
      await screen.findByText(
        "Your Pro plan includes unlimited worlds.",
        undefined,
        { timeout: 4_000 },
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create world" })).toBeEnabled();
  }, 10_000);
});
