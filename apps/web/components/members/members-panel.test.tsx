import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Project,
  WorldInviteView,
  WorldMembersResponse,
  WorldMemberView,
} from "@loreum/types";
import { api } from "@/lib/api";
import { ProjectProvider } from "@/lib/project-context";
import { MembersPanel } from "./members-panel";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const mockedApi = vi.mocked(api);

afterEach(() => {
  sessionStorage.clear();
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
  kind: "GAME",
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

function membersResponse(
  viewer: WorldMembersResponse["viewer"],
  overrides: Partial<WorldMembersResponse> = {},
): WorldMembersResponse {
  return {
    world: { slug: "saltmere", name: "Saltmere", kind: "GAME" },
    viewer,
    members: [DANA, RAVI, PRIYA, MIRA],
    invites: [],
    // The API sends the plan's counts only to people who manage members.
    allowance: viewer.isAdmin
      ? {
          billingEnabled: true,
          plan: "TEAM",
          teamPlanAvailable: true,
          includesAuthors: true,
          authorSeats: { used: 2, total: 2 },
          players: { used: 1, held: 0, limit: 30 },
        }
      : null,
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

function renderPanel() {
  return render(
    <ProjectProvider value={{ project: SALTMERE, setProject: () => {} }}>
      <MembersPanel />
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
    expect(screen.getByText("2 of 2")).toBeInTheDocument();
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
      await screen.findByText(
        /Dana and Ravi can invite people and change roles\./,
      ),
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

  it("lets an admin turn off a player's commenting and shows the saved switch", async () => {
    serve(membersResponse({ userId: "ravi", role: "AUTHOR", isAdmin: true }));
    const saved: WorldMemberView = {
      ...MIRA,
      abilities: { comment: false, partyNotes: true, connectAi: false },
    };
    const serveList = mockedApi.getMockImplementation()!;
    mockedApi.mockImplementation(async (path, init) =>
      path === "/projects/saltmere/members/m-mira/abilities"
        ? saved
        : serveList(path, init),
    );
    renderPanel();

    fireEvent.click(
      await screen.findByRole("switch", { name: "Comment for Mira Okafor" }),
    );

    expect(mockedApi).toHaveBeenCalledWith(
      "/projects/saltmere/members/m-mira/abilities",
      { method: "PATCH", body: JSON.stringify({ comment: false }) },
    );
    expect(
      await screen.findByRole("switch", {
        name: "Comment for Mira Okafor",
        checked: false,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("switch", {
        name: "Party notes for Mira Okafor",
        checked: true,
      }),
    ).toBeInTheDocument();
  });

  it("lets an admin turn on a player's AI apps and shows the saved switch", async () => {
    serve(membersResponse({ userId: "ravi", role: "AUTHOR", isAdmin: true }));
    const saved: WorldMemberView = {
      ...MIRA,
      abilities: { comment: true, partyNotes: true, connectAi: true },
    };
    const serveList = mockedApi.getMockImplementation()!;
    mockedApi.mockImplementation(async (path, init) =>
      path === "/projects/saltmere/members/m-mira/abilities"
        ? saved
        : serveList(path, init),
    );
    renderPanel();

    fireEvent.click(
      await screen.findByRole("switch", {
        name: "AI apps for Mira Okafor",
        checked: false,
      }),
    );

    expect(mockedApi).toHaveBeenCalledWith(
      "/projects/saltmere/members/m-mira/abilities",
      { method: "PATCH", body: JSON.stringify({ connectAi: true }) },
    );
    expect(
      await screen.findByRole("switch", {
        name: "AI apps for Mira Okafor",
        checked: true,
      }),
    ).toBeInTheDocument();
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
    expect(notice).toHaveTextContent("Dana chooses who stays from this page");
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
    expect(screen.getByText("Author seats")).toBeInTheDocument();
  });

  const SAM_INVITE: WorldInviteView = {
    id: "inv-1",
    role: "PLAYER",
    isAdmin: false,
    email: "sam@example.com",
    character: null,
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
    expect(
      screen.getByText(
        /The link works only for the Loreum account that uses sam@example\.com\./,
      ),
    ).toBeInTheDocument();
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
        /Loreum can't send email from this server, so copy this link and send it to sam@example\.com\./,
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: /Invite sent/ }),
    ).not.toBeInTheDocument();
  });

  it("resends a pending invite with a new link", async () => {
    const response = membersResponse(
      { userId: "dana", role: "OWNER", isAdmin: true },
      { invites: [SAM_INVITE] },
    );
    mockedApi.mockImplementation(async (path, init) => {
      if (init?.method === "POST") {
        return {
          url: "http://localhost:3420/invite/lrmi_new",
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
      "Loreum emails a new link to sam@example.com. The link sent before stops working.",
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
      "http://localhost:3420/invite/lrmi_new",
    );
    expect(mockedApi).toHaveBeenCalledWith(
      "/projects/saltmere/members/invites/inv-1/resend",
      { method: "POST" },
    );
  });

  it("makes a new link to copy for a pending invite", async () => {
    const response = membersResponse(
      { userId: "dana", role: "OWNER", isAdmin: true },
      { invites: [SAM_INVITE] },
    );
    mockedApi.mockImplementation(async (path, init) => {
      if (init?.method === "POST") {
        return {
          url: "http://localhost:3420/invite/lrmi_copy",
          invite: SAM_INVITE,
          emailSent: false,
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
    fireEvent.click(await screen.findByRole("menuitem", { name: "Copy link" }));
    const confirm = await screen.findByRole("dialog");
    fireEvent.click(
      within(confirm).getByRole("button", { name: "Make a new link" }),
    );

    expect(await screen.findByTestId("invite-link")).toHaveTextContent(
      "http://localhost:3420/invite/lrmi_copy",
    );
    expect(
      screen.getByText(
        /Copy this link and send it to sam@example\.com\. The link sent before stops working\./,
      ),
    ).toBeInTheDocument();
    expect(mockedApi).toHaveBeenCalledWith(
      "/projects/saltmere/members/invites/inv-1/link",
      { method: "POST" },
    );
  });

  it("lets the owner make a GM link while every seat is taken, saying who can accept it", async () => {
    serve(membersResponse({ userId: "dana", role: "OWNER", isAdmin: true }));
    renderPanel();

    fireEvent.click(await screen.findByRole("button", { name: "Invite" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("radio", { name: /^GM/ }));

    expect(within(dialog).getByTestId("seat-note")).toHaveTextContent(
      "All 2 GM seats are in use. Only someone who is already a GM in another of your worlds can accept this invite until a seat is free.",
    );
    expect(
      within(dialog).getByRole("button", { name: "Send invite" }),
    ).toBeInTheDocument();
  });

  describe("before the Team plan is available", () => {
    const beforeTeam = () =>
      membersResponse(
        { userId: "dana", role: "OWNER", isAdmin: true },
        {
          allowance: {
            billingEnabled: false,
            plan: "FREE",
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
