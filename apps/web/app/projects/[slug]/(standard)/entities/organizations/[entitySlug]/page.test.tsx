import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  EntityHub,
  EntityHubRef,
  EntityHubRelationship,
  Project,
  Relationship,
  RelationshipBound,
} from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import type { TimelineConfig } from "@/lib/timeline-dates";
import { labelValue } from "@/components/relationships/label-field-actions";
import { BuiltInTypeColorsValueProvider } from "@/lib/built-in-type-colors-context";
import { ProjectProvider } from "@/lib/project-context";
import OrganizationPage from "./page";

const router = { replace: vi.fn(), push: vi.fn() };

vi.mock("next/navigation", () => ({
  useParams: () => ({ slug: "reach", entitySlug: "rebel-alliance" }),
  useRouter: () => router,
  usePathname: () => "/projects/reach/entities/organizations/rebel-alliance",
}));

vi.mock("@/lib/api", async (importOriginal) => {
  const api = vi.fn();
  return {
    ...(await importOriginal<typeof import("@/lib/api")>()),
    api,
    apiWithHistoryEntry: async (...args: unknown[]) => ({
      data: await api(...args),
      historyEntryId: "entry-1",
    }),
  };
});

const ENTITY_URL = "/projects/reach/entities/rebel-alliance";

function dateBound(date: string, dateValue: number): RelationshipBound {
  return {
    eventId: null,
    eventName: null,
    eventDate: null,
    eventDateWritten: null,
    date,
    dateValue,
    dateWritten: null,
    needsEvent: false,
  };
}

const leia: EntityHubRef = {
  id: "leia",
  name: "Leia Organa",
  slug: "leia-organa",
  type: "CHARACTER",
};
const luke: EntityHubRef = {
  id: "luke",
  name: "Luke Skywalker",
  slug: "luke-skywalker",
  type: "CHARACTER",
};
const han: EntityHubRef = {
  id: "han",
  name: "Han Solo",
  slug: "han-solo",
  type: "CHARACTER",
};

/** A membership of `member` in the Rebel Alliance. */
function membership(
  member: EntityHubRef,
  fields: Partial<EntityHubRelationship> & Pick<EntityHubRelationship, "id">,
): EntityHub["targetRelationships"][number] {
  return {
    secret: false,
    projectId: "project-1",
    sourceEntityId: member.id,
    targetEntityId: "alliance",
    kind: "membership",
    meaning: null,
    label: "Member of",
    targetLabel: "Has member",
    bidirectional: false,
    family: null,
    description: null,
    metadata: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    start: null,
    end: null,
    period: { start: null, end: null },
    sourceAge: null,
    targetAge: null,
    ...fields,
    sourceEntity: member,
  };
}

function alliance(
  targetRelationships: EntityHub["targetRelationships"],
): unknown {
  return {
    id: "alliance",
    name: "Rebel Alliance",
    slug: "rebel-alliance",
    type: "ORGANIZATION",
    summary: null,
    description: null,
    backstory: null,
    secrets: null,
    notes: null,
    imageUrl: null,
    gallery: [],
    names: [],
    formerSlugs: [],
    statuses: [],
    organization: {
      ideology: null,
      territory: null,
      status: null,
      parentOrgId: null,
      parentOrg: null,
    },
    sourceRelationships: [],
    targetRelationships,
    timelineEventEntities: [],
    loreArticleEntities: [],
    entityTags: [],
  };
}

