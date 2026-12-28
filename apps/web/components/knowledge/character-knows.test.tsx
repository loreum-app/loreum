import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  MyWorldMembership,
  Project,
  WorldRole,
  CharacterKnowledgeItem,
} from "@loreum/types";
import { api } from "@/lib/api";
import { MembershipProvider } from "@/lib/membership-context";
import { ProjectProvider } from "@/lib/project-context";
import { CharacterKnows } from "./character-knows";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const POISON: CharacterKnowledgeItem = {
  kind: "lore",
  id: "lore-1",
  label: "The poisoned king",
  record: {
    model: "LoreArticle",
    name: "The poisoned king",
    slug: "the-poisoned-king",
    entityType: null,
    itemTypeSlug: null,
  },
  from: {
    eventId: "feast",
    label: "The Feast",
    date: "Year 12",
    dateWritten: null,
  },
  active: true,
  note: "Saw the vial",
};
const MASKED_DUKE: CharacterKnowledgeItem = {
  kind: "name",
  id: "name-1",
  label: "The Masked Duke",
  record: {
    model: "Entity",
    name: "The Duke",
    slug: "the-duke",
    entityType: "CHARACTER",
    itemTypeSlug: null,
  },
  from: null,
  active: true,
  note: null,
};

function show(role: WorldRole, readOnlySince: string | null = null) {
  const membership = { role, status: "ACTIVE", viewingAs: null };
  render(
    <ProjectProvider
      value={{
        project: { slug: "saltmere", readOnlySince } as Project,
        setProject: () => {},
      }}
    >
      <MembershipProvider value={membership as MyWorldMembership}>
        <CharacterKnows
          projectSlug="saltmere"
          characterId="kael"
          characterName="Kael"
        />
      </MembershipProvider>
    </ProjectProvider>,
  );
}

beforeEach(() => vi.mocked(api).mockReset());

describe("CharacterKnows", () => {
  it("lists what the character knows in the order given, with links", async () => {
    vi.mocked(api).mockResolvedValue([MASKED_DUKE, POISON]);
    show("OWNER");

    const links = await screen.findAllByRole("link");
    expect(links.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["The Masked Duke", "/projects/saltmere/entities/characters/the-duke"],
      ["The poisoned king", "/projects/saltmere/lore/the-poisoned-king"],
    ]);
    const [name, lore] = screen.getAllByRole("listitem");
    expect(name).toHaveTextContent("Other name, The Duke");
    expect(name).toHaveTextContent("From the start");
    expect(lore).toHaveTextContent("From The Feast");
    expect(lore).toHaveTextContent("Saw the vial");
    expect(vi.mocked(api).mock.calls).toEqual([
      ["/projects/saltmere/knowledge/characters/kael"],
    ]);
  });

  it("calls a secret section by its words without their link code", async () => {
    vi.mocked(api).mockResolvedValue([
      {
        ...POISON,
        kind: "section",
        label: "The [[The Duke|duke]] *poisoned* the wine.",
      },
    ]);
    show("OWNER");

    expect(await screen.findByRole("link")).toHaveTextContent(
      /^The duke poisoned the wine\.$/,
    );
  });

  it("invites the author to add something when the character knows nothing", async () => {
    vi.mocked(api).mockResolvedValue([]);
    show("OWNER");

    expect(
      await screen.findByText(/Kael knows no secrets yet/),
    ).toBeInTheDocument();
  });

  it("still lists the secrets in a read-only world, without inviting an edit", async () => {
    vi.mocked(api).mockResolvedValue([]);
    show("OWNER", "2026-12-01T00:00:00.000Z");

    expect(await screen.findByText("Kael knows no secrets yet.")).toBeVisible();
  });

  it("shows nothing to a player, and asks for nothing", () => {
    show("PLAYER");

    expect(screen.queryByText("Knows")).toBeNull();
    expect(api).not.toHaveBeenCalled();
  });
});
