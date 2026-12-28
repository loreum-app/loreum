import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ItemTypeWithCount,
  MyWorldMembership,
  Project,
  WorldMemberView,
} from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { CustomTypesValueProvider } from "@/lib/custom-types-context";
import { MembershipProvider } from "@/lib/members";
import { ProjectProvider } from "@/lib/project-context";
import { WorldSetupPanel } from "./world-setup-panel";

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: { id: "dana" } }),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const mockedApi = vi.mocked(api);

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

const CREATURES: ItemTypeWithCount = {
  id: "type-creatures",
  projectId: "project-1",
  name: "Creatures",
  slug: "creatures",
  description: null,
  icon: null,
  color: null,
  fieldSchema: [],
  showSheetOnWiki: true,
  actsAsCharacter: false,
  readyMade: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  _count: { items: 1 },
};

const MIRA: WorldMemberView = {
  id: "m-mira",
  userId: "mira",
  name: "Mira Okafor",
  username: "mira",
  email: null,
  avatarUrl: null,
  role: "PLAYER",
  isAdmin: false,
  usesSeat: false,
  status: "ACTIVE",
  characters: [{ id: "kael", slug: "kael", name: "Kael" }],
  abilities: { comment: true, partyNotes: true, connectAi: false },
  joinedAt: "2026-12-01T00:00:00.000Z",
  overLimit: null,
};

/** Answers the page's requests; `saves` answers its changes by path. */
function serve(
  saves: Record<string, (body: Record<string, unknown>) => unknown> = {},
) {
  mockedApi.mockImplementation(async (path, init) => {
    if (init?.method) {
      const save = saves[path];
      if (!save) throw new Error(`unexpected ${init.method} ${path}`);
      return save(JSON.parse(init.body as string));
    }
    if (path.endsWith("/wiki")) return { showSheetOnWiki: true };
    if (path === "/projects/saltmere/members") {
      return { members: [MIRA], invites: [] };
    }
    if (path === "/projects/saltmere/timeline-config") {
      return {
        timelineMode: "standard",
        publicUntilDate: null,
        publicUntilValue: null,
      };
    }
    if (path === "/projects/saltmere/timeline") {
      return [{ id: "feast", name: "The Feast", date: "0012-03-01" }];
    }
    throw new Error(`unexpected request ${path}`);
  });
}

function Setup({ world, admin }: { world: Partial<Project>; admin: boolean }) {
  const [project, setProject] = useState<Project>({ ...SALTMERE, ...world });
  const membership: MyWorldMembership = {
    world: {
      slug: "saltmere",
      name: "Saltmere",
      description: null,
      kind: project.kind,
      theme: "loreum",
      ownerName: "Dana",
    },
    role: admin ? "OWNER" : "AUTHOR",
    isAdmin: admin,
    status: "ACTIVE",
    characters: [],
    viewingAs: null,
    abilities: { comment: true, partyNotes: true, connectAi: true },
  };
  return (
    <MembershipProvider value={membership}>
      <ProjectProvider value={{ project, setProject }}>
        <CustomTypesValueProvider
          value={{
            types: [CREATURES],
            error: null,
            reload: vi.fn(),
            upsert: vi.fn(),
            remove: vi.fn(),
          }}
        >
          <WorldSetupPanel />
        </CustomTypesValueProvider>
      </ProjectProvider>
    </MembershipProvider>
  );
}

/** Every switch on the page once it has loaded: its name, and whether it is on. */
async function switches(): Promise<Record<string, boolean>> {
  await screen.findByRole("switch", { name: "Creatures" });
  await screen.findByRole("switch", { name: "Comment for Mira Okafor" });
  return Object.fromEntries(
    screen
      .getAllByRole("switch")
      .map((element) => [
        element.getAttribute("aria-label") ??
          document.getElementById(element.getAttribute("aria-labelledby")!)!
            .textContent!,
        element.getAttribute("aria-checked") === "true",
      ]),
  );
}

