import { useState } from "react";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  MyWorldMembership,
  Project,
  WikiEntityRef,
  WikiPlotlineArticle,
  WikiStoryboard,
  WikiWorkArticle,
} from "@loreum/types";
import StoryboardLayout from "@/app/projects/[slug]/storyboard/layout";
import { BottomNav } from "@/components/bottom-nav";
import { api, ApiError } from "@/lib/api";
import type { LiveRooms } from "@/lib/live/live-connection";
import { MembershipProvider } from "@/lib/members";
import { ProjectProvider } from "@/lib/project-context";

let route: { path: string; params: Record<string, string> };

vi.mock("next/navigation", () => ({
  useParams: () => route.params,
  usePathname: () => route.path,
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

/** The rooms a page joined, each with how the server would tell it. */
const connections = vi.hoisted(
  () => [] as { rooms: LiveRooms; changed: () => void }[],
);
vi.mock("@/lib/live/live-connection", () => ({
  LiveConnection: class {
    constructor(rooms: LiveRooms, on: { changed: () => void }) {
      connections.push({ rooms, changed: on.changed });
    }
    setEditing() {}
    close() {}
  },
}));

const SALTMERE: Project = {
  id: "project-1",
  name: "Saltmere",
  slug: "saltmere",
  description: null,
  visibility: "PRIVATE",
  ownerId: "dana",
  usePronouns: false,
  kind: "STORY",
  playersSeePartySheets: true,
  playersSeeNpcSheets: false,
  playersSeeStoryboard: true,
  theme: "loreum",
  creditKind: "NONE",
  creditName: null,
  creditUrl: null,
  grandfathered: false,
  readOnlySince: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  liveUpdates: true,
};

const MIRA: MyWorldMembership = {
  world: {
    slug: "saltmere",
    name: "Saltmere",
    description: null,
    kind: "STORY",
    theme: "loreum",
    ownerName: "Dana",
  },
  role: "PLAYER",
  isAdmin: false,
  status: "ACTIVE",
  characters: [],
  viewingAs: null,
  abilities: { comment: true, partyNotes: true, connectAi: false },
};

const KAEL: WikiEntityRef = {
  id: "kael",
  name: "Kael",
  slug: "kael",
  type: "CHARACTER",
  summary: null,
  imageUrl: null,
  imageCrop: null,
};

const STORYBOARD: WikiStoryboard = {
  plotlines: [
    {
      id: "crossing",
      name: "The crossing",
      slug: "the-crossing",
      description: null,
      thematicStatement: null,
      plotPoints: [
        {
          id: "landfall",
          title: "Landfall",
          label: null,
          description: null,
          sequenceNumber: 1,
          entities: [{ entity: KAEL }],
        },
      ],
    },
  ],
  works: [
    {
      id: "tides",
      title: "Tides",
      slug: "tides",
      synopsis: null,
      status: "drafting",
      format: "NOVEL",
      chronologicalOrder: 1,
      releaseOrder: 1,
      chapters: [
        {
          id: "departure",
          title: "Departure",
          sequenceNumber: 1,
          scenes: [
            {
              id: "sail",
              title: "Setting sail",
              sequenceNumber: 1,
              characters: [{ entity: KAEL }],
              location: null,
              locations: [],
            },
          ],
        },
      ],
    },
  ],
};

const CROSSING: WikiPlotlineArticle = {
  ...STORYBOARD.plotlines[0]!,
  description: "Kael crosses the sea.",
  parentPlotline: null,
  childPlotlines: [],
  plotPoints: [
    {
      ...STORYBOARD.plotlines[0]!.plotPoints[0]!,
      location: null,
      scene: {
        id: "sail",
        title: "Setting sail",
        sequenceNumber: 1,
        chapter: {
          title: "Departure",
          sequenceNumber: 1,
          work: { title: "Tides", slug: "tides", format: "NOVEL" },
        },
      },
      timelineEvent: { id: "storm", name: "The storm", date: "1000-05-01" },
    },
  ],
};

const TIDES: WikiWorkArticle = {
  ...STORYBOARD.works[0]!,
  publishManuscript: false,
  chapters: [
    {
      id: "departure",
      title: "Departure",
      sequenceNumber: 1,
      scenes: [
        {
          id: "sail",
          title: "Setting sail",
          sequenceNumber: 1,
          description: "Kael leaves the harbor.",
          characters: [],
          location: null,
          locations: [],
          timelineEvent: null,
          plotline: null,
          plotlines: [],
        },
      ],
    },
  ],
};

const PUBLISHED: WikiWorkArticle = {
  ...TIDES,
  publishManuscript: true,
  chapters: TIDES.chapters.map((chapter) => ({
    ...chapter,
    scenes: chapter.scenes.map((scene) => ({
      ...scene,
      content: "The rope went slack.",
      wordCount: 4,
    })),
  })),
};

const READER = "/projects/saltmere/storyboard/reader";
let answers: Record<string, unknown>;

function World({
  project: opened,
  membership,
}: {
  project: Project;
  membership: MyWorldMembership;
}) {
  const [project, setProject] = useState(opened);
  return (
    <MembershipProvider value={membership}>
      <ProjectProvider value={{ project, setProject }}>
        <StoryboardLayout>
          <p>The authors&apos; page</p>
        </StoryboardLayout>
        <BottomNav projectSlug="saltmere" />
      </ProjectProvider>
    </MembershipProvider>
  );
}

function open(
  path: string,
  params: Record<string, string> = {},
  {
    project = SALTMERE,
    membership = MIRA,
  }: { project?: Project; membership?: MyWorldMembership } = {},
) {
  route = {
    path: `/projects/saltmere/storyboard${path}`,
    params: { slug: "saltmere", ...params },
  };
  render(<World project={project} membership={membership} />);
}

const linksIn = (element: HTMLElement) =>
  within(element)
    .getAllByRole("link")
    .map((link) => [link.textContent, link.getAttribute("href")]);

describe("The storyboard of a player or reader", () => {
  const scrolledTo: string[] = [];

  beforeEach(() => {
    scrolledTo.length = 0;
    connections.length = 0;
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolledTo.push(this.id);
    };
    answers = {
      "/projects/saltmere": SALTMERE,
      [READER]: STORYBOARD,
      [`${READER}/plotlines/the-crossing`]: CROSSING,
      [`${READER}/works/tides`]: TIDES,
    };
    vi.mocked(api).mockReset();
    vi.mocked(api).mockImplementation(async (path) => {
      if (path in answers) return answers[path] as never;
      throw new ApiError(404, null, "Not found");
    });
  });

  afterEach(() => {
    cleanup();
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  });

  it("shows the plotlines and works with links into the workspace, and nothing to edit", async () => {
    open("");

    await screen.findByRole("heading", { name: "Storyboard" });
    const base = "/projects/saltmere/storyboard";
    expect(linksIn(screen.getByRole("region", { name: "Plotlines" }))).toEqual([
      ["The crossing", `${base}/plotlines/the-crossing`],
      ["Landfall", `${base}/plotlines/the-crossing#point-landfall`],
      ["Kael", "/projects/saltmere/entities/characters/kael"],
    ]);
    expect(linksIn(screen.getByRole("region", { name: "Works" }))).toEqual([
      ["Tides", `${base}/works/tides`],
      ["Chapter 1Departure", `${base}/works/tides#chapter-1`],
      ["Setting sail", `${base}/works/tides#scene-sail`],
      ["Kael", "/projects/saltmere/entities/characters/kael"],
    ]);
    expect(screen.queryAllByRole("button")).toEqual([]);
    expect(screen.queryByText("The authors' page")).toBeNull();
  });

  it("shows an author who views the world as a reader the same page", async () => {
    open(
      "",
      {},
      {
        membership: {
          ...MIRA,
          viewingAs: { memberId: "member-mira", name: "Mira" },
        },
      },
    );

    expect(
      await screen.findByRole("region", { name: "Plotlines" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("The authors' page")).toBeNull();
  });

  it("shows an author their own page", () => {
    open("", {}, { membership: { ...MIRA, role: "AUTHOR" } });

    expect(screen.getByText("The authors' page")).toBeInTheDocument();
  });

  it("shows a plotline's points with their scene and event", async () => {
    open("/plotlines/the-crossing", { plotlineSlug: "the-crossing" });

    expect(
      await screen.findByRole("heading", { name: "The crossing" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Kael crosses the sea.")).toBeInTheDocument();
    expect(
      linksIn(screen.getByRole("region", { name: "Plot points" })),
    ).toEqual([
      ["Kael", "/projects/saltmere/entities/characters/kael"],
      ["Setting sail", "/projects/saltmere/storyboard/works/tides#scene-sail"],
      ["The storm", "/projects/saltmere/timeline"],
    ]);
    expect(screen.queryAllByRole("button")).toEqual([]);
  });

  it("shows a work's scene summaries without a manuscript that isn't published", async () => {
    open("/works/tides", { workSlug: "tides" });

    expect(
      await screen.findByText("Kael leaves the harbor."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Manuscript" })).toBeNull();
    expect(screen.queryAllByRole("button")).toEqual([]);
  });

  it("opens a scene's address at the scene on its work's page", async () => {
    open("/works/tides/scenes/sail", { workSlug: "tides", sceneId: "sail" });

    await screen.findByText("Kael leaves the harbor.");
    await waitFor(() => expect(scrolledTo).toEqual(["scene-sail"]));
  });

  it("opens the manuscript's address at a published text", async () => {
    answers[`${READER}/works/tides`] = PUBLISHED;
    open("/works/tides/manuscript", { workSlug: "tides" });

    const manuscript = await screen.findByRole("region", {
      name: "Manuscript",
    });
    expect(
      within(manuscript).getByText("The rope went slack."),
    ).toBeInTheDocument();
    await waitFor(() => expect(scrolledTo).toEqual(["manuscript"]));
  });

  it("shows the storyboard at an address that only authors use", async () => {
    open("/new-plotline");

    expect(
      await screen.findByRole("region", { name: "Works" }),
    ).toBeInTheDocument();
  });

  it("says that a work isn't there", async () => {
    open("/works/secret", { workSlug: "secret" });

    expect(await screen.findByText("Work not found")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Back to the storyboard" }),
    ).toHaveAttribute("href", "/projects/saltmere/storyboard");
  });

  it("offers to try again when the page can't be loaded", async () => {
    vi.mocked(api).mockRejectedValueOnce(new ApiError(500, null, "Try later"));
    open("");

    expect(await screen.findByRole("alert")).toHaveTextContent("Try later");
    act(() => screen.getByRole("button", { name: "Retry" }).click());

    expect(
      await screen.findByRole("region", { name: "Works" }),
    ).toBeInTheDocument();
  });

  it("joins the room of the page that is open", async () => {
    open("/works/tides", { workSlug: "tides" });

    await waitFor(() => expect(connections).toHaveLength(1));
    expect(connections[0]!.rooms).toEqual({
      projectSlug: "saltmere",
      page: { page: { kind: "Work", id: "tides" } },
    });
  });

  it("shows a work under its new name after an author renames it", async () => {
    open("/works/tides", { workSlug: "tides" });
    await waitFor(() => expect(connections).toHaveLength(1));

    delete answers[`${READER}/works/tides`];
    answers[`${READER}/works/currents`] = {
      ...TIDES,
      title: "Currents",
      slug: "currents",
    };
    answers[READER] = {
      ...STORYBOARD,
      works: [{ ...STORYBOARD.works[0]!, title: "Currents", slug: "currents" }],
    };
    act(() => connections[0]!.changed());

    expect(
      await screen.findByRole("heading", { name: "Currents" }),
    ).toBeInTheDocument();
  });

  it("closes an open page, and leaves the navigation, when the switch is turned off", async () => {
    open("");
    await screen.findByRole("region", { name: "Works" });
    expect(screen.getByRole("link", { name: "Story" })).toBeInTheDocument();
    await waitFor(() => expect(connections).toHaveLength(1));

    answers = {
      "/projects/saltmere": { ...SALTMERE, playersSeeStoryboard: false },
    };
    act(() => connections[0]!.changed());

    expect(
      await screen.findByText(
        "The storyboard isn't open to readers in this world.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Works" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Story" })).toBeNull();
  });
});
