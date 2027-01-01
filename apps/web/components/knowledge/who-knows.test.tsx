import { useState } from "react";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  MyWorldMembership,
  Project,
  WorldKind,
  Knowledge,
  KnowledgeGrant,
} from "@loreum/types";
import { EntityHeader } from "@/components/workspace/entity-header";
import { api, ApiError } from "@/lib/api";
import type { KnowledgeDraft } from "@/lib/knowledge";
import { MembershipProvider } from "@/lib/membership-context";
import { ProjectProvider } from "@/lib/project-context";
import { WhoKnows } from "./who-knows";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const KNOWLEDGE = "/projects/saltmere/knowledge/entity/duke";

const KAEL: KnowledgeGrant = {
  id: "grant-kael",
  audience: "CHARACTER",
  character: { id: "kael", name: "Kael", slug: "kael" },
  member: null,
  from: null,
  active: true,
  note: null,
};
const FEAST = { eventId: "feast", label: "The Feast", date: "Year 12" };

const project = (kind: WorldKind) =>
  ({
    id: "project-1",
    slug: "saltmere",
    ownerId: "dana",
    kind,
    readOnlySince: null,
  }) as Project;

const membership = (
  kind: WorldKind,
  role: MyWorldMembership["role"] = "OWNER",
): MyWorldMembership => ({
  world: {
    slug: "saltmere",
    name: "Saltmere",
    description: null,
    kind,
    theme: "loreum",
    ownerName: "Dana",
  },
  role,
  isAdmin: role === "OWNER",
  status: "ACTIVE",
  characters: [],
  viewingAs: null,
  abilities: { comment: true, partyNotes: true, connectAi: true },
});

/** What the server answers about who knows the record. */
let saved: Knowledge;
beforeEach(() => {
  window.localStorage.clear();
  saved = { secret: true, grants: [KAEL] };
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === KNOWLEDGE) return saved;
    if (path.endsWith("/entities?type=CHARACTER")) {
      return [
        { id: "kael", name: "Kael", slug: "kael" },
        { id: "orrin", name: "Orrin", slug: "orrin" },
      ];
    }
    if (path.endsWith("/timeline")) {
      return [{ id: "feast", name: "The Feast", date: "Year 12" }];
    }
    if (path.endsWith("/members")) {
      return {
        members: [
          {
            id: "m-mira",
            name: "Mira",
            role: "PLAYER",
            characters: [{ id: "kael", name: "Kael", slug: "kael" }],
          },
          { id: "m-tom", name: "Tom", role: "PLAYER", characters: [] },
          { id: null, name: "Dana", role: "OWNER", characters: [] },
        ],
      };
    }
    throw new Error(`unexpected request ${path}`);
  });
});

function World({
  kind = "TABLETOP",
  role,
  children,
}: {
  kind?: WorldKind;
  role?: MyWorldMembership["role"];
  children: React.ReactNode;
}) {
  return (
    <MembershipProvider value={membership(kind, role)}>
      <ProjectProvider value={{ project: project(kind), setProject: vi.fn() }}>
        {children}
      </ProjectProvider>
    </MembershipProvider>
  );
}

function Field({
  recordId = "duke",
  secret = true,
  onValue,
}: {
  recordId?: string | null;
  secret?: boolean;
  onValue?: (value: KnowledgeDraft) => void;
}) {
  const [value, setValue] = useState<KnowledgeDraft>({ secret, grants: null });
  return (
    <WhoKnows
      id="who"
      projectSlug="saltmere"
      kind="entity"
      recordId={recordId}
      value={value}
      onChange={(next) => {
        setValue(next);
        onValue?.(next);
      }}
    />
  );
}

const button = (name: string | RegExp) => screen.findByRole("button", { name });

async function pick(picker: string | RegExp, option: RegExp) {
  fireEvent.click(await button(picker));
  fireEvent.click(await button(option));
}

