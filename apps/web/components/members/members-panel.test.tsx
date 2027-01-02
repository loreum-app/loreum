import type { ComponentProps } from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ChangeQuote,
  MemberAllowance,
  Project,
  WorldInviteView,
  WorldMembersResponse,
  WorldMemberView,
} from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { ProjectProvider } from "@/lib/project-context";
import { MembersPanel } from "./members-panel";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const mockedApi = vi.mocked(api);

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  router.push.mockClear();
  vi.unstubAllGlobals();
});

const SALTMERE: Project = {
  id: "project-1",
  name: "Saltmere",
  slug: "saltmere",
  description: null,
  visibility: "PRIVATE",
  ownerId: "dana",
  usePronouns: false,
  kind: "TABLETOP",
  playersSeePartySheets: true,
  playersSeeNpcSheets: false,
  playersSeeStoryboard: false,
  theme: "loreum",
  creditKind: "NONE",
  creditName: null,
  creditUrl: null,
  grandfathered: false,
  readOnlySince: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

function person(
  overrides: Partial<WorldMemberView> &
    Pick<WorldMemberView, "userId" | "name" | "role">,
): WorldMemberView {
  return {
    id: overrides.role === "OWNER" ? null : `m-${overrides.userId}`,
    username: overrides.userId,
    email: `${overrides.userId}@example.com`,
    avatarUrl: null,
    isAdmin: overrides.role === "OWNER",
    usesSeat: overrides.role !== "PLAYER",
    status: "ACTIVE",
    characters: [],
    abilities: { comment: true, partyNotes: true, connectAi: false },
    joinedAt: "2026-12-01T00:00:00.000Z",
    overLimit: null,
    ...overrides,
  };
}

const DANA = person({ userId: "dana", name: "Dana Whitlock", role: "OWNER" });
const RAVI = person({
  userId: "ravi",
  name: "Ravi Menon",
  role: "AUTHOR",
  isAdmin: true,
});
const PRIYA = person({ userId: "priya", name: "Priya Shah", role: "AUTHOR" });
const MIRA = person({
  userId: "mira",
  name: "Mira Okafor",
  role: "PLAYER",
  characters: [{ id: "kael", slug: "kael", name: "Kael" }],
});

/** What the API says a change costs. */
const QUOTE: ChangeQuote = {
  prorationDate: 1_798_000_000,
  dueNow: 630,
  tax: 30,
  creditUsed: 0,
  credit: 0,
  renewsAt: "2027-01-15T12:00:00.000Z",
};

function membersResponse(
  viewer: WorldMembersResponse["viewer"],
  overrides: Partial<WorldMembersResponse> = {},
): WorldMembersResponse {
  return {
    world: { slug: "saltmere", name: "Saltmere", kind: "TABLETOP" },
    viewer,
    members: [DANA, RAVI, PRIYA, MIRA],
    invites: [],
    // The API tells only the owner about the plan.
    allowance:
      viewer.role === "OWNER"
        ? {
            billingEnabled: true,
            plan: "TEAM",
            planSource: "paid",
            paidPlan: { plan: "TEAM", interval: "month", seats: 3, blocks: 0 },
            teamPlanAvailable: true,
            includesAuthors: true,
            authorSeats: { used: 2, total: 2 },
            players: { used: 1, held: 0, limit: 30 },
          }
        : null,
    playerPlaces: viewer.isAdmin ? { used: 1, held: 0, limit: 30 } : null,
    limitNotice: null,
    ...overrides,
  };
}

function serve(response: WorldMembersResponse) {
  mockedApi.mockImplementation(async (path) => {
    if (path === "/projects/saltmere/members") return response;
    if (path === "/projects/saltmere/members/m-mira/preview") return undefined;
    if (path === "/projects/saltmere/entities?type=CHARACTER") {
      return [{ id: "kael", slug: "kael", name: "Kael" }];
    }
    throw new Error(`unexpected request ${path}`);
  });
}

function renderPanel(props: ComponentProps<typeof MembersPanel> = {}) {
  return render(
    <ProjectProvider value={{ project: SALTMERE, setProject: () => {} }}>
      <MembersPanel {...props} />
    </ProjectProvider>,
  );
}

describe("MembersPanel", () => {
  beforeEach(() => {
    mockedApi.mockReset();
  });

  it("shows the owner every member with game role names, seats, and places", async () => {
    serve(membersResponse({ userId: "dana", role: "OWNER", isAdmin: true }));
    renderPanel();

    const table = await screen.findByRole("table");
    const rows = within(table).getAllByRole("row").slice(1);
    expect(
      rows.map((row) =>
        within(row)
          .getAllByRole("cell")
          .slice(1, 2)
          .map((cell) => cell.textContent),
      ),
    ).toEqual([["Owner"], ["GM"], ["GM"], ["Player"]]);
    expect(screen.getByText("3 of 3")).toBeInTheDocument();
    expect(screen.getByText("1 of 30")).toBeInTheDocument();
    expect(screen.getByText("Kael")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Invite" })).toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: "Admin rights for Ravi Menon" }),
    ).toBeInTheDocument();
  });

  it("gives a GM without admin rights a list that names who can make changes, where they can only view the world as a player", async () => {
    serve(membersResponse({ userId: "priya", role: "AUTHOR", isAdmin: false }));
    renderPanel();

    expect(
      await screen.findByText(/Dana and Ravi can invite people\./),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Invite" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(
      screen
        .getAllByRole("button", { name: /^Actions for/ })
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Actions for Mira Okafor"]);

    fireEvent.click(
      screen.getByRole("button", { name: "Actions for Mira Okafor" }),
    );
    expect(
      (await screen.findAllByRole("menuitem")).map((item) => item.textContent),
    ).toEqual(["View as Mira Okafor"]);
  });

  it("views the world as a player from their row and reloads the world", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    serve(membersResponse({ userId: "dana", role: "OWNER", isAdmin: true }));
    renderPanel();

    fireEvent.click(
      await screen.findByRole("button", { name: "Actions for Mira Okafor" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "View as Mira Okafor" }),
    );

    // The API starts the picture preview first (see lib/view-as.ts).
    await waitFor(() => expect(assign).toHaveBeenCalled());
    expect(
      mockedApi.mock.calls.filter(([, init]) => init?.method === "PUT"),
    ).toEqual([
      ["/projects/saltmere/members/m-mira/preview", { method: "PUT" }],
    ]);
    expect(sessionStorage.getItem("loreum:view-as:saltmere")).toBe("m-mira");
    expect(assign.mock.calls).toEqual([["/projects/saltmere"]]);
  });

  it("lets an admin GM manage players but not other GMs", async () => {
    serve(membersResponse({ userId: "ravi", role: "AUTHOR", isAdmin: true }));
    renderPanel();

    expect(
      await screen.findByRole("button", { name: "Actions for Mira Okafor" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Actions for Priya Shah" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("switch", { name: /^Admin rights/ }),
    ).not.toBeInTheDocument();
  });

  it("shows a GM without admin rights a player's rights as words", async () => {
    serve(
      membersResponse(
        { userId: "priya", role: "AUTHOR", isAdmin: false },
        {
          members: [
            DANA,
            RAVI,
            PRIYA,
            {
              ...MIRA,
              abilities: { comment: true, partyNotes: false, connectAi: true },
            },
          ],
        },
      ),
    );
    renderPanel();

    expect(
      await screen.findByText("Comment on · Party notes off · AI apps on"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  });

  it("tells the owner who becomes read-only when the plan no longer covers everyone", async () => {
    serve(
      membersResponse(
        { userId: "dana", role: "OWNER", isAdmin: true },
        {
          members: [
            DANA,
            { ...RAVI, overLimit: { kept: true, staysActive: true } },
            { ...PRIYA, overLimit: { kept: false, staysActive: false } },
            MIRA,
          ],
          limitNotice: {
            readOnlyAfter: "2027-01-31T12:00:00.000Z",
            passed: false,
            authors: { limit: 1, count: 2 },
            players: null,
          },
        },
      ),
    );
    renderPanel();

    const notice = await screen.findByRole("status");
    expect(notice).toHaveTextContent(
      "Your plan has 1 seat for GMs, and your worlds have 2.",
    );
    const table = screen.getByRole("table");
    const statuses = within(table)
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row).getAllByRole("cell")[4]!.textContent);
    expect(statuses).toEqual([
      "Active",
      "ActiveKept active by you",
      `ActiveRead-only from ${new Date("2027-01-31T12:00:00.000Z").toLocaleDateString(undefined, { day: "numeric", month: "short" })}`,
      "Active",
    ]);
  });

  it("shows an admin GM the notice in the owner's name, without the plan link", async () => {
    serve(
      membersResponse(
        { userId: "ravi", role: "AUTHOR", isAdmin: true },
        {
          members: [
            DANA,
            { ...RAVI, overLimit: { kept: true, staysActive: true } },
            { ...PRIYA, overLimit: { kept: false, staysActive: false } },
            MIRA,
          ],
          limitNotice: {
            readOnlyAfter: "2027-01-31T12:00:00.000Z",
            passed: false,
            authors: { limit: 1, count: 2 },
            players: null,
          },
        },
      ),
    );
    renderPanel();

    const notice = await screen.findByRole("status");
    expect(notice).toHaveTextContent(
      "Dana's plan has 1 seat for GMs, and Dana's worlds have 2.",
    );
    expect(notice).toHaveTextContent("Dana chooses who stays active");
    expect(
      within(notice).queryByRole("link", { name: "Change your plan" }),
    ).toBeNull();
    expect(screen.getByText("Kept active by Dana")).toBeInTheDocument();
  });

  it("names a story world's roles Author and Reader", async () => {
    serve(
      membersResponse(
        { userId: "dana", role: "OWNER", isAdmin: true },
        { world: { slug: "saltmere", name: "Saltmere", kind: "STORY" } },
      ),
    );
    renderPanel();

    await screen.findByRole("table");
    expect(screen.getAllByText("Author")).toHaveLength(2);
    expect(screen.getByText("Reader")).toBeInTheDocument();
    expect(
      screen.getByText(/so does every Author in your worlds/),
    ).toBeInTheDocument();
  });

  const SAM_INVITE: WorldInviteView = {
    id: "inv-1",
    role: "PLAYER",
    isAdmin: false,
    email: "sam@example.com",
    character: null,
    url: "http://localhost:3420/invite/lrmi_sam",
    sendFailed: false,
    expiresAt: "2026-12-24T00:00:00.000Z",
    createdAt: "2026-12-17T00:00:00.000Z",
    createdBy: "Dana Whitlock",
  };

  it("shows a pending invite by its address, and says when its email couldn't be sent", async () => {
    serve(
      membersResponse(
        { userId: "dana", role: "OWNER", isAdmin: true },
        { invites: [{ ...SAM_INVITE, sendFailed: true }] },
      ),
    );
    renderPanel();

    const row = (await screen.findByText("sam@example.com")).closest("tr")!;
    expect(
      within(row).getByText("Invited by Dana Whitlock"),
    ).toBeInTheDocument();
    expect(
      within(row).getByText(
        "The email couldn't be sent yet. You can copy the link from the actions menu.",
      ),
    ).toBeInTheDocument();
  });

  it("emails an invite to the address typed and says it was sent, with the link to copy", async () => {
    const response = membersResponse({
      userId: "dana",
      role: "OWNER",
      isAdmin: true,
    });
    mockedApi.mockImplementation(async (path, init) => {
      if (init?.method === "POST") {
        return {
          url: "http://localhost:3420/invite/lrmi_abc",
          invite: { ...SAM_INVITE, id: "inv-2" },
          emailSent: true,
        };
      }
      if (path === "/projects/saltmere/members") return response;
      return [];
    });
    renderPanel();

    fireEvent.click(await screen.findByRole("button", { name: "Invite" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByLabelText(/Name/)).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText("Uses")).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Email"), {
      target: { value: " sam@example.com " },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Send invite" }),
    );

    expect(
      await screen.findByRole("heading", {
        name: "Invite sent to sam@example.com",
      }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("invite-link")).toHaveTextContent(
      "http://localhost:3420/invite/lrmi_abc",
    );
    expect(screen.getByText(/They'll join as a Player/)).toBeInTheDocument();
    expect(mockedApi).toHaveBeenCalledWith(
      "/projects/saltmere/members/invites",
      {
        method: "POST",
        body: JSON.stringify({
          role: "PLAYER",
          email: "sam@example.com",
          expiresInDays: 7,
        }),
      },
    );
  });

  it("opens the invite form when a link to the page asks for it", async () => {
    serve(membersResponse({ userId: "dana", role: "OWNER", isAdmin: true }));
    renderPanel({ startInviting: true });

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Email")).toBeInTheDocument();
  });

  it("asks for an address before sending an invite", async () => {
    serve(membersResponse({ userId: "dana", role: "OWNER", isAdmin: true }));
    renderPanel();

    fireEvent.click(await screen.findByRole("button", { name: "Invite" }));
    const dialog = await screen.findByRole("dialog");

    expect(within(dialog).getByLabelText("Email")).toBeRequired();
    expect(
      within(dialog).getByRole("button", { name: "Send invite" }),
    ).toBeDisabled();
  });

  it("tells the inviter to copy the link when the server sends no email", async () => {
    const response = membersResponse({
      userId: "dana",
      role: "OWNER",
      isAdmin: true,
    });
    mockedApi.mockImplementation(async (path, init) => {
      if (init?.method === "POST") {
        return {
          url: "http://localhost:3420/invite/lrmi_abc",
          invite: SAM_INVITE,
          emailSent: false,
        };
      }
      if (path === "/projects/saltmere/members") return response;
      return [];
    });
    renderPanel();

    fireEvent.click(await screen.findByRole("button", { name: "Invite" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Email"), {
      target: { value: "sam@example.com" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Send invite" }),
    );

    expect(
      await screen.findByText(
        /Copy this link and send it to sam@example\.com\./,
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: /Invite sent/ }),
    ).not.toBeInTheDocument();
  });

  it("resends a pending invite", async () => {
    const response = membersResponse(
      { userId: "dana", role: "OWNER", isAdmin: true },
      { invites: [SAM_INVITE] },
    );
    mockedApi.mockImplementation(async (path, init) => {
      if (init?.method === "POST") {
        return {
          url: "http://localhost:3420/invite/lrmi_sam",
          invite: SAM_INVITE,
          emailSent: true,
        };
      }
      if (path === "/projects/saltmere/members") return response;
      return [];
    });
    renderPanel();

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Actions for sam@example.com",
      }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Resend invite" }),
    );
    const confirm = await screen.findByRole("dialog");
    expect(confirm).toHaveTextContent(
      "Loreum emails the invite link to sam@example.com again.",
    );
    fireEvent.click(
      within(confirm).getByRole("button", { name: "Resend invite" }),
    );

    expect(
      await screen.findByRole("heading", {
        name: "Invite sent to sam@example.com",
      }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("invite-link")).toHaveTextContent(
      "http://localhost:3420/invite/lrmi_sam",
    );
    expect(mockedApi).toHaveBeenCalledWith(
      "/projects/saltmere/members/invites/inv-1/resend",
      { method: "POST" },
    );
  });

  it("copies a pending invite's link from its menu", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    serve(
      membersResponse(
        { userId: "dana", role: "OWNER", isAdmin: true },
        { invites: [SAM_INVITE] },
      ),
    );
    renderPanel();

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Actions for sam@example.com",
      }),
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Copy link" }));

    expect(
      await screen.findByRole("menuitem", { name: "Link copied" }),
    ).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith(SAM_INVITE.url);
    vi.unstubAllGlobals();
  });

  it("tells the owner while every seat is taken whom they can still invite, and offers another seat", async () => {
    serve(membersResponse({ userId: "dana", role: "OWNER", isAdmin: true }));
    renderPanel();

    fireEvent.click(await screen.findByRole("button", { name: "Invite" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("radio", { name: /^GM/ }));

    expect(within(dialog).getByTestId("seat-note")).toHaveTextContent(
      "Every seat is taken. You can only invite someone who already has one in another of your worlds.",
    );
    expect(
      within(dialog).getByRole("button", { name: "Add a seat" }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: "Send invite" }),
    ).toBeInTheDocument();
  });

  describe("the Team plan's seats", () => {
    const asOwner = { userId: "dana", role: "OWNER", isAdmin: true } as const;
    /** A paid Team plan unless `allowance` says otherwise. */
    const teamPlan = (
      allowance: Partial<MemberAllowance>,
      overrides: Partial<WorldMembersResponse> = {},
      interval: "month" | "year" = "month",
    ): WorldMembersResponse => {
      const response = membersResponse(asOwner, overrides);
      const seats = allowance.authorSeats ?? response.allowance!.authorSeats;
      return {
        ...response,
        allowance: {
          ...response.allowance!,
          paidPlan:
            allowance.planSource === "complimentary"
              ? null
              : { plan: "TEAM", interval, seats: 1 + seats.total, blocks: 0 },
          ...allowance,
        },
      };
    };
    /** The plan that changes to seats name, as the page shows it. */
    const shown = (currentSeats: number, currentInterval = "month") => ({
      currentPlan: "TEAM",
      currentInterval,
      currentSeats,
      currentBlocks: 0,
    });
    const agreed = { prorationDate: 1_798_000_000, dueNow: 630, credit: 0 };
    const sentChanges = () =>
      mockedApi.mock.calls
        .filter(([path]) => path === "/billing/change")
        .map(([, options]) => JSON.parse(String(options?.body)));

    /** Presses a dialog's button once the price has loaded. */
    async function agree(dialog: HTMLElement, name: string) {
      const button = within(dialog).getByRole("button", { name });
      await waitFor(() => expect(button).toBeEnabled());
      fireEvent.click(button);
    }

    it("adds a seat after showing the new price, then loads the page again", async () => {
      let total = 2;
      mockedApi.mockImplementation(async (path, options) => {
        if (path === "/billing/change/preview") return QUOTE;
        if (path === "/billing/change") {
          total = JSON.parse(String(options?.body)).seats - 1;
          return { subscription: { plan: "TEAM" } };
        }
        if (path === "/projects/saltmere/members") {
          return teamPlan({ authorSeats: { used: 2, total } });
        }
        return [];
      });
      renderPanel();
      expect(await screen.findByText("$36 a month")).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Remove a seat" }),
      ).toBeDisabled();

      fireEvent.click(screen.getByRole("button", { name: "Add a seat" }));
      const dialog = await screen.findByRole("dialog", { name: "Add a seat?" });
      expect(dialog).toHaveTextContent(
        "Your plan goes from $36 a month to $48 a month, plus tax.",
      );
      expect(await within(dialog).findByText(/^You pay/)).toHaveTextContent(
        "You pay $6.30 now, including $0.30 tax.",
      );
      expect(sentChanges()).toEqual([]);
      await agree(dialog, "Add seat");

      expect(await screen.findByText("$48 a month")).toBeInTheDocument();
      expect(screen.getByText("3 of 4")).toBeInTheDocument();
      expect(sentChanges()).toEqual([
        { change: "seats", seats: 4, ...shown(3), ...agreed },
      ]);
    });

    it("prices a yearly plan by the year and removes a free seat", async () => {
      mockedApi.mockImplementation(async (path) =>
        path === "/projects/saltmere/members"
          ? teamPlan({ authorSeats: { used: 2, total: 3 } }, {}, "year")
          : path === "/billing/change/preview"
            ? { ...QUOTE, dueNow: 0, tax: 0, credit: 4200 }
            : path === "/billing/change"
              ? { subscription: { plan: "TEAM" } }
              : [],
      );
      renderPanel();
      expect(await screen.findByText("$480 a year")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Remove a seat" }));
      const dialog = await screen.findByRole("dialog");
      expect(dialog).toHaveTextContent(
        "Your plan goes from $480 a year to $360 a year",
      );
      expect(await within(dialog).findByText(/^You get/)).toHaveTextContent(
        "You get $42.00 credit for your next payments.",
      );
      await agree(dialog, "Remove seat");

      await waitFor(() =>
        expect(sentChanges()).toEqual([
          {
            change: "seats",
            seats: 3,
            ...shown(4, "year"),
            ...agreed,
            dueNow: 0,
            credit: 4200,
          },
        ]),
      );
    });

    /**
     * The page shows `shown` seats besides the owner's while the plan has
     * `actual`, so the API refuses the first change.
     */
    function serveChangedSeats(used: number, shown: number, actual: number) {
      let total = shown;
      mockedApi.mockImplementation(async (path, options) => {
        if (path === "/billing/change/preview") return QUOTE;
        if (path === "/billing/change") {
          const { currentSeats } = JSON.parse(String(options?.body));
          if (currentSeats !== actual + 1) {
            total = actual;
            throw new ApiError(
              409,
              { error: "plan_changed" },
              "Your plan changed.",
            );
          }
          return { subscription: { plan: "TEAM" } };
        }
        if (path === "/billing/me") return { subscription: { plan: "TEAM" } };
        if (path === "/projects/saltmere/members") {
          return teamPlan({ authorSeats: { used, total } });
        }
        return [];
      });
    }

    it("shows the current seats and price when they changed elsewhere, and waits for another decision", async () => {
      serveChangedSeats(1, 4, 2);
      renderPanel();
      fireEvent.click(
        await screen.findByRole("button", { name: "Remove a seat" }),
      );
      const dialog = await screen.findByRole("dialog");
      expect(dialog).toHaveTextContent("from $60 a month to $48 a month");

      await agree(dialog, "Remove seat");

      expect(await within(dialog).findByRole("alert")).toHaveTextContent(
        "Your plan changed.",
      );
      expect(dialog).toHaveTextContent("from $36 a month to $24 a month");
      const first = { change: "seats", seats: 4, ...shown(5), ...agreed };
      expect(sentChanges()).toEqual([first]);

      await agree(dialog, "Remove seat");
      await waitFor(() =>
        expect(sentChanges()).toEqual([
          first,
          { change: "seats", seats: 2, ...shown(3), ...agreed },
        ]),
      );
    });

    /** Refuses every seat change; the page then loads `after`. */
    function serveRefusal(
      before: WorldMembersResponse,
      after: WorldMembersResponse,
      plan: "PRO" | "TEAM",
    ) {
      let current = before;
      mockedApi.mockImplementation(async (path) => {
        if (path === "/billing/change/preview") return QUOTE;
        if (path === "/billing/change") {
          current = after;
          throw new ApiError(
            409,
            { error: "plan_changed" },
            "Your plan changed.",
          );
        }
        if (path === "/billing/me") return { subscription: { plan } };
        if (path === "/projects/saltmere/members") return current;
        return [];
      });
    }

    it("shows the yearly price before a seat is bought when billing was switched elsewhere", async () => {
      const authorSeats = { used: 1, total: 2 };
      serveRefusal(
        teamPlan({ authorSeats }),
        teamPlan({ authorSeats }, {}, "year"),
        "TEAM",
      );
      renderPanel();
      fireEvent.click(
        await screen.findByRole("button", { name: "Add a seat" }),
      );
      const dialog = await screen.findByRole("dialog");
      expect(dialog).toHaveTextContent("from $36 a month to $48 a month");

      await agree(dialog, "Add seat");

      expect(await within(dialog).findByRole("alert")).toHaveTextContent(
        "Your plan changed.",
      );
      expect(dialog).toHaveTextContent("from $360 a year to $480 a year");
    });

    it("says why when the plan is no longer Team and has no seats to show", async () => {
      serveRefusal(
        teamPlan({ authorSeats: { used: 0, total: 2 } }),
        teamPlan({
          plan: "PRO",
          paidPlan: { plan: "PRO", interval: "month", seats: 1, blocks: 0 },
          includesAuthors: false,
          authorSeats: { used: 0, total: 0 },
        }),
        "PRO",
      );
      renderPanel();
      fireEvent.click(
        await screen.findByRole("button", { name: "Add a seat" }),
      );
      await agree(await screen.findByRole("dialog"), "Add seat");

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Your plan changed.",
      );
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("offers no seat to remove once the current numbers show every seat in use", async () => {
      serveChangedSeats(2, 4, 2);
      renderPanel();
      fireEvent.click(
        await screen.findByRole("button", { name: "Remove a seat" }),
      );
      const dialog = await screen.findByRole("dialog");
      await agree(dialog, "Remove seat");

      expect(await within(dialog).findByRole("alert")).toBeInTheDocument();
      expect(dialog).toHaveTextContent("Every seat is in use");
      expect(
        within(dialog).queryByRole("button", { name: "Remove seat" }),
      ).toBeNull();
    });

    it("says a seat wasn't added from the invite when one was added elsewhere", async () => {
      serveChangedSeats(2, 2, 3);
      renderPanel();
      fireEvent.click(await screen.findByRole("button", { name: "Invite" }));
      const invite = await screen.findByRole("dialog");
      fireEvent.click(within(invite).getByRole("radio", { name: /^GM/ }));
      fireEvent.click(
        within(invite).getByRole("button", { name: "Add a seat" }),
      );
      const dialog = await screen.findByRole("dialog", { name: "Add a seat?" });
      await agree(dialog, "Add seat");

      expect(await within(dialog).findByRole("alert")).toHaveTextContent(
        "Your plan changed.",
      );
      expect(dialog).toHaveTextContent("from $48 a month to $60 a month");
    });

    it("shows a complimentary plan's seats with no price or seat buttons", async () => {
      serve(
        teamPlan(
          {
            billingEnabled: false,
            planSource: "complimentary",
            authorSeats: { used: 1, total: 2 },
            players: { used: 1, held: 0, limit: null },
          },
          { members: [DANA, RAVI, { ...PRIYA, usesSeat: false }, MIRA] },
        ),
      );
      const { container } = renderPanel();

      expect(await screen.findByText("2 of 3")).toBeInTheDocument();
      expect(
        screen.getByText("This plan is complimentary."),
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          "1 GM here joined before seats were counted and doesn't use one.",
        ),
      ).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /a seat/ })).toBeNull();
      expect(container).not.toHaveTextContent("$");
    });

    it("offers no seat button for a complimentary plan whose seats are all taken", async () => {
      serve(
        teamPlan({
          billingEnabled: false,
          planSource: "complimentary",
        }),
      );
      renderPanel();

      fireEvent.click(await screen.findByRole("button", { name: "Invite" }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.click(within(dialog).getByRole("radio", { name: /^GM/ }));

      expect(within(dialog).getByTestId("seat-note")).toHaveTextContent(
        "Every seat is taken.",
      );
      expect(
        within(dialog).queryByRole("button", { name: "Add a seat" }),
      ).toBeNull();
    });

    it("shows a GM with admin rights the player places and nothing about the plan", async () => {
      serve(membersResponse({ userId: "ravi", role: "AUTHOR", isAdmin: true }));
      const { container } = renderPanel();

      expect(await screen.findByText("1 of 30")).toBeInTheDocument();
      expect(screen.queryByText("Team plan")).toBeNull();
      expect(container).not.toHaveTextContent(/seat|\$/);

      fireEvent.click(screen.getByRole("button", { name: "Invite" }));
      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByRole("radio", { name: /^GM/ })).toBeDisabled();
      expect(dialog).toHaveTextContent("Only the owner can invite GMs.");
    });

    it("says that other invites can take the free seats first", async () => {
      serve(
        teamPlan(
          { authorSeats: { used: 2, total: 3 } },
          {
            invites: [
              { ...SAM_INVITE, role: "AUTHOR", email: "lee@example.com" },
            ],
          },
        ),
      );
      renderPanel();

      fireEvent.click(await screen.findByRole("button", { name: "Invite" }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.click(within(dialog).getByRole("radio", { name: /^GM/ }));

      expect(dialog).toHaveTextContent(
        "Another GM invite is waiting, and you have 1 free seat.",
      );
      expect(
        within(dialog).getAllByRole("button", { name: "Add a seat" })[0],
      ).toBeVisible();
    });

    it("keeps the invite being written while the owner adds a seat", async () => {
      let total = 2;
      mockedApi.mockImplementation(async (path) => {
        if (path === "/billing/change/preview") return QUOTE;
        if (path === "/billing/change") {
          total += 1;
          return { subscription: { plan: "TEAM" } };
        }
        if (path === "/projects/saltmere/members")
          return teamPlan({ authorSeats: { used: 2, total } });
        return [];
      });
      renderPanel();
      fireEvent.click(await screen.findByRole("button", { name: "Invite" }));
      const invite = await screen.findByRole("dialog");
      fireEvent.click(within(invite).getByRole("radio", { name: /^GM/ }));
      fireEvent.change(within(invite).getByLabelText("Email"), {
        target: { value: "sam@example.com" },
      });

      fireEvent.click(
        within(invite).getByRole("button", { name: "Add a seat" }),
      );
      await agree(
        await screen.findByRole("dialog", { name: "Add a seat?" }),
        "Add seat",
      );

      expect(
        await within(invite).findByText(/1 of 4 seats free/),
      ).toBeInTheDocument();
      await waitFor(() =>
        expect(
          screen.queryByRole("dialog", { name: "Add a seat?" }),
        ).toBeNull(),
      );
      expect(within(invite).getByLabelText("Email")).toHaveValue(
        "sam@example.com",
      );
      expect(within(invite).getByRole("radio", { name: /^GM/ })).toBeChecked();
    });

    it.each([
      ["STORY", "Author", "Readers"],
      ["VIDEO_GAME", "Designer", "Readers"],
    ] as const)(
      "names the roles of a %s world in the plan",
      async (kind, author, players) => {
        serve(
          teamPlan({}, { world: { slug: "saltmere", name: "Saltmere", kind } }),
        );
        renderPanel();

        expect(
          await screen.findByText(
            `You use one seat, and so does every ${author} in your worlds. A seat is $12 a month, plus tax. ${players} are free.`,
          ),
        ).toBeInTheDocument();
      },
    );

    it.each([
      ["paid", true],
      ["complimentary", false],
    ] as const)(
      "says whether the owner keeps paying for a removed GM's seat on a %s plan",
      async (planSource, pays) => {
        serve(teamPlan({ planSource }));
        renderPanel();

        fireEvent.click(
          await screen.findByRole("button", { name: "Actions for Ravi Menon" }),
        );
        fireEvent.click(
          await screen.findByRole("menuitem", { name: "Remove from world" }),
        );

        const dialog = await screen.findByRole("dialog");
        expect(dialog).toHaveTextContent("Ravi loses access to");
        expect(
          dialog.textContent!.includes("You keep paying for their seat"),
        ).toBe(pays);
      },
    );
  });

  describe("an owner whose plan has no seats", () => {
    /** A world with one player, and an owner on Free or paid Pro. */
    const withoutTeam = (
      interval: "month" | "year" | null = null,
      overrides: Partial<WorldMembersResponse> = {},
    ) =>
      membersResponse(
        { userId: "dana", role: "OWNER", isAdmin: true },
        {
          members: [DANA, MIRA],
          allowance: {
            billingEnabled: true,
            plan: interval ? "PRO" : "FREE",
            planSource: interval ? "paid" : "free",
            paidPlan: interval && {
              plan: "PRO",
              interval,
              seats: 1,
              blocks: 0,
            },
            teamPlanAvailable: true,
            includesAuthors: false,
            authorSeats: { used: 0, total: 0 },
            players: { used: 1, held: 0, limit: 3 },
          },
          ...overrides,
        },
      );
    const withTeam = () =>
      membersResponse(
        { userId: "dana", role: "OWNER", isAdmin: true },
        {
          members: [DANA, MIRA],
          allowance: {
            ...withoutTeam("month").allowance!,
            plan: "TEAM",
            includesAuthors: true,
            authorSeats: { used: 0, total: 1 },
          },
        },
      );

    async function writeGmInvite(email: string) {
      fireEvent.click(await screen.findByRole("button", { name: "Invite" }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.change(within(dialog).getByLabelText("Email"), {
        target: { value: email },
      });
      fireEvent.click(within(dialog).getByRole("radio", { name: /^GM/ }));
      return dialog;
    }

    it("buys Team from the invite, with a seat for them and the GM, and comes back to it", async () => {
      const assign = vi.fn();
      vi.stubGlobal("location", { ...window.location, assign });
      mockedApi.mockImplementation(async (path) => {
        if (path === "/billing/checkout")
          return { url: "https://checkout.example.com/1" };
        return path === "/projects/saltmere/members" ? withoutTeam() : [];
      });
      const { unmount } = renderPanel();
      const dialog = await writeGmInvite("sam@example.com");

      expect(
        within(dialog).getByLabelText("Seats, counting yours"),
      ).toHaveValue(2);
      expect(dialog).toHaveTextContent("$24 a month or $240 a year, plus tax");
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Get Team monthly" }),
      );

      await waitFor(() =>
        expect(assign.mock.calls).toEqual([["https://checkout.example.com/1"]]),
      );
      const [, request] = mockedApi.mock.calls.find(
        ([path]) => path === "/billing/checkout",
      )!;
      expect(JSON.parse(String(request!.body))).toEqual({
        interval: "month",
        plan: "TEAM",
        seats: 2,
        returnTo: "/projects/saltmere/members?invite=1",
      });
      unmount();

      serve(withTeam());
      renderPanel({ startInviting: true, checkoutDone: true });
      const back = await screen.findByRole("dialog");
      expect(within(back).getByLabelText("Email")).toHaveValue(
        "sam@example.com",
      );
      expect(within(back).getByRole("radio", { name: /^GM/ })).toBeChecked();
    });

    it("waits for the paid plan to arrive before it shows the invite again", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      let response = withoutTeam();
      mockedApi.mockImplementation(async (path) =>
        path === "/projects/saltmere/members" ? response : [],
      );
      renderPanel({ startInviting: true, checkoutDone: true });

      expect(await screen.findByRole("status")).toHaveTextContent(
        "Thanks for your payment. Your Team plan will be ready in a few seconds.",
      );
      expect(screen.queryByRole("dialog")).toBeNull();

      response = withTeam();
      await act(() => vi.advanceTimersByTimeAsync(2_500));
      expect(await screen.findByRole("dialog")).toBeInTheDocument();
      expect(screen.queryByText(/Thanks for your payment/)).toBeNull();
      vi.useRealTimers();
    });

    it("moves a yearly Pro plan to Team and keeps the invite being written", async () => {
      let response = withoutTeam("year");
      mockedApi.mockImplementation(async (path) => {
        if (path === "/billing/change/preview") return QUOTE;
        if (path === "/billing/change") {
          response = withTeam();
          return { subscription: { plan: "TEAM" } };
        }
        return path === "/projects/saltmere/members" ? response : [];
      });
      renderPanel();
      const dialog = await writeGmInvite("sam@example.com");
      expect(dialog).toHaveTextContent("Team is $240 a year, plus tax.");
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Move to Team" }),
      );
      const confirm = await screen.findByRole("dialog", {
        name: "Move to Team?",
      });
      expect(confirm).toHaveTextContent(
        "Your plan goes from $80 a year to $240 a year, plus tax.",
      );
      const move = within(confirm).getByRole("button", {
        name: "Move to Team",
      });
      await waitFor(() => expect(move).toBeEnabled());
      fireEvent.click(move);

      await waitFor(() =>
        expect(
          screen.queryByRole("dialog", { name: "Move to Team?" }),
        ).toBeNull(),
      );
      expect(await within(dialog).findByLabelText("Email")).toHaveValue(
        "sam@example.com",
      );
      const [, request] = mockedApi.mock.calls.find(
        ([path]) => path === "/billing/change",
      )!;
      expect(JSON.parse(String(request!.body))).toEqual({
        change: "team",
        seats: 2,
        currentPlan: "PRO",
        currentInterval: "year",
        currentSeats: 1,
        currentBlocks: 0,
        prorationDate: 1_798_000_000,
        dueNow: 630,
        credit: 0,
      });
    });

    it("comes back from the checkout to the player being made a GM", async () => {
      vi.stubGlobal("location", { ...window.location, assign: vi.fn() });
      mockedApi.mockImplementation(async (path) => {
        if (path === "/billing/checkout")
          return { url: "https://checkout.example.com/1" };
        return path === "/projects/saltmere/members" ? withoutTeam() : [];
      });
      const { unmount } = renderPanel();
      fireEvent.click(
        await screen.findByRole("button", { name: "Actions for Mira Okafor" }),
      );
      fireEvent.click(await screen.findByRole("menuitem", { name: "Make GM" }));
      const dialog = await screen.findByRole("dialog", {
        name: "Make Mira a GM",
      });
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Get Team yearly" }),
      );
      await waitFor(() =>
        expect(
          JSON.parse(
            String(
              mockedApi.mock.calls.find(
                ([path]) => path === "/billing/checkout",
              )?.[1]?.body,
            ),
          ),
        ).toEqual({
          interval: "year",
          plan: "TEAM",
          seats: 2,
          returnTo: "/projects/saltmere/members?promote=m-mira",
        }),
      );
      unmount();

      serve(withTeam());
      renderPanel({ startPromoting: "m-mira", checkoutDone: true });
      expect(
        within(
          await screen.findByRole("dialog", { name: "Make Mira a GM" }),
        ).getByRole("button", { name: "Make Mira a GM" }),
      ).toBeEnabled();
    });

    it("offers enough seats for everyone when the plan stopped covering them", async () => {
      const response = withoutTeam(null, {
        members: [DANA, RAVI, PRIYA],
        limitNotice: {
          readOnlyAfter: "2027-01-31T12:00:00.000Z",
          passed: false,
          authors: { limit: 0, count: 2 },
          players: null,
        },
      });
      // Those who are read-only by now take no seat.
      response.allowance!.authorSeats = { used: 1, total: 0 };
      serve(response);
      renderPanel();
      expect(await screen.findByRole("status")).not.toHaveTextContent(
        "Keep active",
      );

      fireEvent.click(
        await screen.findByRole("button", { name: "Get Team for everyone" }),
      );
      expect(
        within(await screen.findByRole("dialog")).getByLabelText(
          "Seats, counting yours",
        ),
      ).toHaveValue(3);
    });
  });

  it("lets a member leave the world after asking, and shows their worlds", async () => {
    serve(membersResponse({ userId: "priya", role: "AUTHOR", isAdmin: false }));
    renderPanel();

    fireEvent.click(
      await screen.findByRole("button", { name: "Leave this world" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Leave Saltmere?",
    });
    expect(dialog).toHaveTextContent("You need a new invite to come back.");
    mockedApi.mockResolvedValue(undefined);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Leave world" }),
    );

    await waitFor(() =>
      expect(router.push.mock.calls).toEqual([["/projects"]]),
    );
    expect(mockedApi).toHaveBeenLastCalledWith(
      "/projects/saltmere/members/me",
      { method: "DELETE" },
    );
  });

  it("offers the owner no way to leave their own world", async () => {
    serve(membersResponse({ userId: "dana", role: "OWNER", isAdmin: true }));
    renderPanel();

    await screen.findByRole("table");
    expect(
      screen.queryByRole("button", { name: "Leave this world" }),
    ).toBeNull();
  });

  describe("before the Team plan is available", () => {
    const beforeTeam = () =>
      membersResponse(
        { userId: "dana", role: "OWNER", isAdmin: true },
        {
          allowance: {
            billingEnabled: false,
            plan: "FREE",
            planSource: "free",
            paidPlan: null,
            teamPlanAvailable: false,
            includesAuthors: false,
            authorSeats: { used: 2, total: 0 },
            players: { used: 1, held: 0, limit: null },
          },
        },
      );

    it("offers only Player invites, with the GM choice saying it arrives with Team", async () => {
      serve(beforeTeam());
      renderPanel();

      fireEvent.click(await screen.findByRole("button", { name: "Invite" }));
      const dialog = await screen.findByRole("dialog");

      expect(within(dialog).getByRole("radio", { name: /^GM/ })).toBeDisabled();
      expect(
        within(dialog).getByRole("radio", { name: /^Player/ }),
      ).toBeChecked();
      expect(
        within(dialog).getByText(
          "Edits the whole world and sees everything hidden from players. Arrives with the Team plan.",
        ),
      ).toBeInTheDocument();
      expect(within(dialog).getByLabelText("Email")).toBeInTheDocument();
    });

    it.each([
      ["Make Player", "Make Ravi Menon a Player"],
      ["Remove from world", "Remove Ravi Menon"],
    ])(
      "warns that a GM made a player or removed can't be made a GM again before Team (%s)",
      async (item, title) => {
        serve(beforeTeam());
        renderPanel();

        fireEvent.click(
          await screen.findByRole("button", { name: "Actions for Ravi Menon" }),
        );
        fireEvent.click(await screen.findByRole("menuitem", { name: item }));

        const dialog = await screen.findByRole("dialog", { name: title });
        expect(dialog).toHaveTextContent(
          "Ravi can't be made a GM again until the Team plan arrives.",
        );
      },
    );

    it("shows Make GM as unavailable on a player's menu, and existing GMs keep their controls", async () => {
      serve(beforeTeam());
      renderPanel();

      fireEvent.click(
        await screen.findByRole("button", { name: "Actions for Mira Okafor" }),
      );
      const makeGm = await screen.findByRole("menuitem", { name: /^Make GM/ });
      expect(makeGm).toHaveAttribute("aria-disabled", "true");
      expect(makeGm).toHaveTextContent("Make GMArrives with the Team plan");
      expect(
        screen.getByText("Other GMs arrive with the Team plan"),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("switch", { name: "Admin rights for Ravi Menon" }),
      ).toBeInTheDocument();
    });
  });

  it("shows a GM without admin rights no plan counts", async () => {
    serve(membersResponse({ userId: "priya", role: "AUTHOR", isAdmin: false }));
    renderPanel();

    await screen.findByRole("table");
    expect(screen.queryByText(/seats/)).not.toBeInTheDocument();
    expect(screen.queryByText(/places/)).not.toBeInTheDocument();
  });
});
