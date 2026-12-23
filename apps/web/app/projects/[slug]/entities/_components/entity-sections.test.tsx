import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/core";
import type {
  EntityHub,
  EntityHubRef,
  EntityHubRelationship,
  RelationshipBound,
} from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import type { FieldConfig } from "@/components/entity-facts";
import {
  FactsPanel,
  RelationshipsSection,
  RichTextSection,
} from "./entity-sections";

vi.mock("next/navigation", () => ({
  useParams: () => ({ slug: "reach" }),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const LOCATION_FIELDS: FieldConfig[] = [
  { key: "region", label: "Region" },
  { key: "climate", label: "Climate" },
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

const anakin: EntityHubRef = {
  id: "anakin",
  name: "Anakin Skywalker",
  slug: "anakin-skywalker",
  type: "CHARACTER",
};
const owen: EntityHubRef = {
  id: "owen",
  name: "Owen Lars",
  slug: "owen-lars",
  type: "CHARACTER",
};

function hubRelationship(
  fields: Partial<EntityHubRelationship> &
    Pick<
      EntityHubRelationship,
      "id" | "label" | "sourceEntityId" | "targetEntityId"
    >,
): EntityHubRelationship {
  return {
    secret: false,
    projectId: "project-1",
    kind: "general",
    targetLabel: null,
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
  };
}

/** The text of each row of the Relationships section. */
function relationshipRows(list = "Relationships"): string[] {
  return within(screen.getByRole("list", { name: list }))
    .getAllByRole("listitem")
    .map((item) => item.textContent ?? "");
}

function renderSection(
  sourceRelationships: EntityHub["sourceRelationships"],
  targetRelationships: EntityHub["targetRelationships"],
) {
  render(
    <RelationshipsSection
      entityName="Luke Skywalker"
      sourceRelationships={sourceRelationships}
      targetRelationships={targetRelationships}
      projectSlug="reach"
    />,
  );
}

describe("RelationshipsSection", () => {
  it("a character's relationships read from its own side with period and age", () => {
    renderSection(
      [],
      [
        {
          ...hubRelationship({
            id: "fatherhood",
            label: "Father of",
            targetLabel: "Son of",
            sourceEntityId: "anakin",
            targetEntityId: "luke",
            start: dateBound("19 BBY", -19),
            period: { start: -19, end: null },
            sourceAge: {
              kind: "character",
              years: 22,
              ended: false,
              endDate: null,
            },
            targetAge: {
              kind: "character",
              years: 0,
              ended: false,
              endDate: null,
            },
          }),
          sourceEntity: anakin,
        },
      ],
    );

    expect(relationshipRows()).toEqual([
      "Son of Anakin Skywalker, from 19 BBY, under a year old",
    ]);
  });

  it("lists a relationship saved with only the other entity's label last, under Other connections, from source to target", () => {
    renderSection(
      [],
      [
        {
          ...hubRelationship({
            id: "guardian",
            label: "Guardian of",
            sourceEntityId: "owen",
            targetEntityId: "luke",
          }),
          sourceEntity: owen,
        },
        {
          ...hubRelationship({
            id: "fatherhood",
            label: "Father of",
            targetLabel: "Son of",
            sourceEntityId: "anakin",
            targetEntityId: "luke",
          }),
          sourceEntity: anakin,
        },
      ],
    );

    expect(relationshipRows()).toEqual(["Son of Anakin Skywalker"]);
    expect(
      screen.getByRole("heading", { name: "Other connections" }),
    ).toBeInTheDocument();
    expect(relationshipRows("Other connections")).toEqual([
      "Owen Lars → Guardian of → Luke Skywalker Add the other side's label",
    ]);
    expect(
      within(screen.getByRole("list", { name: "Other connections" })).getByRole(
        "link",
        { name: "Owen Lars" },
      ),
    ).toBeInTheDocument();
  });

  it("shows why a relationship couldn't be opened for editing", async () => {
    vi.mocked(api).mockRejectedValue(
      new ApiError(404, {}, "Relationship not found"),
    );
    renderSection(
      [],
      [
        {
          ...hubRelationship({
            id: "guardian",
            label: "Guardian of",
            sourceEntityId: "owen",
            targetEntityId: "luke",
          }),
          sourceEntity: owen,
        },
      ],
    );

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", {
          name: "Edit relationship with Owen Lars",
        }),
      );
    });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Relationship not found",
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
