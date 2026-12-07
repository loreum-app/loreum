import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Relationship } from "@loreum/types";
import { api } from "@/lib/api";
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

function renderDialog() {
  const onOpenChange = vi.fn();
  const onUpdated = vi.fn();
  render(
    <>
      <EditRelationshipDialog
        open
        onOpenChange={onOpenChange}
        projectSlug="reach"
        relationship={MENTOR}
        onUpdated={onUpdated}
        onDeleted={() => {}}
      />
      <UnsavedChangesDialog />
    </>,
  );
  return { onOpenChange, onUpdated };
}

function editDialog() {
  return screen.getByRole("dialog", { name: "Edit relationship" });
}

function pressEscape() {
  fireEvent.keyDown(screen.getByRole("textbox", { name: "Label" }), {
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
    fireEvent.change(screen.getByRole("textbox", { name: "Label" }), {
      target: { value: "Rival" },
    });

    pressEscape();
    await answer("Stay");
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "Label" })).toHaveValue("Rival");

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
    vi.mocked(api).mockResolvedValue({ ...MENTOR, label: "Rival" });
    const { onOpenChange, onUpdated } = renderDialog();
    fireEvent.change(screen.getByRole("textbox", { name: "Label" }), {
      target: { value: "Rival" },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(onUpdated.mock.calls).toEqual([[{ ...MENTOR, label: "Rival" }]]);
    expect(onOpenChange.mock.calls).toEqual([[false]]);
    expect(
      screen.queryByRole("dialog", { name: "Discard changes?" }),
    ).not.toBeInTheDocument();
  });
});
