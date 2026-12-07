import {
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
  RelationshipBound,
} from "@loreum/types";
import { api } from "@/lib/api";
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

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const ENTITY_URL = "/projects/reach/entities/rebel-alliance";

function dateBound(date: string, dateValue: number): RelationshipBound {
  return {
    eventId: null,
    eventName: null,
    eventDate: null,
    date,
    dateValue,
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
    projectId: "project-1",
    sourceEntityId: member.id,
    targetEntityId: "alliance",
    kind: "membership",
    label: "Member of",
    targetLabel: "Has member",
    bidirectional: false,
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
  creditKind: "NONE",
  creditName: null,
  creditUrl: null,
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

function mockEntity(entity: unknown) {
  vi.mocked(api).mockImplementation(((url: string) => {
    if (url === ENTITY_URL) return Promise.resolve(entity);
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

async function renderPage() {
  render(
    <ProjectProvider value={{ project, setProject: () => {} }}>
      <BuiltInTypeColorsValueProvider
        value={{ colors: null, error: null, setColor: () => {} }}
      >
        <OrganizationPage />
      </BuiltInTypeColorsValueProvider>
    </ProjectProvider>,
  );
  await screen.findByRole("heading", { level: 1, name: "Rebel Alliance" });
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

    fireEvent.click(screen.getByRole("button", { name: "Add member" }));

    const dialog = await screen.findByRole("dialog", {
      name: "New relationship",
    });
    expect(
      within(dialog).getByRole("switch", { name: "Membership" }),
    ).toBeChecked();
    expect(labelValue("Label")).toBe("Member of");
    expect(labelValue("Other side's label")).toBe("Has member");
    await waitFor(() =>
      expect(within(dialog).getByLabelText("Target entity")).toHaveTextContent(
        "Rebel Alliance",
      ),
    );
  });
});
