import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/core";
import { api } from "@/lib/api";
import type { FieldConfig } from "@/components/entity-facts";
import { FactsPanel, RichTextSection } from "./entity-sections";

vi.mock("next/navigation", () => ({
  useParams: () => ({ slug: "reach" }),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const LOCATION_FIELDS: FieldConfig[] = [
  { key: "region", label: "Region", type: "text" },
  { key: "climate", label: "Climate", type: "text" },
];

async function editorFor(label: string) {
  const box = await screen.findByRole("textbox", { name: label });
  const editor = (box as HTMLElement & { editor?: Editor }).editor;
  if (!editor) throw new Error("The editor has not mounted");
  return { box, editor };
}

beforeEach(() => {
  window.localStorage.clear();
  // Reference lookups while the editor renders find nothing.
  vi.mocked(api).mockReset();
  vi.mocked(api).mockResolvedValue({});
});

describe("RichTextSection", () => {
  it("saves the editor's text on Ctrl+Enter without adding a line break", async () => {
    const onSave = vi.fn<(value: string | null) => Promise<void>>(
      async () => {},
    );
    render(
      <RichTextSection
        title="Description"
        value="A salt marsh."
        draftKey="reach/entity-1/description"
        onSave={onSave}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit description" }));
    const { box, editor } = await editorFor("Description");
    act(() => {
      editor.commands.setContent("A salt marsh at the river mouth.");
    });
    await act(async () => {
      fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    });

    expect(onSave.mock.calls).toEqual([["A salt marsh at the river mouth."]]);
  });

  it("leaves the editor's text unchanged by Ctrl+Enter when the save fails", async () => {
    const onSave = vi.fn<(value: string | null) => Promise<void>>(async () => {
      throw new Error("offline");
    });
    render(
      <RichTextSection
        title="Description"
        value="A salt marsh."
        draftKey="reach/entity-1/description"
        onSave={onSave}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit description" }));
    const { box, editor } = await editorFor("Description");
    act(() => {
      editor.commands.setContent("A salt marsh at the river mouth.");
    });
    await act(async () => {
      fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Couldn't save. Try again.",
    );
    expect(editor.getHTML()).toBe("<p>A salt marsh at the river mouth.</p>");
  });

  it("saves an emptied section as null", async () => {
    const onSave = vi.fn<(value: string | null) => Promise<void>>(
      async () => {},
    );
    render(
      <RichTextSection
        title="Notes"
        value="Check the tide tables."
        draftKey="reach/entity-1/notes"
        onSave={onSave}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit notes" }));
    const { box, editor } = await editorFor("Notes");
    act(() => {
      editor.commands.clearContent(true);
    });
    await act(async () => {
      fireEvent.keyDown(box, { key: "s", ctrlKey: true });
    });

    expect(onSave.mock.calls).toEqual([[null]]);
  });

  it("shows an empty section with its Edit button", () => {
    render(
      <RichTextSection
        title="Backstory"
        value={null}
        draftKey="reach/entity-1/backstory"
        onSave={vi.fn()}
      />,
    );

    expect(screen.getByText("No backstory yet.")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Edit backstory" }),
    ).toBeInTheDocument();
  });
});

describe("FactsPanel", () => {
  it("saves every field of the panel, emptied ones as null, and nothing else", async () => {
    const onSave = vi.fn<
      (values: Record<string, string | null>) => Promise<void>
    >(async () => {});
    render(
      <FactsPanel
        label="Survey"
        fields={LOCATION_FIELDS}
        values={{ region: "The Reach", climate: "Temperate" }}
        draftKey="reach/entity-1/facts"
        onSave={onSave}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit survey" }));
    fireEvent.change(screen.getByLabelText("Region"), {
      target: { value: "  Saltmere Coast " },
    });
    fireEvent.change(screen.getByLabelText("Climate"), {
      target: { value: "" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(onSave.mock.calls).toEqual([
      [{ region: "Saltmere Coast", climate: null }],
    ]);
  });
});
