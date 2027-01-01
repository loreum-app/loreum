import { useState } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { draftKey, writeDraft } from "@/lib/drafts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ItemTypeWithCount,
  MyWorldMembership,
  Project,
} from "@loreum/types";
import { MembershipProvider } from "@/lib/membership-context";

const OWNER_MEMBERSHIP: MyWorldMembership = {
  world: {
    slug: "reach",
    name: "Reach",
    description: null,
    kind: "STORY",
    theme: "loreum",
    ownerName: "Dana",
  },
  role: "OWNER",
  isAdmin: true,
  status: "ACTIVE",
  characters: [],
  viewingAs: null,
  abilities: { comment: true, partyNotes: true, connectAi: true },
};
import { api, ApiError } from "@/lib/api";
import { CustomTypesValueProvider } from "@/lib/custom-types-context";
import { ProjectProvider } from "@/lib/project-context";
import {
  labelValue,
  typeLabel,
} from "@/components/relationships/label-field-actions";
import type { CreateRelationshipRequest } from "@loreum/types";
import type { TimelineConfig } from "@/lib/timeline-dates";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
import { CreateApiKeyDialog } from "./create-api-key-dialog";
import { CreateEntityDialog } from "./create-entity-dialog";
import { CreateEraDialog } from "./create-era-dialog";
import { CreateLoreArticleDialog } from "./create-lore-article-dialog";
import { CreatePlotlineDialog } from "./create-plotline-dialog";
import { CreateRelationshipDialog } from "./create-relationship-dialog";
import { CreateTagDialog } from "./create-tag-dialog";
import { CreateTimelineEventDialog } from "./create-timeline-event-dialog";
import { CreateWorkDialog } from "./create-work-dialog";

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