const project: Project = {
  id: "project-1",
  name: "Reach",
  slug: "reach",
  description: null,
  visibility: "PRIVATE",
  ownerId: "user-1",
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
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const CONFIG: TimelineConfig = {
  timelineMode: "standard",
  timelineStart: 2040,
  timelineEnd: 2100,
  timelineLabelPrefix: null,
  timelineLabelSuffix: null,
  timelineBeforeZeroPrefix: null,
  timelineBeforeZeroSuffix: null,
  timelineZeroSide: "after",
};

/**
 * Answers the page's and dialogs' reads. `entity` is read on every fetch, so
 * a test can change what a refetch returns; `records` answers other reads by
 * URL, and `write` answers POST, PATCH, and DELETE.
 */
function mockApi({
  entity,
  records = {},
  write = () => Promise.resolve(undefined),
}: {
  entity: () => unknown;
  records?: Record<string, unknown>;
  write?: (url: string, init: RequestInit) => Promise<unknown>;
}) {
  vi.mocked(api).mockImplementation(((url: string, init?: RequestInit) => {
    if (init?.method) return write(url, init);
    if (url === ENTITY_URL) return Promise.resolve(entity());
    if (url in records) return Promise.resolve(records[url]);
    if (url.endsWith("/timeline-config")) return Promise.resolve(CONFIG);
    if (url === "/projects/reach/entities") {
      return Promise.resolve([
        { ...luke, character: { gender: "Male" } },
        {
          id: "alliance",
          name: "Rebel Alliance",
          slug: "rebel-alliance",
          type: "ORGANIZATION",
          character: null,
        },
      ]);
    }
    if (url.includes("/history?")) {
      return Promise.resolve({ entries: [], total: 0 });
    }
    return Promise.resolve([]);
  }) as typeof api);
}

function mockEntity(entity: unknown) {
  mockApi({ entity: () => entity });
}

/** The requests the page sent with a method, as [url, method] pairs. */
function writes(): [string, string | undefined][] {
  return vi
    .mocked(api)
    .mock.calls.filter(([, init]) => init?.method)
    .map(([url, init]) => [url, init?.method]);
}

const hanFirst = membership(han, {
  id: "han-first",
  start: dateBound("0 BBY", 0),
  period: { start: 0, end: null },
});
const hanSecond = membership(han, {
  id: "han-second",
  label: "General of",
  start: dateBound("2 ABY", 2),
  end: dateBound("4 ABY", 4),
  period: { start: 2, end: 4 },
});

/**
 * Renders the page and waits for it to load. The async act waits for the
 * mocked requests and every render they cause, so the test doesn't poll
 * against a one-second timeout that a busy worker can outlast.
 */
async function renderPage(world: Project = project) {
  await act(async () => {
    render(
      <ProjectProvider value={{ project: world, setProject: () => {} }}>
        <BuiltInTypeColorsValueProvider
          value={{ colors: null, error: null, setColor: () => {} }}
        >
          <OrganizationPage />
        </BuiltInTypeColorsValueProvider>
      </ProjectProvider>,
    );
  });
  expect(
    screen.getByRole("heading", { level: 1, name: "Rebel Alliance" }),
  ).toBeInTheDocument();
}

/**
 * Opens the New relationship dialog with Add member. The dialog requests the
 * project's entities and names itself after its title mounts; the async act
 * waits for both, where a findByRole would poll against a one-second timeout.
 */
async function openAddMember(): Promise<HTMLElement> {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Add member" }));
  });
  return screen.getByRole("dialog", { name: "New relationship" });
}

/** The text of each row of the Members list. */
function memberRows(): string[] {
  return within(screen.getByRole("list", { name: "Members" }))
    .getAllByRole("listitem")
    .map((item) => item.textContent ?? "");
}

beforeEach(() => {
  window.localStorage.clear();
  vi.mocked(api).mockReset();
});

