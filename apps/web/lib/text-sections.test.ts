import { describe, expect, it } from "vitest";
import { sectionMarker } from "@loreum/rich-text/section-markers";
import {
  EMPTY_SECTIONED_TEXT,
  sectionedText,
  sectionsToCreate,
  sectionsToSave,
  textParts,
  upgradeTextDraft,
  type SectionedText,
} from "./text-sections";

const draft = (id: string) => ({ id, body: `Body of ${id}`, grantCount: 0 });

describe("a text's secret sections in a form", () => {
  it("opens with the field's own sections, in the order of their markers", () => {
    const stored = (id: string, field: "description" | "notes") => ({
      ...draft(id),
      field,
    });
    const text = `${sectionMarker("b")}\n\n${sectionMarker("a")}`;
    expect(
      sectionedText(text, [
        stored("a", "description"),
        stored("other", "notes"),
        stored("b", "description"),
      ]),
    ).toEqual({
      text,
      sections: [draft("b"), draft("a")],
      opened: {
        text,
        textKnown: true,
        sections: [
          { id: "b", body: "Body of b" },
          { id: "a", body: "Body of a" },
        ],
      },
    });
  });

  it("names a section the author removed in the save, so the server deletes it", () => {
    const opened = sectionedText(
      `One\n\n${sectionMarker("a")}\n\n${sectionMarker("b")}`,
      [
        { ...draft("a"), field: "notes" },
        { ...draft("b"), field: "notes" },
      ],
    );
    const edited = {
      ...opened,
      text: `One\n\n${sectionMarker("a")}`,
      sections: [{ ...draft("a"), body: "Changed" }],
    };
    expect(sectionsToSave("notes", edited)).toEqual({
      sections: [
        { id: "a", field: "notes", body: "Changed" },
        { id: "b", field: "notes", body: "Body of b" },
      ],
    });
  });

  it("leaves a stored section it has no marker for out of the save", () => {
    const opened = sectionedText(sectionMarker("a"), [
      { ...draft("a"), field: "notes" },
      { ...draft("b"), field: "notes" },
    ]);
    expect(sectionsToSave("notes", opened)).toEqual({
      sections: [{ id: "a", field: "notes", body: "Body of a" }],
    });
  });

  it("names the field of each section of a new record", () => {
    expect(
      sectionsToCreate({
        description: {
          ...EMPTY_SECTIONED_TEXT,
          text: sectionMarker("a"),
          sections: [draft("a")],
        },
        notes: {
          ...EMPTY_SECTIONED_TEXT,
          text: sectionMarker("b"),
          sections: [draft("b")],
        },
      }),
    ).toEqual({
      sections: [
        { id: "a", field: "description", body: "Body of a" },
        { id: "b", field: "notes", body: "Body of b" },
      ],
    });
  });
});

it("cuts a text at its markers", () => {
  expect(
    textParts(`One\n\n${sectionMarker("a")}\nTwo\n${sectionMarker("gone")}`, [
      draft("a"),
    ]),
  ).toEqual([
    { kind: "text", text: "One" },
    { kind: "section", id: "a", section: draft("a") },
    { kind: "text", text: "Two" },
    { kind: "section", id: "gone", section: null },
  ]);
});

describe("a kept draft", () => {
  const feast = {
    id: "feast1",
    field: "notes" as const,
    body: "The duke did it.",
    grantCount: 2,
  };
  const saved = sectionedText(`Saved\n\n${sectionMarker("feast1")}`, [feast]);
  const upgrade = (draft: unknown, from = saved) =>
    upgradeTextDraft(draft, from) as SectionedText;

  it("takes the grant counts from the record and keeps the draft's text", () => {
    const draft = {
      text: "Draft",
      sections: [
        { id: "feast1", body: "The duke did it, twice.", grantCount: 0 },
        { id: "deleted", body: "Gone since.", grantCount: 1 },
      ],
    };
    expect(upgrade(draft)).toMatchObject({
      text: "Draft",
      sections: [
        { id: "feast1", body: "The duke did it, twice.", grantCount: 2 },
        { id: "deleted", body: "Gone since.", grantCount: null },
      ],
    });
  });

  it("does not remove the record's sections when it was kept as text alone", () => {
    const draft = upgrade("Draft");
    expect(draft).toMatchObject({ text: "Draft", sections: saved.sections });
    expect(sectionsToSave("notes", draft)).toEqual({ sections: [] });
  });

  it("does not remove a section added to the record after an older draft was kept", () => {
    const draft = upgrade({
      text: sectionMarker("old"),
      sections: [{ id: "old", body: "Old.", grantCount: 0 }],
    });
    expect(sectionsToSave("notes", draft)).toEqual({
      sections: [{ id: "old", field: "notes", body: "Old." }],
    });
  });

  it("still removes the section its author removed before it was kept", () => {
    const kept = JSON.parse(
      JSON.stringify({ ...saved, text: "Draft", sections: [] }),
    );
    expect(sectionsToSave("notes", upgrade(kept))).toEqual({
      sections: [{ id: "feast1", field: "notes", body: "The duke did it." }],
    });
  });

  it("holds no changes when an older draft has the text that is saved now", () => {
    const { text, sections } = saved;
    expect(upgrade({ text, sections })).toEqual(saved);
    const plain = sectionedText("Saved", []);
    expect(upgrade("Saved", plain)).toEqual(plain);
  });
});