describe("WorldSetupPanel", () => {
  beforeEach(() => {
    mockedApi.mockReset();
  });

  it("gathers a game's sheet, wiki, and player switches on one page", async () => {
    serve();
    render(<Setup world={{}} admin />);

    expect(
      screen.getByRole("heading", { name: "Game setup" }),
    ).toBeInTheDocument();
    expect(await switches()).toEqual({
      "Each other's character sheets": true,
      "NPC sheets": false,
      "Players can see the storyboard": false,
      "Characters, on the public wiki only": true,
      Locations: true,
      Organizations: true,
      Creatures: true,
      "Comment for Mira Okafor": true,
      "Party notes for Mira Okafor": true,
      "AI apps for Mira Okafor": false,
    });
  });

  it("saves the NPC sheets switch as soon as it is turned on", async () => {
    serve({
      "/projects/saltmere": (body) => ({ ...SALTMERE, ...body }),
    });
    render(<Setup world={{}} admin />);

    fireEvent.click(screen.getByRole("switch", { name: "NPC sheets" }));

    expect(
      await screen.findByRole("switch", { name: "NPC sheets", checked: true }),
    ).toBeInTheDocument();
    expect(mockedApi).toHaveBeenCalledWith("/projects/saltmere", {
      method: "PATCH",
      body: JSON.stringify({ playersSeeNpcSheets: true }),
    });
  });

  it("saves whether readers can see the storyboard as soon as it is turned on", async () => {
    serve({
      "/projects/saltmere": (body) => ({ ...SALTMERE, ...body }),
    });
    render(<Setup world={{ kind: "STORY" }} admin />);
    const name = "Readers can see the storyboard";
    expect(
      screen.getByRole("switch", { name, checked: false }),
    ).toHaveAccessibleDescription(
      "When this is on, readers can read your plotlines, works, chapters, and scene summaries, the same as the public wiki shows them. Secrets and anything past the story cutoff stay hidden. They can read a scene's text only if you publish the manuscript, and they never see your notes or drafts.",
    );

    fireEvent.click(screen.getByRole("switch", { name }));

    expect(
      await screen.findByRole("switch", { name, checked: true }),
    ).toBeInTheDocument();
    expect(mockedApi).toHaveBeenCalledWith("/projects/saltmere", {
      method: "PATCH",
      body: JSON.stringify({ playersSeeStoryboard: true }),
    });
  });

  it("keeps the switch as it was and says why when saving fails", async () => {
    serve({
      "/projects/saltmere": () => {
        throw new ApiError(403, null, "This world is read-only");
      },
    });
    render(<Setup world={{}} admin />);

    fireEvent.click(screen.getByRole("switch", { name: "NPC sheets" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This world is read-only",
    );
    expect(
      screen.getByRole("switch", { name: "NPC sheets", checked: false }),
    ).toBeInTheDocument();
  });

  it.each([
    ["STORY", "Story: Authors and Readers"],
    ["VIDEO_GAME", "Video game: Designers and Readers"],
  ] as const)(
    "offers no party or NPC switches in a %s world",
    async (kind, type) => {
      serve();
      render(<Setup world={{ kind }} admin />);

      expect(
        screen.getByRole("combobox", { name: "World type" }),
      ).toHaveTextContent(type);

      expect(
        screen.getByRole("heading", { name: "Reader setup" }),
      ).toBeInTheDocument();
      expect(Object.keys(await switches())).toEqual([
        "Readers can see the storyboard",
        "Characters",
        "Locations",
        "Organizations",
        "Creatures",
        "Comment for Mira Okafor",
        "Party notes for Mira Okafor",
        "AI apps for Mira Okafor",
      ]);
    },
  );

  it("warns that a published wiki still shows NPC sheets, until characters are turned off there", async () => {
    serve({
      "/projects/saltmere/entity-schemas/CHARACTER/wiki": (body) => body,
    });
    render(<Setup world={{ visibility: "UNLISTED" }} admin />);

    expect(await screen.findByRole("note")).toHaveTextContent(
      "Players can still read NPC sheets on this world's public wiki.",
    );
    fireEvent.click(
      await screen.findByRole("switch", {
        name: "Characters, on the public wiki only",
      }),
    );

    await waitFor(() => expect(screen.queryByRole("note")).toBeNull());
  });

  it("warns that a published wiki shows the party's sheets a GM hid from each other", async () => {
    serve();
    render(
      <Setup
        world={{
          visibility: "PUBLIC",
          playersSeePartySheets: false,
          playersSeeNpcSheets: true,
          playersSeeStoryboard: false,
        }}
        admin
      />,
    );

    expect(await screen.findByRole("note")).toHaveTextContent(
      "Players can still read each other's sheets on this world's public wiki.",
    );
  });

  it("lets an admin change only players' switches while the world is read-only", async () => {
    serve();
    render(
      <Setup world={{ readOnlySince: "2026-12-01T00:00:00.000Z" }} admin />,
    );
    await switches();

    const enabled = screen
      .getAllByRole("switch")
      .filter((element) => !element.hasAttribute("data-disabled"));
    expect(enabled).toEqual([
      screen.getByRole("switch", { name: "Comment for Mira Okafor" }),
      screen.getByRole("switch", { name: "Party notes for Mira Okafor" }),
      screen.getByRole("switch", { name: "AI apps for Mira Okafor" }),
    ]);
  });

  it("saves one player's switch and shows the saved row", async () => {
    serve({
      "/projects/saltmere/members/m-mira/abilities": (body) => ({
        ...MIRA,
        abilities: { ...MIRA.abilities, ...body },
      }),
    });
    render(<Setup world={{}} admin />);

    fireEvent.click(
      await screen.findByRole("switch", { name: "AI apps for Mira Okafor" }),
    );

    expect(
      await screen.findByRole("switch", {
        name: "AI apps for Mira Okafor",
        checked: true,
      }),
    ).toBeInTheDocument();
    expect(mockedApi).toHaveBeenCalledWith(
      "/projects/saltmere/members/m-mira/abilities",
      { method: "PATCH", body: JSON.stringify({ connectAi: true }) },
    );
  });

  /** Sets what kind of point the players have reached, such as "Event". */
  async function chooseReached(kind: string) {
    fireEvent.click(
      screen.getByRole("combobox", { name: "The players have reached kind" }),
    );
    const option = await screen.findByRole("option", { name: kind });
    // The list takes a mouse click only when it began on the option.
    fireEvent.pointerDown(option);
    fireEvent.click(option);
  }

  it("saves the event the players have reached, and clears it again", async () => {
    const sent: unknown[] = [];
    serve({ "/projects/saltmere/players-now": (body) => void sent.push(body) });
    render(<Setup world={{}} admin />);

    await chooseReached("Event");
    fireEvent.click(
      await screen.findByRole("button", { name: "Choose an event" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: /^The Feast/ }));
    await waitFor(() => expect(sent).toEqual([{ eventId: "feast" }]));

    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: "The players have reached kind" }),
      ).toBeEnabled(),
    );
    await chooseReached("Not set");
    await waitFor(() =>
      expect(sent).toEqual([{ eventId: "feast" }, { eventId: null }]),
    );
  });

  it("saves a date the players have reached only with its button", async () => {
    const sent: unknown[] = [];
    serve({ "/projects/saltmere/players-now": (body) => void sent.push(body) });
    render(<Setup world={{}} admin />);

    await chooseReached("Date");
    const date = await screen.findByRole("textbox", {
      name: "The players have reached date",
    });
    await waitFor(() => expect(date).toBeEnabled());
    fireEvent.change(
      screen.getByRole("textbox", { name: "The players have reached date" }),
      { target: { value: "2026-03-01" } },
    );
    fireEvent.blur(
      screen.getByRole("textbox", { name: "The players have reached date" }),
    );
    expect(sent).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Set date" }));

    await waitFor(() => expect(sent).toEqual([{ date: "2026-03-01" }]));
  });

  it("keeps the chosen event when saving it fails", async () => {
    serve({
      "/projects/saltmere/players-now": () => {
        throw new ApiError(500, null, "Try later");
      },
    });
    render(<Setup world={{}} admin />);

    await chooseReached("Event");
    fireEvent.click(
      await screen.findByRole("button", { name: "Choose an event" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: /^The Feast/ }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't save the players' present: Try later",
    );
    expect(
      screen.getByRole("button", { name: "The Feast" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Try again" }),
    ).toBeInTheDocument();
  });

  it("says when the event the players had reached was deleted, until it is cleared", async () => {
    const sent: unknown[] = [];
    serve({ "/projects/saltmere/players-now": (body) => void sent.push(body) });
    render(
      <Setup
        world={{
          playersNowSet: true,
          playersNowEventId: null,
          playersNowDate: null,
          playersNowValue: null,
        }}
        admin
      />,
    );

    expect(
      await screen.findByText(/event the players had reached was deleted/),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Clear the players' present" }),
    );

    await waitFor(() =>
      expect(
        screen.queryByText(/event the players had reached was deleted/),
      ).toBeNull(),
    );
    expect(sent).toEqual([{ eventId: null }]);
  });

  it.each(["STORY", "VIDEO_GAME"] as const)(
    "has no players' present in a %s world",
    async (kind) => {
      serve();
      render(<Setup world={{ kind }} admin />);
      await switches();

      expect(screen.queryByText("Players' present")).toBeNull();
    },
  );

  it("lets a GM without admin rights change only the wiki's sheets", async () => {
    serve();
    render(<Setup world={{}} admin={false} />);
    await switches();

    const enabled = screen
      .getAllByRole("switch")
      .filter((element) => !element.hasAttribute("data-disabled"));
    expect(enabled).toEqual([
      screen.getByRole("switch", {
        name: "Characters, on the public wiki only",
      }),
      screen.getByRole("switch", { name: "Locations" }),
      screen.getByRole("switch", { name: "Organizations" }),
      screen.getByRole("switch", { name: "Creatures" }),
    ]);
  });
});
