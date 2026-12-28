import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Relationship } from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import type { TimelineConfig } from "@/lib/timeline-dates";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
import { boundDraft } from "@/components/workspace/period-bound-field";
import { draftKey, writeDraft } from "@/lib/drafts";
import {
  labelField,
  labelValue,
  searchLabel,
  typeLabel,
} from "@/components/relationships/label-field-actions";
import { WorldProvider } from "@/components/quests/test-world";
import { EditRelationshipDialog } from "./edit-relationship-dialog";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const MENTOR: Relationship = {
  secret: false,
  id: "rel-1",
  projectId: "project-1",
  sourceEntityId: "e-1",
  targetEntityId: "e-2",
  kind: "general",
  meaning: null,
  label: "Mentor",
  targetLabel: null,
  description: null,
  metadata: null,
  bidirectional: false,
  family: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  start: null,
  end: null,
  period: { start: null, end: null },
  sourceAge: null,
  targetAge: null,
  sourceEntity: { id: "e-1", name: "Mara", slug: "mara", type: "CHARACTER" },
  targetEntity: { id: "e-2", name: "Ilse", slug: "ilse", type: "CHARACTER" },
};

/** The same mentorship with a label on each side. */
const MENTORSHIP: Relationship = {
  ...MENTOR,
  label: "Mentor of",
  targetLabel: "Mentored by",
};

/** A custom calendar that writes years before zero as BBY. */
const GALACTIC: TimelineConfig = {
  timelineMode: "custom",
  timelineStart: -40,
  timelineEnd: 40,
  timelineLabelPrefix: null,
  timelineLabelSuffix: " ABY",
  timelineBeforeZeroPrefix: null,
  timelineBeforeZeroSuffix: " BBY",
  timelineZeroSide: "after",
};

/** Leia's membership of the Rebellion, from 19 BBY to an open end. */
const MEMBERSHIP: Relationship = {
  ...MENTOR,
  id: "rel-2",
  kind: "membership",
  label: "Member of",
  targetLabel: "Has member",
  start: {
    eventId: null,
    eventName: null,
    eventDate: null,
    eventDateWritten: null,
    date: "19 BBY",
    dateValue: -19,
    dateWritten: null,
    needsEvent: false,
  },
  end: null,
  sourceEntity: { id: "e-3", name: "Leia", slug: "leia", type: "CHARACTER" },
  targetEntity: {
    id: "e-4",
    name: "Rebel Alliance",
    slug: "rebel-alliance",
    type: "ORGANIZATION",
  },
};

/** Answers the dialog's reads; `write` answers its PATCH or DELETE. */
function mockApi(write: () => Promise<unknown> = () => Promise.resolve()) {
  vi.mocked(api).mockImplementation(((url: string, init?: RequestInit) => {
    if (init?.method) return write();
    if (url.endsWith("/timeline-config")) return Promise.resolve(GALACTIC);
    if (url.endsWith("/timeline")) return Promise.resolve([]);
    return Promise.resolve({ character: { gender: null } });
  }) as typeof api);
}

/** The bodies of the dialog's PATCH requests, parsed. */
function patchBodies(): unknown[] {
  return vi
    .mocked(api)
    .mock.calls.filter(([, init]) => init?.method === "PATCH")
    .map(([, init]) => JSON.parse(String(init?.body)));
}

function renderDialog(
  relationship: Relationship = MENTOR,
  { liveUpdates = false } = {},
) {
  const onOpenChange = vi.fn();
  const onUpdated = vi.fn();
  const result = render(
    <WorldProvider liveUpdates={liveUpdates}>
      <EditRelationshipDialog
        open
        onOpenChange={onOpenChange}
        projectSlug="reach"
        relationship={relationship}
        onUpdated={onUpdated}
        onDeleted={() => {}}
      />
      <UnsavedChangesDialog />
    </WorldProvider>,
  );
  return { onOpenChange, onUpdated, unmount: result.unmount };
}

