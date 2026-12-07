import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Relationship } from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import type { TimelineConfig } from "@/lib/timeline-dates";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
import { EditRelationshipDialog } from "./edit-relationship-dialog";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const MENTOR: Relationship = {
  id: "rel-1",
  projectId: "project-1",
  sourceEntityId: "e-1",
  targetEntityId: "e-2",
  kind: "general",
  label: "Mentor",
  targetLabel: null,
  description: null,
  metadata: null,
  bidirectional: false,
  createdAt: "2026-01-01T00:00:00.000Z",
  start: null,
  end: null,
  period: { start: null, end: null },
  sourceAge: null,
  targetAge: null,
  sourceEntity: { id: "e-1", name: "Mara", slug: "mara", type: "CHARACTER" },
  targetEntity: { id: "e-2", name: "Ilse", slug: "ilse", type: "CHARACTER" },
};

const STANDARD: TimelineConfig = {
  timelineMode: "standard",
  timelineStart: null,
  timelineEnd: null,
  timelineLabelPrefix: null,
  timelineLabelSuffix: null,
  timelineBeforeZeroPrefix: null,
  timelineBeforeZeroSuffix: null,
  timelineZeroSide: "after",
};

/** Leia's membership of the Rebellion, from a date to an open end. */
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
    date: "0002-01-01",
    dateValue: null,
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
    if (url.endsWith("/timeline-config")) return Promise.resolve(STANDARD);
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

function renderDialog(relationship: Relationship = MENTOR) {
  const onOpenChange = vi.fn();
  const onUpdated = vi.fn();
  const result = render(
    <>
      <EditRelationshipDialog
        open
        onOpenChange={onOpenChange}
        projectSlug="reach"
        relationship={relationship}
        onUpdated={onUpdated}
        onDeleted={() => {}}
      />
      <UnsavedChangesDialog />
    </>,
  );
  return { onOpenChange, onUpdated, unmount: result.unmount };
}

function labelInput() {
  return screen.getByRole("combobox", { name: "Label" });
}

function otherSideInput() {
  return screen.getByRole("combobox", { name: "Other side's label" });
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
  fireEvent.keyDown(labelInput(), {
    key: "Escape",
  });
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

  it("asks before Escape closes it with an edited label, and closes only on Discard", async () => {
    const { onOpenChange } = renderDialog();
    fireEvent.change(labelInput(), {
      target: { value: "Rival" },
    });

    pressEscape();
    await answer("Stay");
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(labelInput()).toHaveValue("Rival");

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
    mockApi(() => Promise.resolve({ ...MENTOR, label: "Rival" }));
    const { onOpenChange, onUpdated } = renderDialog();
    fireEvent.change(labelInput(), {
      target: { value: "Rival" },
    });

    await save();

    expect(onUpdated.mock.calls).toEqual([[{ ...MENTOR, label: "Rival" }]]);
    expect(onOpenChange.mock.calls).toEqual([[false]]);
    expect(
      screen.queryByRole("dialog", { name: "Discard changes?" }),
    ).not.toBeInTheDocument();
  });

  it("shows both labels and the period, and saving sends the other side's label and the period", async () => {
    renderDialog(MEMBERSHIP);
    await screen.findByText("How Leia relates to Rebel Alliance.");

    expect(labelInput()).toHaveValue("Member of");
    expect(otherSideInput()).toHaveValue("Has member");
    expect(screen.getByRole("switch", { name: "Membership" })).toBeChecked();
    expect(screen.getByRole("textbox", { name: "From date" })).toHaveValue(
      "0002-01-01",
    );
    expect(
      screen.queryByRole("textbox", { name: "Until date" }),
    ).not.toBeInTheDocument();

    fireEvent.change(otherSideInput(), { target: { value: "Counts on" } });
    fireEvent.change(screen.getByRole("textbox", { name: "From date" }), {
      target: { value: "0003-01-01" },
    });
    await save();

    expect(patchBodies()).toEqual([
      { targetLabel: "Counts on", start: { date: "0003-01-01" } },
    ]);
  });

  it("shows the API's refusal in the dialog and stays open", async () => {
    const overlap =
      "This membership of Leia in Rebel Alliance overlaps another one (relationship rel-9). Memberships of the same pair can't overlap; end one before the other starts.";
    mockApi(() => Promise.reject(new ApiError(400, {}, overlap)));
    const { onOpenChange } = renderDialog(MEMBERSHIP);
    await screen.findByText("How Leia relates to Rebel Alliance.");
    fireEvent.change(screen.getByRole("textbox", { name: "From date" }), {
      target: { value: "0001-01-01" },
    });

    await save();

    expect(within(editDialog()).getByRole("alert")).toHaveTextContent(overlap);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("renaming a relationship whose labels matched renames the other side too", async () => {
    renderDialog({
      ...MENTOR,
      label: "Allied with",
      targetLabel: "Allied with",
    });

    fireEvent.input(labelInput(), {
      target: { value: "Sworn to" },
      inputType: "insertText",
    });
    await save();

    expect(patchBodies()).toEqual([
      { label: "Sworn to", targetLabel: "Sworn to" },
    ]);
  });

  it("keeps unsaved edits as a draft that reopening the dialog restores", async () => {
    const { unmount } = renderDialog();
    fireEvent.change(otherSideInput(), { target: { value: "Mentored by" } });
    unmount();

    renderDialog();

    expect(otherSideInput()).toHaveValue("Mentored by");
    expect(
      screen.getByText("Restored unsaved changes from your last visit."),
    ).toBeInTheDocument();
  });

  it("drops the draft when the author discards the edits", async () => {
    const { unmount } = renderDialog();
    fireEvent.change(otherSideInput(), { target: { value: "Mentored by" } });
    pressEscape();
    await answer("Discard");
    unmount();

    renderDialog();

    expect(otherSideInput()).toHaveValue("");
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
