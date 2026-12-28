import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/core";
import type {
  EntityHub,
  EntityHubRef,
  EntityHubRelationship,
  MyWorldMembership,
  Project,
  RelationshipBound,
  SecretSection,
  WorldRole,
} from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import type { FieldConfig } from "@/components/entity-facts";
import { SectionKnowledgeProvider } from "@/components/rich-text/secret-section";
import { writeDraft } from "@/lib/drafts";
import { MembershipProvider } from "@/lib/membership-context";
import { EditableWhen, ProjectProvider } from "@/lib/project-context";
import {
  FactsPanel,
  RelationshipsSection,
  RichTextSection,
  SpeciesCharactersSection,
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

  describe("with secret sections", () => {
    const TEXT = "The tide turns.\n\n<!-- loreum:section feast1 -->";
    const FEAST: SecretSection = {
      id: "feast1",
      field: "description",
      body: "The duke did it.",
      grantCount: 1,
    };

    function renderSection(
      sections: SecretSection[] | undefined,
      text = TEXT,
      { role = "OWNER" as WorldRole, onSave = vi.fn(async () => {}) } = {},
    ) {
      const page = (
        <ProjectProvider
          value={{
            project: {
              slug: "reach",
              readOnlySince: null,
              secretSectionsEnabled: enabled,
            } as unknown as Project,
            setProject: () => {},
          }}
        >
          {/* As the character page does for its player. */}
          <EditableWhen editable>
            <RichTextSection
              title="Description"
              value={text}
              draftKey="reach/entity-1/description"
              secretSections={{ field: "description", sections }}
              onSave={onSave}
            />
          </EditableWhen>
        </ProjectProvider>
      );
      render(
        <MembershipProvider value={membership(role)}>
          {page}
        </MembershipProvider>,
      );
      return { onSave };
    }
    const membership = (role: WorldRole) =>
      ({
        role,
        status: "ACTIVE",
        viewingAs: null,
        characters: [],
      }) as unknown as MyWorldMembership;
    let enabled = true;
    beforeEach(() => {
      enabled = true;
    });

    const openForm = () => {
      fireEvent.click(screen.getByRole("button", { name: "Edit description" }));
      return editorFor("Description");
    };
    const save = () =>
      act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Save" }));
      });

    it("shows an author the section where its marker is, marked as secret", () => {
      renderSection([FEAST]);
      const group = screen.getByRole("group", { name: "Secret section" });
      expect(group).toHaveTextContent("Secret, sharedThe duke did it.");
      expect(document.body).not.toHaveTextContent("loreum:section");
    });

    it.each([
      ["description", ["Who knows this?"], "The duke did it."],
      ["notes", [], "SecretThe duke did it."],
    ] as const)(
      "offers to share a section of the %s only when others can read that text",
      (field, controls, shown) => {
        render(
          <MembershipProvider value={membership("OWNER")}>
            <SectionKnowledgeProvider
              value={() => <button>Who knows this?</button>}
            >
              <RichTextSection
                title="Text"
                value={TEXT}
                draftKey={`reach/entity-1/${field}`}
                secretSections={{ field, sections: [{ ...FEAST, field }] }}
                onSave={vi.fn()}
              />
            </SectionKnowledgeProvider>
          </MembershipProvider>,
        );

        const section = screen.getByRole("group", { name: "Secret section" });
        expect(
          within(section)
            .queryAllByRole("button")
            .map((button) => button.textContent),
        ).toEqual(controls);
        expect(section).toHaveTextContent(shown);
      },
    );

    it("sends the sections with an edit to the text around them", async () => {
      const { onSave } = renderSection([FEAST]);
      const { editor } = await openForm();
      act(() => {
        editor.commands.insertContentAt(1, "Now ");
      });
      await save();
      expect(onSave.mock.calls).toEqual([
        [
          `Now ${TEXT}`,
          {
            sections: [
              { id: "feast1", field: "description", body: "The duke did it." },
            ],
          },
        ],
      ]);
    });

    it("names a section the author deleted, so the server deletes it", async () => {
      const { onSave } = renderSection([FEAST]);
      const { editor } = await openForm();
      act(() => {
        editor.commands.setContent("<p>The tide turns.</p>");
      });
      await save();
      expect(onSave.mock.calls).toEqual([
        [
          "The tide turns.",
          {
            sections: [
              { id: "feast1", field: "description", body: "The duke did it." },
            ],
          },
        ],
      ]);
    });

    it("does not name a section that a draft kept before 0.15.0 never held", async () => {
      writeDraft("reach/entity-1/description", "An older draft.");
      const { onSave } = renderSection([FEAST]);
      await editorFor("Description");
      await save();
      expect(onSave.mock.calls).toEqual([
        ["An older draft.", { sections: [] }],
      ]);
    });

    it("saves nothing when the text is opened and saved unedited", async () => {
      const { onSave } = renderSection([FEAST]);
      await openForm();
      await save();
      expect(onSave).not.toHaveBeenCalled();
    });

    it("makes the selected paragraph secret and says it can be shared after saving", async () => {
      const { onSave } = renderSection([], "The duke did it.");
      const { editor } = await openForm();
      act(() => {
        editor.commands.setTextSelection(3);
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Make secret section" }),
      );
      expect(
        await screen.findByText("Secret. You can share it after saving."),
      ).toBeInTheDocument();
      await save();

      const [text, change] = onSave.mock.calls[0] as unknown as [
        string,
        { sections: { id: string }[] },
      ];
      const id = change.sections[0]!.id;
      expect(text).toBe(`<!-- loreum:section ${id} -->`);
      expect(change.sections).toEqual([
        { id, field: "description", body: "The duke did it." },
      ]);
    });

    it("does not offer secret sections while the server has them off", async () => {
      enabled = false;
      renderSection([], "The duke did it.");
      await openForm();
      expect(screen.getByRole("button", { name: "Bold" })).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Make secret section" }),
      ).not.toBeInTheDocument();
    });

    it("keeps the marker and sends no sections when the record came without them", async () => {
      const { onSave } = renderSection(undefined);
      const { editor } = await openForm();
      expect(
        screen.queryByRole("button", { name: "Make secret section" }),
      ).not.toBeInTheDocument();
      act(() => {
        editor.commands.insertContentAt(1, "Now ");
      });
      await save();
      expect(onSave.mock.calls).toEqual([[`Now ${TEXT}`, {}]]);
    });

    describe("for a player", () => {
      const asPlayer = { role: "PLAYER" as WorldRole };
      const type = async (words: string) => {
        const { editor } = await editorFor("Description");
        act(() => {
          editor.commands.insertContentAt(1, words);
        });
      };

      it("sends the text the player was shown with an edit", async () => {
        const { onSave } = renderSection(undefined, "Shown.\n", asPlayer);
        await openForm();
        await type("Now ");
        await save();
        expect(onSave.mock.calls).toEqual([
          ["Now Shown.", { shownTexts: { description: "Shown.\n" } }],
        ]);
      });

      it("keeps what the player typed when the text changed in the meantime", async () => {
        const refusal =
          "This text changed since you opened it. Copy your changes, then reload the page.";
        const onSave = vi.fn(async () => {
          throw new ApiError(409, null, refusal);
        });
        renderSection(undefined, "Shown.", { ...asPlayer, onSave });
        await openForm();
        await type("Now ");
        await save();
        expect(screen.getByRole("alert")).toHaveTextContent(refusal);
        const { editor } = await editorFor("Description");
        expect(editor.getText()).toBe("Now Shown.");
      });

      it("sends the text a draft was begun from after the page is reloaded", async () => {
        renderSection(undefined, "Shown.", asPlayer);
        await openForm();
        await type("Now ");
        cleanup();

        const { onSave } = renderSection(undefined, "Changed.", asPlayer);
        await editorFor("Description");
        expect(screen.getByRole("note")).toHaveTextContent(
          "This text changed after you began your draft. Copy your changes, then choose Cancel to see the text as it is now.",
        );
        await save();
        expect(onSave.mock.calls).toEqual([
          ["Now Shown.", { shownTexts: { description: "Shown." } }],
        ]);
      });

      it("says nothing of the shown text for a draft that did not record it", async () => {
        writeDraft("reach/entity-1/description", {
          text: "An older draft.",
          sections: null,
        });
        const { onSave } = renderSection(undefined, "Changed.", asPlayer);
        await editorFor("Description");
        expect(screen.queryByRole("note")).toBeNull();
        await save();
        expect(onSave.mock.calls).toEqual([["An older draft.", {}]]);
      });
    });

    it("shows a marker without a section as missing until it is removed", async () => {
      const { onSave } = renderSection([]);
      expect(
        screen.getByText("The text of this secret section is missing."),
      ).toBeInTheDocument();
      await openForm();
      fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
      await save();
      expect(onSave.mock.calls).toEqual([
        ["The tide turns.", { sections: [] }],
      ]);
    });

    it("restores a draft kept before texts had sections", async () => {
      writeDraft("reach/entity-1/description", "An older draft.");
      renderSection([]);
      const { editor } = await editorFor("Description");
      expect(editor.getText()).toBe("An older draft.");
    });

    it("keeps a section while the Markdown source is edited", async () => {
      const { onSave } = renderSection([FEAST]);
      await openForm();
      fireEvent.click(screen.getByRole("button", { name: "Markdown" }));
      const source = screen.getByRole("combobox", { name: "Description" });
      fireEvent.change(source, { target: { value: `# Tides\n\n${TEXT}` } });
      fireEvent.click(screen.getByRole("button", { name: "Markdown" }));
      await save();
      expect(onSave.mock.calls).toEqual([
        [
          `# Tides\n\n${TEXT}`,
          {
            sections: [
              { id: "feast1", field: "description", body: "The duke did it." },
            ],
          },
        ],
      ]);
    });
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
    eventDateWritten: null,
    date,
    dateValue,
    dateWritten: null,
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
    meaning: null,
    targetLabel: null,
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

describe("SpeciesCharactersSection", () => {
  const character = (name: string) => ({
    id: name,
    name,
    slug: name.toLowerCase(),
    type: "CHARACTER" as const,
    summary: null,
    imageUrl: null,
    imageCrop: null,
  });
  const show = () =>
    render(
      <SpeciesCharactersSection
        characters={{
          total: 3,
          characters: [character("Ash"), character("Bryn")],
        }}
        entitySlug="tidefolk"
        projectSlug="reach"
      />,
    );
  const listed = () =>
    screen
      .getAllByRole("link")
      .map((link) => `${link.textContent} ${link.getAttribute("href")}`);

  it("lists the characters of the species, and the rest on request", async () => {
    vi.mocked(api).mockResolvedValue({
      total: 3,
      characters: [character("Cole")],
    });
    show();
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    await screen.findByText("Cole");

    expect(listed()).toEqual([
      "Ash /projects/reach/entities/characters/ash",
      "Bryn /projects/reach/entities/characters/bryn",
      "Cole /projects/reach/entities/characters/cole",
    ]);
    expect(vi.mocked(api).mock.calls).toEqual([
      ["/projects/reach/entities/tidefolk/species-characters?offset=2"],
    ]);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("keeps the list and lets the reader try again when the rest can't be loaded", async () => {
    vi.mocked(api).mockRejectedValue(new Error("offline"));
    show();
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't load more characters. Try again.",
    );
    expect(listed()).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Show more" })).toBeEnabled();
  });
});