const REACH: Project = {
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
  creditKind: "CUSTOM",
  creditName: "Ash",
  creditUrl: null,
  grandfathered: false,
  readOnlySince: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Each create dialog, its title, and a text field to type into. */
const DIALOGS: {
  title: string;
  field: string;
  render: (props: DialogProps) => React.ReactNode;
}[] = [
  {
    title: "New character",
    field: "Name",
    render: (props) => (
      <CreateEntityDialog
        {...props}
        projectSlug="reach"
        defaultType="CHARACTER"
        onCreated={vi.fn()}
      />
    ),
  },
  {
    title: "New timeline event",
    field: "Name",
    render: (props) => (
      <CreateTimelineEventDialog
        {...props}
        projectSlug="reach"
        onCreated={vi.fn()}
      />
    ),
  },
  {
    title: "New era",
    field: "Name",
    render: (props) => (
      <CreateEraDialog
        {...props}
        projectSlug="reach"
        config={CONFIG}
        onCreated={vi.fn()}
      />
    ),
  },
  {
    title: "New lore article",
    field: "Title",
    render: (props) => (
      <CreateLoreArticleDialog
        {...props}
        projectSlug="reach"
        categories={[]}
        onCreated={vi.fn()}
      />
    ),
  },
  {
    title: "New plotline",
    field: "Name",
    render: (props) => (
      <CreatePlotlineDialog
        {...props}
        projectSlug="reach"
        onCreated={vi.fn()}
      />
    ),
  },
  {
    title: "New work",
    field: "Title",
    render: (props) => (
      <CreateWorkDialog {...props} projectSlug="reach" onCreated={vi.fn()} />
    ),
  },
  {
    title: "New relationship",
    field: "Description",
    render: (props) => (
      <CreateRelationshipDialog
        {...props}
        projectSlug="reach"
        onCreated={vi.fn()}
      />
    ),
  },
  {
    title: "New tag",
    field: "Name",
    render: (props) => (
      <CreateTagDialog {...props} projectSlug="reach" onCreated={vi.fn()} />
    ),
  },
  {
    title: "Create API key",
    field: "Name",
    render: (props) => (
      <CreateApiKeyDialog {...props} projectSlug="reach" onCreated={vi.fn()} />
    ),
  },
];

/** A page with a button that opens the dialog, as the app's pages have. */
function Page({ dialog }: { dialog: (props: DialogProps) => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <ProjectProvider value={{ project: REACH, setProject: vi.fn() }}>
      <CustomTypesValueProvider
        value={{
          types: [],
          error: null,
          reload: vi.fn(),
          upsert: vi.fn(),
          remove: vi.fn(),
        }}
      >
        <button onClick={() => setOpen(true)}>Open</button>
        {dialog({ open, onOpenChange: setOpen })}
        <UnsavedChangesDialog />
      </CustomTypesValueProvider>
    </ProjectProvider>
  );
}

function openDialog(title: string) {
  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  return screen.getByRole("dialog", { name: title });
}

function pressEscape(dialog: HTMLElement) {
  fireEvent.keyDown(dialog, { key: "Escape" });
}

async function answer(choice: "Stay" | "Discard") {
  const question = await screen.findByRole("dialog", {
    name: "Discard changes?",
  });
  await act(async () => {
    fireEvent.click(within(question).getByRole("button", { name: choice }));
  });
}

beforeEach(() => {
  window.localStorage.clear();
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation(((url: string) =>
    Promise.resolve(
      url.endsWith("/timeline-config") ? CONFIG : [],
    )) as typeof api);
});

describe.each(DIALOGS)(
  "the $title dialog",
  ({ title, field, render: dialog }) => {
    it("closes at once when nothing has been typed", () => {
      render(<Page dialog={dialog} />);

      pressEscape(openDialog(title));

      expect(
        screen.queryByRole("dialog", { name: "Discard changes?" }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("dialog", { name: title }),
      ).not.toBeInTheDocument();
    });

    it("asks before closing with text typed in, and keeps the text on Stay", async () => {
      render(<Page dialog={dialog} />);
      const form = openDialog(title);
      fireEvent.change(within(form).getByLabelText(field), {
        target: { value: "Low Water" },
      });

      pressEscape(form);
      await answer("Stay");

      expect(
        within(screen.getByRole("dialog", { name: title })).getByLabelText(
          field,
        ),
      ).toHaveValue("Low Water");
    });

    it("closes and empties the form when the user chooses Discard", async () => {
      render(<Page dialog={dialog} />);
      const form = openDialog(title);
      fireEvent.change(within(form).getByLabelText(field), {
        target: { value: "Low Water" },
      });

      pressEscape(form);
      await answer("Discard");

      expect(
        screen.queryByRole("dialog", { name: title }),
      ).not.toBeInTheDocument();
      expect(within(openDialog(title)).getByLabelText(field)).toHaveValue("");
    });
  },
);

describe("creating from a dialog", () => {
  it("closes without asking once the work is created", async () => {
    vi.mocked(api).mockResolvedValueOnce({
      id: "work-1",
      title: "Low Water",
      _count: { chapters: 0 },
    });
    function WorkPage() {
      const [open, setOpen] = useState(true);
      return (
        <ProjectProvider value={{ project: REACH, setProject: vi.fn() }}>
          <CreateWorkDialog
            open={open}
            onOpenChange={setOpen}
            projectSlug="reach"
            onCreated={() => setOpen(false)}
          />
          <UnsavedChangesDialog />
        </ProjectProvider>
      );
    }
    render(<WorkPage />);
    const form = screen.getByRole("dialog", { name: "New work" });
    fireEvent.change(within(form).getByLabelText("Title"), {
      target: { value: "Low Water" },
    });

    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: "Create" }));
    });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("creating a record of a type", () => {
  it("starts with the field values it is given, saves them, and closes without asking", async () => {
    const type = {
      id: "t1",
      name: "Spells",
      slug: "spells",
      fieldSchema: [{ key: "school", label: "School", type: "text" }],
    } as unknown as ItemTypeWithCount;
    vi.mocked(api).mockResolvedValue([]);
    const create = vi.fn().mockResolvedValue({ id: "e1" });
    const onOpenChange = vi.fn();
    const nothing = () => undefined;
    render(
      <CustomTypesValueProvider
        value={{
          types: [type],
          error: null,
          reload: nothing,
          upsert: nothing,
          remove: nothing,
        }}
      >
        <CreateEntityDialog
          open
          onOpenChange={onOpenChange}
          projectSlug="reach"
          defaultType="ITEM"
          itemTypeId="t1"
          initialFields={{ school: "Fire" }}
          create={create}
          onCreated={nothing}
        />
      </CustomTypesValueProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Blaze" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Create/ }));
    });
    expect(create.mock.calls[0]![0]).toMatchObject({
      name: "Blaze",
      item: { itemTypeId: "t1", fields: { school: "Fire" } },
    });
  });
});