async function save() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
  });
}

function editDialog() {
  return screen.getByRole("dialog", { name: "Edit relationship" });
}

function pressEscape() {
  fireEvent.keyDown(editDialog(), { key: "Escape" });
}

async function answer(choice: "Stay" | "Discard") {
  const dialog = await screen.findByRole("dialog", {
    name: "Discard changes?",
  });
  await act(async () => {
    fireEvent.click(within(dialog).getByRole("button", { name: choice }));
  });
}

beforeEach(() => {
  vi.mocked(api).mockReset();
  mockApi();
  window.localStorage.clear();
});

describe("EditRelationshipDialog", () => {
  it("closes on Escape without asking when nothing changed", () => {
    const { onOpenChange } = renderDialog();

    pressEscape();

    expect(onOpenChange.mock.calls).toEqual([[false]]);
    expect(
      screen.queryByRole("dialog", { name: "Discard changes?" }),
    ).not.toBeInTheDocument();
  });

  it("swaps the direction of a line and saves only that", async () => {
    mockApi(() => Promise.resolve(MENTOR));
    renderDialog({
      ...MENTOR,
      meaning: "needs",
      label: "Needs",
      targetLabel: "Needed by",
    });
    const chart = () =>
      screen.getByRole("combobox", { name: "In the chart" }).textContent;
    expect(chart()).toContain("Mara needs Ilse");

    fireEvent.click(screen.getByRole("button", { name: "Swap direction" }));
    expect(chart()).toContain("Ilse needs Mara");
    await save();

    expect(patchBodies()).toEqual([{ swapEnds: true }]);
  });

  it("keeps the direction that both authors chose when another one swaps it first", async () => {
    const needs: Relationship = {
      ...MENTOR,
      meaning: "needs",
      label: "Needs",
      targetLabel: "Needed by",
    };
    const swapped: Relationship = {
      ...needs,
      sourceEntityId: needs.targetEntityId,
      targetEntityId: needs.sourceEntityId,
      sourceEntity: needs.targetEntity,
      targetEntity: needs.sourceEntity,
    };
    mockApi(() =>
      patchBodies().length === 1
        ? Promise.reject(
            new ApiError(409, { error: "changed_meanwhile" }, "Changed"),
          )
        : Promise.resolve(swapped),
    );
    const reads = vi.mocked(api).getMockImplementation()!;
    vi.mocked(api).mockImplementation(((url: string, init?: RequestInit) =>
      !init?.method && url.endsWith("/relationships/rel-1")
        ? Promise.resolve(swapped)
        : reads(url, init)) as typeof api);
    renderDialog(needs, { liveUpdates: true });

    fireEvent.click(screen.getByRole("button", { name: "Swap direction" }));
    typeLabel("Label", "Requires");
    await save();

    expect(patchBodies()).toEqual([
      {
        label: "Requires",
        swapEnds: true,
        expected: { label: "Needs", sourceEntityId: "e-1" },
      },
      { label: "Requires", expected: { label: "Needs" } },
    ]);
  });

  it("asks before Escape closes it with an edited label, and closes only on Discard", async () => {
    const { onOpenChange } = renderDialog();
    typeLabel("Label", "Rival of");

    pressEscape();
    await answer("Stay");
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(labelValue("Label")).toBe("Rival of");

    pressEscape();
    await answer("Discard");
    expect(onOpenChange.mock.calls).toEqual([[false]]);
  });

  it("asks before the close button closes it with an edited description", async () => {
    const { onOpenChange } = renderDialog();
    fireEvent.change(screen.getByRole("textbox", { name: "Description" }), {
      target: { value: "Taught her to read the tides." },
    });

    fireEvent.click(
      within(editDialog()).getByRole("button", { name: "Close" }),
    );
    await answer("Stay");

    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("closes after saving without asking", async () => {
    mockApi(() => Promise.resolve({ ...MENTORSHIP, label: "Rival of" }));
    const { onOpenChange, onUpdated } = renderDialog(MENTORSHIP);
    typeLabel("Label", "Rival of");

    await save();

    expect(onUpdated.mock.calls).toEqual([
      [{ ...MENTORSHIP, label: "Rival of" }],
    ]);
    expect(onOpenChange.mock.calls).toEqual([[false]]);
    expect(
      screen.queryByRole("dialog", { name: "Discard changes?" }),
    ).not.toBeInTheDocument();
  });

  it("shows both labels and the period in the world's calendar, and saving sends the other side's label and the period", async () => {
    renderDialog(MEMBERSHIP);
    const from = await screen.findByRole("spinbutton", { name: "From date" });

    expect(labelValue("Label")).toBe("Member of");
    expect(labelValue("Other side's label")).toBe("Has member");
    expect(screen.getByRole("switch", { name: "Membership" })).toBeChecked();
    expect(from).toHaveValue(19);
    expect(
      screen.getByRole("combobox", { name: "From date side of zero" }),
    ).toHaveTextContent("BBY");
    expect(
      screen.getByRole("combobox", { name: "Until kind" }),
    ).toHaveTextContent("Open");

    typeLabel("Other side's label", "Counts on");
    fireEvent.change(from, { target: { value: "22" } });
    await save();

    expect(patchBodies()).toEqual([
      { targetLabel: "Counts on", start: { dateValue: -22 } },
    ]);
  });

  it("sends a changed grant alone when nothing else changed", async () => {
    mockApi();
    const kael = { id: "kael", name: "Kael", slug: "kael" };
    writeDraft(draftKey("project-1", "rel-2", "relationship"), {
      label: MEMBERSHIP.label,
      targetLabel: MEMBERSHIP.targetLabel,
      kind: MEMBERSHIP.kind,
      description: "",
      start: boundDraft(MEMBERSHIP.start),
      end: boundDraft(MEMBERSHIP.end),
      secret: false,
      grants: {
        set: [],
        remove: [{ audience: "CHARACTER", character: kael, member: null }],
      },
    });
    renderDialog(MEMBERSHIP);
    const save = await screen.findByRole("button", { name: /^Save/ });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);

    await waitFor(() =>
      expect(patchBodies()).toEqual([
        {
          knowledge: {
            set: [],
            remove: [{ audience: "CHARACTER", character: { id: "kael" } }],
          },
        },
      ]),
    );
  });

  it("shows the API's refusal in the dialog and stays open", async () => {
    const overlap =
      "This membership of Leia in Rebel Alliance overlaps another one (relationship rel-9). Memberships of the same pair can't overlap; end one before the other starts.";
    mockApi(() => Promise.reject(new ApiError(400, {}, overlap)));
    const { onOpenChange } = renderDialog(MEMBERSHIP);
    fireEvent.change(
      await screen.findByRole("spinbutton", { name: "From date" }),
      { target: { value: "25" } },
    );

    await save();

    expect(within(editDialog()).getByRole("alert")).toHaveTextContent(overlap);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("opens a relationship whose labels match with Same label both ways checked, and renaming saves the new label on both sides", async () => {
    renderDialog({
      ...MENTOR,
      label: "Allied with",
      targetLabel: "Allied with",
    });
    expect(
      screen.getByRole("checkbox", { name: "Same label both ways" }),
    ).toBeChecked();
    expect(
      screen.queryByRole("button", { name: "Other side's label" }),
    ).not.toBeInTheDocument();

    typeLabel("Label", "Sworn to");
    await save();

    expect(patchBodies()).toEqual([
      { label: "Sworn to", targetLabel: "Sworn to" },
    ]);
  });

  it("a pair word typed in the label search but not used sends nothing on save", async () => {
    const { onOpenChange } = renderDialog(MENTORSHIP);

    searchLabel("Label", "Father of");
    await save();

    expect(patchBodies()).toEqual([]);
    expect(labelValue("Other side's label")).toBe("Mentored by");
    expect(onOpenChange.mock.calls).toEqual([[false]]);
  });

  it("a date below zero typed with a minus sign shows the problem and can't be saved", async () => {
    renderDialog(MEMBERSHIP);
    const from = await screen.findByRole("spinbutton", { name: "From date" });

    fireEvent.change(from, { target: { value: "-5" } });
    await save();

    expect(within(editDialog()).getByRole("alert")).toHaveTextContent(
      "Enter the years without a minus sign, and choose BBY or ABY.",
    );
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(patchBodies()).toEqual([]);
  });

  it("opens an older relationship with only the source's label with the other side empty and required, and won't save until it is filled", async () => {
    renderDialog();
    expect(labelValue("Other side's label")).toBe("");
    expect(labelField("Other side's label")).toHaveAccessibleDescription(
      "How Ilse relates to Mara. Required.",
    );

    typeLabel("Label", "Rival of");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

    typeLabel("Other side's label", "Rivaled by");
    await save();

    expect(patchBodies()).toEqual([
      { label: "Rival of", targetLabel: "Rivaled by" },
    ]);
  });

  it("checking Same label both ways on an older relationship saves its label on the other side", async () => {
    renderDialog();

    fireEvent.click(
      screen.getByRole("checkbox", { name: "Same label both ways" }),
    );
    await save();

    expect(patchBodies()).toEqual([{ targetLabel: "Mentor" }]);
  });

  it("renaming a relationship whose end lost its event sends only the label, so the end keeps its marker", async () => {
    renderDialog({
      ...MEMBERSHIP,
      end: {
        eventId: null,
        eventName: null,
        eventDate: null,
        eventDateWritten: null,
        date: "0004-01-01",
        dateValue: null,
        dateWritten: null,
        needsEvent: true,
      },
    });
    await screen.findByRole("spinbutton", { name: "From date" });

    typeLabel("Label", "Senator of");
    await save();

    expect(patchBodies()).toEqual([{ label: "Senator of" }]);
  });

  it("disables the membership switch when the organization is the source, and says why", async () => {
    renderDialog({
      ...MENTOR,
      label: "Has member",
      sourceEntity: MEMBERSHIP.targetEntity,
      targetEntity: MEMBERSHIP.sourceEntity,
    });
    const membership = screen.getByRole("switch", { name: "Membership" });

    expect(membership).toHaveAttribute("aria-disabled", "true");
    expect(membership).toHaveAccessibleDescription(
      "A membership runs from the character to the organization. Create it from Leia's side to make it a membership.",
    );

    fireEvent.click(membership);
    await save();

    expect(membership).not.toBeChecked();
    expect(patchBodies()).toEqual([]);
  });

  it("keeps unsaved edits as a draft that reopening the dialog restores", () => {
    const { unmount } = renderDialog();
    typeLabel("Other side's label", "Mentored by");
    unmount();

    renderDialog();

    expect(labelValue("Other side's label")).toBe("Mentored by");
    expect(
      screen.getByText("Restored unsaved changes from your last visit."),
    ).toBeInTheDocument();
  });

  it("drops the draft when the author discards the edits", async () => {
    const { unmount } = renderDialog();
    typeLabel("Other side's label", "Mentored by");
    pressEscape();
    await answer("Discard");
    unmount();

    renderDialog();

    expect(labelValue("Other side's label")).toBe("");
  });

  it("the delete confirmation says the delete can be undone from History", () => {
    renderDialog();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    const confirmation = screen.getByRole("dialog", {
      name: "Delete this relationship?",
    });
    expect(confirmation).toHaveTextContent(
      "Both entities stay; only the connection between them is removed. You can undo the delete from History.",
    );
    expect(confirmation).not.toHaveTextContent("cannot be undone");
  });
});