describe("WhoKnows", () => {
  it("states who knows a secret record before it is opened", async () => {
    render(
      <World>
        <Field />
      </World>,
    );
    expect(await button("Who knows this? Known by Kael")).toBeInTheDocument();
  });

  it("offers characters and players in a tabletop world, with each character's player", async () => {
    render(
      <World>
        <Field />
      </World>,
    );
    fireEvent.click(await button("Who knows this? Known by Kael"));

    expect(await screen.findByText("Kael (Mira)")).toBeInTheDocument();
    expect(await button("Add a character")).toBeInTheDocument();
    expect(await button("Add a player")).toBeInTheDocument();
    expect(
      screen.getByRole("checkbox", { name: "All players" }),
    ).not.toBeChecked();
  });

  it("says a reveal stays hidden when the event it starts from was deleted", async () => {
    saved = {
      secret: true,
      grants: [
        {
          ...KAEL,
          from: {
            eventId: null,
            label: "a deleted event",
            date: null,
            dateWritten: null,
          },
          active: false,
        },
      ],
    };
    render(
      <World>
        <Field />
      </World>,
    );
    fireEvent.click(await button("Who knows this? Known by Kael"));

    expect(
      await screen.findByText(
        "The event this starts from was deleted, so it stays hidden. Choose another event.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/^Starts when/)).toBeNull();
  });

  it.each(["STORY", "VIDEO_GAME"] as const)(
    "offers only characters in a %s world, and asks for no members",
    async (kind) => {
      render(
        <World kind={kind}>
          <Field />
        </World>,
      );
      fireEvent.click(await button("Who knows this? Known by Kael"));

      expect(await button("Add a character")).toBeInTheDocument();
      expect(
        screen.getByText(/what a character knows in the story/),
      ).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Add a player" })).toBeNull();
      expect(
        screen.queryByRole("checkbox", { name: "All players" }),
      ).toBeNull();
      expect(
        vi.mocked(api).mock.calls.some(([path]) => path.endsWith("/members")),
      ).toBe(false);
    },
  );

  it("lets the author choose who knows a record before its first save", async () => {
    const onValue = vi.fn();
    render(
      <World>
        <Field recordId={null} secret={false} onValue={onValue} />
      </World>,
    );
    fireEvent.click(await button("Who knows this? Everyone"));
    fireEvent.click(screen.getByRole("radio", { name: "Secret" }));
    fireEvent.click(
      await screen.findByRole("checkbox", { name: "All players" }),
    );

    expect(onValue).toHaveBeenLastCalledWith({
      secret: true,
      grants: {
        set: [
          {
            audience: "ALL_PLAYERS",
            character: null,
            member: null,
            from: null,
            note: null,
          },
        ],
        remove: [],
      },
    });
    expect(
      vi.mocked(api).mock.calls.some(([path]) => path.includes("/knowledge/")),
    ).toBe(false);
  });

  it("can't change who knows a record until the saved answer has loaded", async () => {
    vi.mocked(api).mockRejectedValue(new ApiError(500, null, "Try later"));
    render(
      <World>
        <Field />
      </World>,
    );
    fireEvent.click(await button("Who knows this? Secret"));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't load who knows this: Try later",
    );
    expect(
      screen.queryByRole("button", { name: "Add a character" }),
    ).toBeNull();
  });

  it("isn't shown to a player", () => {
    render(
      <World role="PLAYER">
        <Field />
      </World>,
    );
    expect(screen.queryByRole("button")).toBeNull();
    expect(api).not.toHaveBeenCalled();
  });
});

describe("a record's form with WhoKnows", () => {
  function renderHeader(
    onSave = vi.fn<(values: unknown) => Promise<void>>(async () => {}),
    { restored = false } = {},
  ) {
    const { unmount } = render(
      <World>
        <EntityHeader
          projectSlug="saltmere"
          recordId="duke"
          kind="Character"
          name="The Duke"
          summary={null}
          secret
          requirement={null}
          draftKey="project-1/duke/header"
          onSave={onSave}
          onDelete={async () => {}}
        />
      </World>,
    );
    // A kept draft opens the form itself.
    if (!restored) {
      fireEvent.click(
        screen.getByRole("button", { name: "Edit name and summary" }),
      );
    }
    return { onSave, unmount };
  }

  const ORRIN_KNOWS = {
    set: [
      {
        audience: "CHARACTER",
        character: { id: "orrin" },
        from: { eventId: FEAST.eventId, date: FEAST.date },
        note: "Saw the vial",
      },
    ],
    remove: [],
  };
  const SAVED = { name: "The Duke", summary: null };

  async function addOrrinFromTheFeast() {
    fireEvent.click(await button("Who knows this? Known by Kael"));
    await waitFor(async () => {
      if (!screen.queryByRole("button", { name: /^Orrin/ })) {
        fireEvent.click(await button("Add a character"));
      }
      expect(screen.getByRole("button", { name: /^Orrin/ })).toBeVisible();
    });
    fireEvent.click(screen.getByRole("button", { name: /^Orrin/ }));
    await pick(/^When Orrin knows it/, /^The Feast/);
    fireEvent.click(await button("Add a note about Orrin"));
    fireEvent.change(
      screen.getByRole("textbox", { name: "Note about Orrin" }),
      {
        target: { value: "Saw the vial" },
      },
    );
  }

  it("sends the changed grant in the record's own save, and nothing before it", async () => {
    const { onSave } = renderHeader();
    await addOrrinFromTheFeast();
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("Save"));

    await waitFor(() =>
      expect(onSave.mock.calls).toEqual([
        [{ ...SAVED, knowledge: ORRIN_KNOWS }],
      ]),
    );
    expect(
      vi.mocked(api).mock.calls.filter(([, init]) => init?.method),
    ).toEqual([]);
  });

  it("keeps the choices and says so when the save fails", async () => {
    const onSave = vi
      .fn<(values: unknown) => Promise<void>>(async () => {})
      .mockRejectedValueOnce(new ApiError(500, null, "Try later"));
    renderHeader(onSave);
    await addOrrinFromTheFeast();
    fireEvent.click(screen.getByText("Save"));

    expect(await screen.findByText(/Try later/)).toBeInTheDocument();
    expect(document.getElementById("record-secret")).toHaveAccessibleName(
      "Who knows this? Known by Kael and Orrin",
    );

    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
    expect(onSave.mock.calls[1]).toEqual(onSave.mock.calls[0]);
  });

  it("doesn't bring back a grant that was removed after the draft was kept", async () => {
    const first = renderHeader();
    await addOrrinFromTheFeast();
    first.unmount();
    // Another author takes the record from Kael.
    saved = { secret: true, grants: [] };

    const { onSave } = renderHeader(undefined, { restored: true });
    expect(await button("Who knows this? Known by Orrin")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Save"));

    await waitFor(() =>
      expect(onSave.mock.calls).toEqual([
        [{ ...SAVED, knowledge: ORRIN_KNOWS }],
      ]),
    );
  });

  it("shares a record with one player and with all of them", async () => {
    const { onSave } = renderHeader();
    fireEvent.click(await button("Who knows this? Known by Kael"));
    const panel = await screen.findByRole("dialog");
    await within(panel).findByText("Kael (Mira)");
    fireEvent.click(within(panel).getByRole("button", { name: "Remove Kael" }));
    await pick("Add a player", /^Tom/);
    fireEvent.click(screen.getByRole("checkbox", { name: "All players" }));
    fireEvent.click(screen.getByText("Save"));

    const fromTheStart = { from: null, note: null };
    await waitFor(() =>
      expect(onSave.mock.calls).toEqual([
        [
          {
            ...SAVED,
            knowledge: {
              set: [
                {
                  ...fromTheStart,
                  audience: "MEMBER",
                  member: { id: "m-tom" },
                },
                { ...fromTheStart, audience: "ALL_PLAYERS" },
              ],
              remove: [{ audience: "CHARACTER", character: { id: "kael" } }],
            },
          },
        ],
      ]),
    );
  });
});