describe("creating a timeline event", () => {
  it("sends the location the event is set at", async () => {
    vi.mocked(api).mockImplementation(async (path: string) => {
      if (path.endsWith("/timeline/eras")) return [];
      if (path.endsWith("/entities?type=LOCATION")) {
        return [{ id: "loc-1", name: "Yavin 4", slug: "yavin-4" }];
      }
      if (path.endsWith("/entities")) return [];
      if (path.endsWith("/timeline-config")) {
        return { ...CONFIG, timelineMode: "custom" };
      }
      return { id: "event-1", name: "Battle of Yavin" };
    });
    render(
      <CreateTimelineEventDialog
        open
        onOpenChange={vi.fn()}
        projectSlug="reach"
        onCreated={vi.fn()}
      />,
    );
    const form = screen.getByRole("dialog", { name: "New timeline event" });
    fireEvent.change(within(form).getByLabelText("Name"), {
      target: { value: "Battle of Yavin" },
    });
    fireEvent.change(await within(form).findByLabelText("Start value"), {
      target: { value: "0" },
    });
    fireEvent.click(
      await within(form).findByRole("button", { name: /^Location/ }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Yavin 4" }));

    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: "Create" }));
    });

    const post = vi
      .mocked(api)
      .mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({
      name: "Battle of Yavin",
      locationSlug: "yavin-4",
    });
  });

  it("creates a secret event together with the character who knows it", async () => {
    vi.mocked(api).mockImplementation(async (path: string, init?) => {
      if (path.endsWith("/timeline/eras")) return [];
      if (path.endsWith("/entities?type=LOCATION")) return [];
      if (path.endsWith("/entities")) return [];
      if (path.endsWith("/entities?type=CHARACTER")) {
        return [{ id: "kael", name: "Kael", slug: "kael" }];
      }
      if (path.endsWith("/timeline-config")) {
        return { ...CONFIG, timelineMode: "custom" };
      }
      if (path.endsWith("/timeline") && init?.method !== "POST") return [];
      return { id: "event-1", name: "The betrayal" };
    });
    // The control shows while collaboration is on, when a membership loads.
    render(
      <MembershipProvider value={OWNER_MEMBERSHIP}>
        <CreateTimelineEventDialog
          open
          onOpenChange={vi.fn()}
          projectSlug="reach"
          onCreated={vi.fn()}
        />
      </MembershipProvider>,
    );
    const form = screen.getByRole("dialog", { name: "New timeline event" });
    fireEvent.change(within(form).getByLabelText("Name"), {
      target: { value: "The betrayal" },
    });
    fireEvent.change(await within(form).findByLabelText("Start value"), {
      target: { value: "3" },
    });
    fireEvent.click(
      within(form).getByRole("button", { name: "Who knows this? Everyone" }),
    );
    fireEvent.click(screen.getByRole("radio", { name: "Secret" }));
    await vi.waitFor(() => {
      if (!screen.queryByRole("button", { name: "Kael", hidden: true })) {
        fireEvent.click(
          screen.getByRole("button", { name: "Add a character", hidden: true }),
        );
      }
      fireEvent.click(
        screen.getByRole("button", { name: "Kael", hidden: true }),
      );
    });

    await act(async () => {
      fireEvent.click(
        within(form).getByRole("button", { name: "Create", hidden: true }),
      );
    });

    const post = vi
      .mocked(api)
      .mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({
      name: "The betrayal",
      secret: true,
      knowledge: {
        set: [
          {
            audience: "CHARACTER",
            character: { id: "kael" },
            from: null,
            note: null,
          },
        ],
        remove: [],
      },
    });
  });

  it("sends the entities picked under Involved, in the order picked", async () => {
    vi.mocked(api).mockImplementation(async (path: string) => {
      if (path.endsWith("/timeline/eras")) return [];
      if (path.endsWith("/entities?type=LOCATION")) return [];
      if (path.endsWith("/entities")) {
        return [
          { id: "e-1", name: "Leia", slug: "leia", type: "CHARACTER" },
          { id: "e-2", name: "Han", slug: "han", type: "CHARACTER" },
        ];
      }
      if (path.endsWith("/timeline-config")) {
        return { ...CONFIG, timelineMode: "custom" };
      }
      return { id: "event-1", name: "Battle of Yavin" };
    });
    render(
      <CreateTimelineEventDialog
        open
        onOpenChange={vi.fn()}
        projectSlug="reach"
        onCreated={vi.fn()}
      />,
    );
    const form = screen.getByRole("dialog", { name: "New timeline event" });
    fireEvent.change(within(form).getByLabelText("Name"), {
      target: { value: "Battle of Yavin" },
    });
    fireEvent.change(await within(form).findByLabelText("Date label"), {
      target: { value: "0 BBY" },
    });
    const involved = within(form).getByRole("button", { name: /^Involved/ });
    fireEvent.click(involved);
    fireEvent.click(await screen.findByRole("button", { name: /^Han/ }));
    fireEvent.click(involved);
    fireEvent.click(await screen.findByRole("button", { name: /^Leia/ }));

    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: "Create" }));
    });

    const post = vi
      .mocked(api)
      .mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({
      name: "Battle of Yavin",
      entitySlugs: ["han", "leia"],
    });
  });

  it("creates an event dated by typing the start date, outside the world's configured range", async () => {
    vi.mocked(api).mockImplementation(async (path: string) => {
      if (path.endsWith("/timeline/eras")) return [];
      if (path.endsWith("/entities?type=LOCATION")) return [];
      if (path.endsWith("/entities")) return [];
      if (path.endsWith("/timeline-config")) return CONFIG;
      return { id: "event-1", name: "Landfall" };
    });
    render(
      <CreateTimelineEventDialog
        open
        onOpenChange={vi.fn()}
        projectSlug="reach"
        onCreated={vi.fn()}
      />,
    );
    const form = screen.getByRole("dialog", { name: "New timeline event" });
    fireEvent.change(within(form).getByLabelText("Name"), {
      target: { value: "Landfall" },
    });
    const start = await within(form).findByLabelText("Start date");
    fireEvent.change(start, { target: { value: "2 Mar 1492" } });
    fireEvent.blur(start);

    expect(start).toHaveValue("2 March 1492");
    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: "Create" }));
    });

    const post = vi
      .mocked(api)
      .mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({
      name: "Landfall",
      date: "1492-03-02",
    });
    expect(JSON.parse(String(post?.[1]?.body))).not.toHaveProperty("endDate");
    expect(JSON.parse(String(post?.[1]?.body))).not.toHaveProperty(
      "entitySlugs",
    );
  });

  it("refuses to create an event while its end date is not a date, and points at the field", async () => {
    vi.mocked(api).mockImplementation(async (path: string) => {
      if (path.endsWith("/timeline/eras")) return [];
      if (path.endsWith("/entities?type=LOCATION")) return [];
      if (path.endsWith("/entities")) return [];
      if (path.endsWith("/timeline-config")) return CONFIG;
      return { id: "event-1", name: "Landfall" };
    });
    render(
      <CreateTimelineEventDialog
        open
        onOpenChange={vi.fn()}
        projectSlug="reach"
        onCreated={vi.fn()}
      />,
    );
    const form = screen.getByRole("dialog", { name: "New timeline event" });
    fireEvent.change(within(form).getByLabelText("Name"), {
      target: { value: "Landfall" },
    });
    fireEvent.change(await within(form).findByLabelText("Start date"), {
      target: { value: "2 June 1492" },
    });
    const end = within(form).getByLabelText(/End date/);
    fireEvent.change(end, { target: { value: "31 June 1492" } });

    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: "Create" }));
    });

    expect(
      vi.mocked(api).mock.calls.some(([, init]) => init?.method === "POST"),
    ).toBe(false);
    expect(within(form).getByRole("alert")).toHaveTextContent(
      "The end date isn't a date. Type a date like 2 March 1492, March 1492, or 1492.",
    );
    expect(end).toHaveFocus();
  });

  it("accepts a date before the start of the world's configured range", async () => {
    vi.mocked(api).mockImplementation(async (path: string) => {
      if (path.endsWith("/timeline/eras")) return [];
      if (path.endsWith("/entities?type=LOCATION")) return [];
      if (path.endsWith("/entities")) return [];
      if (path.endsWith("/timeline-config")) {
        return {
          ...CONFIG,
          timelineMode: "custom",
          timelineStart: -900,
          timelineEnd: 40,
        };
      }
      return { id: "event-1", name: "Birth of Maz Kanata" };
    });
    const onCreated = vi.fn();
    render(
      <CreateTimelineEventDialog
        open
        onOpenChange={vi.fn()}
        projectSlug="reach"
        onCreated={onCreated}
      />,
    );
    const form = screen.getByRole("dialog", { name: "New timeline event" });
    fireEvent.change(within(form).getByLabelText("Name"), {
      target: { value: "Birth of Maz Kanata" },
    });
    fireEvent.change(await within(form).findByLabelText("Start value"), {
      target: { value: "-973" },
    });

    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: "Create" }));
    });

    const post = vi
      .mocked(api)
      .mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({
      name: "Birth of Maz Kanata",
      dateValue: -973,
    });
    expect(onCreated).toHaveBeenCalledWith({
      id: "event-1",
      name: "Birth of Maz Kanata",
    });
    expect(within(form).queryByText(/must be between/)).not.toBeInTheDocument();
  });
});