describe("organization page", () => {
  it("members list each membership with its period and mark ended ones as former", async () => {
    mockEntity(
      alliance([
        membership(luke, {
          id: "luke-member",
          start: dateBound("0 BBY", 0),
          period: { start: 0, end: null },
        }),
        membership(leia, {
          id: "leia-member",
          start: dateBound("2 BBY", -2),
          end: dateBound("4 ABY", 4),
          period: { start: -2, end: 4 },
        }),
      ]),
    );

    await renderPage();

    expect(memberRows()).toEqual([
      "Leia Organa Member of from 2 BBY to 4 ABY Former",
      "Luke Skywalker Member of from 0 BBY",
    ]);
  });

  it("a membership whose role is one word is flagged", async () => {
    mockEntity(
      alliance([membership(luke, { id: "luke-leader", label: "Leader" })]),
    );

    await renderPage();

    expect(memberRows()).toEqual([
      'Luke Skywalker Leader Edit the role into a phrase, such as "Leader of"',
    ]);
  });

  it("two overlapping memberships of one character are both flagged", async () => {
    mockEntity(
      alliance([
        membership(han, {
          id: "han-first",
          start: dateBound("0 BBY", 0),
          period: { start: 0, end: null },
        }),
        membership(han, {
          id: "han-second",
          start: dateBound("2 ABY", 2),
          end: dateBound("4 ABY", 4),
          period: { start: 2, end: 4 },
        }),
      ]),
    );

    await renderPage();

    expect(memberRows()).toEqual([
      "Han Solo Member of from 0 BBY Overlaps another membership of the same pair",
      "Han Solo Member of from 2 ABY to 4 ABY Former Overlaps another membership of the same pair",
    ]);
  });

  it("lists memberships only under Members, and other relationships under Relationships", async () => {
    mockEntity(
      alliance([
        membership(luke, { id: "luke-member" }),
        {
          ...membership(leia, {
            id: "leia-founder",
            kind: "general",
            label: "Founder of",
            targetLabel: "Founded by",
          }),
        },
      ]),
    );

    await renderPage();

    expect(memberRows()).toEqual(["Luke Skywalker Member of"]);
    expect(
      within(screen.getByRole("list", { name: "Relationships" }))
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["Founded by Leia Organa"]);
  });

  it("Add member opens a new membership in this organization", async () => {
    mockEntity(alliance([]));
    await renderPage();

    const dialog = await openAddMember();

    expect(
      within(dialog).getByRole("switch", { name: "Membership" }),
    ).toBeChecked();
    expect(labelValue("Label")).toBe("Member of");
    expect(labelValue("Other side's label")).toBe("Has member");
    expect(within(dialog).getByLabelText("Target entity")).toHaveTextContent(
      "Rebel Alliance",
    );
  });

  it("removes the chosen membership by its id after confirmation, once, and lists what remains", async () => {
    let removed = false;
    mockApi({
      entity: () => alliance(removed ? [hanFirst] : [hanFirst, hanSecond]),
      write: () => {
        removed = true;
        return Promise.resolve(undefined);
      },
    });
    await renderPage();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Remove Han Solo's membership from 2 ABY to 4 ABY",
      }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Remove Han Solo's membership?",
    });
    expect(dialog).toHaveTextContent(
      "Both Han Solo and Rebel Alliance stay; only this membership is removed. You can undo the delete from History.",
    );
    const confirm = within(dialog).getByRole("button", {
      name: "Remove membership",
    });
    await act(async () => {
      fireEvent.click(confirm);
      fireEvent.click(confirm);
    });

    expect(writes()).toEqual([
      ["/projects/reach/relationships/han-second", "DELETE"],
    ]);
    await waitFor(() =>
      expect(memberRows()).toEqual(["Han Solo Member of from 0 BBY"]),
    );
  });

  it("shows why a membership couldn't be removed", async () => {
    mockApi({
      entity: () => alliance([hanFirst, hanSecond]),
      write: () =>
        Promise.reject(
          new ApiError(404, {}, "That relationship no longer exists."),
        ),
    });
    await renderPage();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Remove Han Solo's membership from 2 ABY to 4 ABY",
      }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Remove Han Solo's membership?",
    });
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Remove membership" }),
      );
    });

    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "That relationship no longer exists.",
    );
  });

  it("opens the chosen membership in the edit dialog", async () => {
    const record: Relationship = {
      ...hanSecond,
      sourceEntity: han,
      targetEntity: {
        id: "alliance",
        name: "Rebel Alliance",
        slug: "rebel-alliance",
        type: "ORGANIZATION",
      },
    };
    mockApi({
      entity: () => alliance([hanFirst, hanSecond]),
      records: { "/projects/reach/relationships/han-second": record },
    });
    await renderPage();

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", {
          name: "Edit Han Solo's membership from 2 ABY to 4 ABY",
        }),
      );
    });

    const dialog = await screen.findByRole("dialog", {
      name: "Edit relationship",
    });
    expect(
      within(dialog).getByRole("switch", { name: "Membership" }),
    ).toBeChecked();
    expect(labelValue("Label")).toBe("General of");
    expect(labelValue("Other side's label")).toBe("Has member");
  });

  it("lists a member added through the dialog", async () => {
    let added = false;
    mockApi({
      entity: () =>
        alliance(
          added
            ? [
                membership(luke, {
                  id: "luke-member",
                  start: dateBound("0 BBY", 0),
                  period: { start: 0, end: null },
                }),
              ]
            : [],
        ),
      write: () => {
        added = true;
        return Promise.resolve({ id: "luke-member" });
      },
    });
    await renderPage();

    const dialog = await openAddMember();
    fireEvent.click(within(dialog).getByLabelText("Source entity"));
    fireEvent.click(
      await screen.findByRole("option", { name: /Luke Skywalker/ }),
    );
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    });

    expect(writes()).toEqual([["/projects/reach/relationships", "POST"]]);
    await waitFor(() =>
      expect(memberRows()).toEqual(["Luke Skywalker Member of from 0 BBY"]),
    );
  });

  it("shows a membership's description under its member, linked to the member's page", async () => {
    mockEntity(
      alliance([
        membership(leia, {
          id: "leia-member",
          description: "Ran the Alliance's diplomatic corps.",
        }),
      ]),
    );

    await renderPage();

    expect(memberRows()).toEqual([
      "Leia Organa Member of Ran the Alliance's diplomatic corps.",
    ]);
    expect(screen.getByRole("link", { name: "Leia Organa" })).toHaveAttribute(
      "href",
      "/projects/reach/entities/characters/leia-organa",
    );
  });

  it("shows a read-only world's organization with its members and no controls that change it", async () => {
    mockEntity(
      alliance([
        membership(luke, {
          id: "luke-member",
          start: dateBound("0 BBY", 0),
          period: { start: 0, end: null },
        }),
      ]),
    );

    await renderPage({ ...project, readOnlySince: "2026-12-01T00:00:00.000Z" });

    expect(memberRows()).toEqual(["Luke Skywalker Member of from 0 BBY"]);
    expect(
      screen.queryAllByRole("button").map((button) => button.textContent),
    ).toEqual([]);
    expect(writes()).toEqual([]);
  });
});