describe("creating a relationship", () => {
  const LEIA = {
    id: "e-1",
    name: "Leia",
    slug: "leia",
    type: "CHARACTER",
    character: { gender: "Female" },
  };
  const REBELLION = {
    id: "e-2",
    name: "Rebel Alliance",
    slug: "rebel-alliance",
    type: "ORGANIZATION",
    character: null,
  };

  /** Answers the dialog's reads; `create` answers its POST. */
  function mockApi(create: () => Promise<unknown>) {
    vi.mocked(api).mockImplementation(((url: string, init?: RequestInit) => {
      if (init?.method === "POST") return create();
      if (url.endsWith("/timeline-config")) return Promise.resolve(CONFIG);
      if (url.endsWith("/entities")) return Promise.resolve([LEIA, REBELLION]);
      return Promise.resolve([]);
    }) as typeof api);
  }

  function postBodies(): unknown[] {
    return vi
      .mocked(api)
      .mock.calls.filter(([, init]) => init?.method === "POST")
      .map(([, init]) => JSON.parse(String(init?.body)));
  }

  function renderCreate(
    props: { initialKind?: "membership"; initialMeaning?: "needs" } = {},
  ) {
    const onCreated = vi.fn();
    render(
      <ProjectProvider value={{ project: REACH, setProject: vi.fn() }}>
        <CreateRelationshipDialog
          open
          onOpenChange={vi.fn()}
          projectSlug="reach"
          onCreated={onCreated}
          initialSourceSlug="rebel-alliance"
          initialTargetSlug="leia"
          {...props}
        />
        <UnsavedChangesDialog />
      </ProjectProvider>,
    );
    return { onCreated };
  }

  async function create() {
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Create" }));
    });
  }

  it("turning membership on with the organization as the source puts the character first and sends both labels", async () => {
    mockApi(() => Promise.resolve({ id: "rel-1" }));
    const { onCreated } = renderCreate();
    fireEvent.click(await screen.findByRole("switch", { name: "Membership" }));

    expect(
      screen.getByText("How Leia relates to Rebel Alliance."),
    ).toBeInTheDocument();
    await create();

    expect(postBodies()).toEqual([
      {
        sourceEntitySlug: "leia",
        targetEntitySlug: "rebel-alliance",
        label: "Member of",
        targetLabel: "Has member",
        kind: "membership",
        meaning: null,
        family: null,
        description: null,
        start: null,
        end: null,
        secret: false,
      },
    ]);
    expect(onCreated.mock.calls).toEqual([[{ id: "rel-1" }, "entry-1"]]);
  });

  it("opening as a membership pre-fills the membership labels and puts the character first", async () => {
    mockApi(() => Promise.resolve({ id: "rel-1" }));
    renderCreate({ initialKind: "membership" });

    expect(
      await screen.findByRole("switch", { name: "Membership" }),
    ).toBeChecked();
    // The switch renders checked at once; the ends swap once entities load.
    expect(
      await screen.findByText("How Leia relates to Rebel Alliance."),
    ).toBeInTheDocument();
    expect(labelValue("Label")).toBe("Member of");
    expect(labelValue("Other side's label")).toBe("Has member");
  });

  it("restores a draft only when it has the meaning the dialog opens with", async () => {
    mockApi(() => Promise.resolve({ id: "rel-1" }));
    const storedDraft = (meaning: "needs" | null, description: string) =>
      writeDraft(draftKey(REACH.id, "new-relationship", "relationship"), {
        sourceSlug: "rebel-alliance",
        targetSlug: "leia",
        draft: {
          label: "Relies on",
          targetLabel: "Backs",
          kind: "general",
          meaning,
          description,
          start: { kind: "open" },
          end: { kind: "open" },
          secret: false,
          grants: null,
        },
      });
    const description = () =>
      (screen.getByLabelText("Description") as HTMLTextAreaElement).value;

    storedDraft(null, "About something else");
    renderCreate({ initialMeaning: "needs" });
    await screen.findByText("How Rebel Alliance relates to Leia.");
    expect([labelValue("Label"), description()]).toEqual(["Needs", ""]);
    cleanup();

    storedDraft("needs", "About this line");
    renderCreate({ initialMeaning: "needs" });
    await screen.findByText("How Rebel Alliance relates to Leia.");
    expect([labelValue("Label"), description()]).toEqual([
      "Relies on",
      "About this line",
    ]);
  });

  it("can't create until the other side has a label, and Same label both ways sends the label on both sides", async () => {
    mockApi(() => Promise.resolve({ id: "rel-1" }));
    renderCreate();
    await screen.findByText("How Rebel Alliance relates to Leia.");
    typeLabel("Label", "Ally of");

    expect(screen.getByRole("button", { name: "Create" })).toBeDisabled();
    expect(
      screen.getByText("How Leia relates to Rebel Alliance. Required."),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("checkbox", { name: "Same label both ways" }),
    );
    await create();

    expect(postBodies()).toEqual([
      {
        sourceEntitySlug: "rebel-alliance",
        targetEntitySlug: "leia",
        label: "Ally of",
        targetLabel: "Ally of",
        kind: "general",
        meaning: null,
        family: null,
        description: null,
        start: null,
        end: null,
        secret: false,
      },
    ]);
  });

  it("shows the API's refusal in the dialog", async () => {
    const refusal = "The end can't be before the start.";
    mockApi(() => Promise.reject(new ApiError(400, {}, refusal)));
    const { onCreated } = renderCreate();
    await screen.findByText("How Rebel Alliance relates to Leia.");
    typeLabel("Label", "Ally of");
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Same label both ways" }),
    );

    await create();

    expect(
      within(
        screen.getByRole("dialog", { name: "New relationship" }),
      ).getByRole("alert"),
    ).toHaveTextContent(refusal);
    expect(onCreated).not.toHaveBeenCalled();
  });

  describe("for a relative of someone", () => {
    const LUKE = {
      id: "e-3",
      name: "Luke",
      slug: "luke",
      type: "CHARACTER",
      character: { gender: "Male" },
    };
    const PADME = {
      id: "e-4",
      name: "Padmé",
      slug: "padme",
      type: "CHARACTER",
      character: { gender: "Female" },
    };

    function mockFamilyApi() {
      vi.mocked(api).mockImplementation(((url: string, init?: RequestInit) => {
        if (init?.method === "POST") {
          return Promise.resolve(
            url.endsWith("/entities") ? PADME : { id: "rel-1" },
          );
        }
        if (url.endsWith("/timeline-config")) return Promise.resolve(CONFIG);
        if (url.endsWith("/entities")) {
          return Promise.resolve([LEIA, REBELLION, LUKE]);
        }
        return Promise.resolve([]);
      }) as typeof api);
    }

    function renderRelative(meaning: "parent" | "child" | "sibling") {
      const relative = { person: { slug: "luke", name: "Luke" }, meaning };
      const onCreated = vi.fn();
      render(
        <ProjectProvider value={{ project: REACH, setProject: vi.fn() }}>
          <CustomTypesValueProvider
            value={{
              types: [],
              error: null,
              reload: vi.fn(),
              upsert: vi.fn(),
              remove: vi.fn(),
            }}
          >
            <CreateRelationshipDialog
              open
              onOpenChange={vi.fn()}
              projectSlug="reach"
              onCreated={onCreated}
              relative={relative}
            />
          </CustomTypesValueProvider>
          <UnsavedChangesDialog />
        </ProjectProvider>,
      );
      return { onCreated };
    }

    it("offers only other characters, and words the labels for the one chosen", async () => {
      mockFamilyApi();
      renderRelative("sibling");
      expect(
        await screen.findByRole("dialog", { name: "Add a sibling of Luke" }),
      ).toBeInTheDocument();
      fireEvent.click(
        screen.getByRole("button", { name: "Sibling Choose a character" }),
      );
      const leia = await screen.findByRole("button", { name: "Leia" });
      expect(
        screen.queryByRole("button", { name: "Rebel Alliance" }),
      ).not.toBeInTheDocument();
      fireEvent.click(leia);

      expect(labelValue("Label")).toBe("Sister of");
      expect(labelValue("Other side's label")).toBe("Brother of");
      await create();

      expect(postBodies()).toEqual([
        {
          sourceEntitySlug: "leia",
          targetEntitySlug: "luke",
          label: "Sister of",
          targetLabel: "Brother of",
          kind: "general",
          meaning: null,
          family: null,
          description: null,
          start: null,
          end: null,
          secret: false,
        },
      ]);
    });

    const addLeiaAsParent = async () => {
      mockFamilyApi();
      renderRelative("parent");
      await screen.findByRole("dialog", { name: "Add a parent of Luke" });
      fireEvent.click(
        screen.getByRole("button", { name: "Parent Choose a character" }),
      );
      fireEvent.click(await screen.findByRole("button", { name: "Leia" }));
    };
    const saved = () =>
      (postBodies() as CreateRelationshipRequest[]).map(
        ({ label, targetLabel, family }) => [label, targetLabel, family],
      );

    it("stores the meaning asked for when the author's own labels don't say it", async () => {
      await addLeiaAsParent();
      typeLabel("Label", "Sire of");
      typeLabel("Other side's label", "Get of");
      expect(
        screen.getByRole("combobox", { name: "In the family tree" }),
      ).toHaveTextContent("Parent");
      await create();

      expect(saved()).toEqual([["Sire of", "Get of", "parent"]]);
    });

    it("leaves the meaning to labels that say what the relative is", async () => {
      await addLeiaAsParent();
      typeLabel("Label", "Sire of");
      typeLabel("Other side's label", "Adopted son of");
      typeLabel("Label", "Adoptive mother of");
      await create();

      expect(saved()).toEqual([["Adoptive mother of", "Adopted son of", null]]);
    });

    it("chooses a character created from the list, without saving the relationship yet", async () => {
      mockFamilyApi();
      const { onCreated } = renderRelative("parent");
      await screen.findByRole("dialog", { name: "Add a parent of Luke" });
      fireEvent.click(
        screen.getByRole("button", { name: "Parent Choose a character" }),
      );
      const search = await screen.findByRole("textbox", {
        name: "Search characters...",
      });
      fireEvent.change(search, { target: { value: "Padmé" } });
      fireEvent.click(
        screen.getByRole("button", { name: "New character “Padmé”" }),
      );
      const newCharacter = await screen.findByRole("dialog", {
        name: /new character/i,
      });
      await act(async () => {
        fireEvent.click(
          within(newCharacter).getByRole("button", { name: /create/i }),
        );
      });

      expect(
        await screen.findByText("How Padmé relates to Luke."),
      ).toBeInTheDocument();
      expect(labelValue("Label")).toBe("Mother of");
      expect(labelValue("Other side's label")).toBe("Son of");
      expect(onCreated).not.toHaveBeenCalled();
    });
  });
});
