import type { SecretSection, SecretSectionInput } from "@loreum/types";
import { sameValues } from "./drafts";

/*
 * Secret sections: parts of a text that only some people may read. The field
 * holds a marker line where a section goes, and the record carries the
 * sections' text beside it.
 */

/** The fields that may hold sections; lore articles have "content". */
export type TextSectionField =
  "description" | "backstory" | "notes" | "content";

/** A section in a form. */
export interface DraftSection {
  id: string;
  body: string;
  /** Null until the section is saved. */
  grantCount: number | null;
}

/** A field's text in a form: Markdown with markers, and what they stand for. */
export interface SectionedText {
  text: string;
  /**
   * Null when the record came without sections, as it does for a player. The
   * form then offers none, leaves any marker as it is, and saves only text.
   */
  sections: DraftSection[] | null;
  opened: OpenedText;
}

/**
 * The stored field a form was opened with. A draft keeps it, so that a save
 * made after a reload still says what the edit began from.
 */
export interface OpenedText {
  text: string;
  /** False for a draft kept before forms recorded the text. */
  textKnown: boolean;
  /** A section listed here that the text has no marker for was removed. */
  sections: { id: string; body: string }[];
}

export const EMPTY_SECTIONED_TEXT: SectionedText = {
  text: "",
  sections: [],
  opened: { text: "", textKnown: true, sections: [] },
};

const MARKER = /^[ \t]*<!-- loreum:section ([\w-]+) -->[ \t]*$/;

export function sectionMarker(id: string): string {
  return `<!-- loreum:section ${id} -->`;
}

/** The section a line of Markdown stands for, or null for any other line. */
export function markerId(line: string): string | null {
  return MARKER.exec(line)?.[1] ?? null;
}

/** The ids of the sections a text has markers for, each once, in order. */
export function markerIds(text: string): string[] {
  const ids = text.split(/\r?\n/).flatMap((line) => markerId(line) ?? []);
  return [...new Set(ids)];
}

/** The sections `text` has markers for, in the order of the markers. */
export function sectionsInText<T extends { id: string }>(
  text: string,
  sections: readonly T[],
): T[] {
  const byId = new Map(sections.map((section) => [section.id, section]));
  return markerIds(text).flatMap((id) => byId.get(id) ?? []);
}

/** The sections a record carries, or undefined when it came without them. */
export function sectionsOf(record: {
  sections?: SecretSection[];
}): SecretSection[] | undefined {
  return record.sections;
}

/** A stored field as a form opens with it. */
export function sectionedText(
  text: string | null,
  sections: readonly SecretSection[] | undefined,
): SectionedText {
  const markdown = text ?? "";
  const own = sections ? sectionsInText(markdown, sections) : null;
  return {
    text: markdown,
    sections:
      own?.map(({ id, body, grantCount }) => ({ id, body, grantCount })) ??
      null,
    opened: {
      text: markdown,
      textKnown: true,
      sections: openedSections(own),
    },
  };
}

function openedSections(
  sections: readonly DraftSection[] | null,
): OpenedText["sections"] {
  return (sections ?? []).map(({ id, body }) => ({ id, body }));
}

/**
 * The `sections` part of a save, to send with the field's text. A section the
 * author removed is listed too: the server deletes one that is listed and has
 * no marker in the text, and keeps one that isn't listed, which this form
 * didn't know of. Empty for a record that came without sections, so the save
 * says nothing about them.
 */
export function sectionsToSave(
  field: TextSectionField,
  { text, sections, opened }: SectionedText,
): { sections?: SecretSectionInput[] } {
  if (sections === null) return {};
  const marked = new Set(markerIds(text));
  const removed = opened.sections.filter(({ id }) => !marked.has(id));
  return {
    sections: [...sectionsInText(text, sections), ...removed].map(
      ({ id, body }) => ({ id, field, body }),
    ),
  };
}

/**
 * The `shownTexts` part of a player's save: the text they were shown when the
 * form opened. The server refuses the save when they would read another text
 * by now, so an edit never undoes someone else's.
 */
export function shownTextToSave(
  field: TextSectionField,
  { opened }: SectionedText,
): { shownTexts?: Record<string, string> } {
  return opened.textKnown ? { shownTexts: { [field]: opened.text } } : {};
}

/** The `sections` part of a new record's save: nothing when it has none. */
export function sectionsToCreate(
  fields: Partial<Record<TextSectionField, SectionedText>>,
): { sections?: SecretSectionInput[] } {
  const sections = Object.entries(fields).flatMap(
    ([field, value]) =>
      sectionsToSave(field as TextSectionField, value).sections ?? [],
  );
  return sections.length > 0 ? { sections } : {};
}

/**
 * A kept draft as the form opens with it. A draft kept before texts had
 * sections is the text alone, and one kept before forms recorded what they
 * opened with has no `opened`; neither says that its author removed a
 * section it doesn't hold. The grant counts come from the record, since who
 * knows a section is saved apart from the text and may have changed.
 */
export function upgradeTextDraft(
  draft: unknown,
  saved: SectionedText,
): unknown {
  if (typeof draft === "string") {
    if (draft === saved.text) return saved;
    return {
      text: draft,
      sections: saved.sections,
      opened: { text: "", textKnown: false, sections: [] },
    };
  }
  if (!draft || typeof draft !== "object" || !("sections" in draft)) {
    return draft;
  }
  const kept = draft as SectionedText;
  const counts = new Map(saved.sections?.map((s) => [s.id, s.grantCount]));
  const sections = Array.isArray(kept.sections)
    ? kept.sections.map((section) => ({
        ...section,
        grantCount: counts.get(section.id) ?? null,
      }))
    : null;
  // The same text and sections as are stored now: nothing is left to save.
  if (kept.text === saved.text && sameValues(sections, saved.sections)) {
    return saved;
  }
  return {
    ...kept,
    sections,
    opened: kept.opened ?? {
      text: "",
      textKnown: false,
      sections: openedSections(sections),
    },
  };
}

/** One stretch of a text: ordinary Markdown, or a section in its place. */
export type TextPart =
  | { kind: "text"; text: string }
  /** `section` is null when the record has no text for the marker. */
  | { kind: "section"; id: string; section: DraftSection | null };

/** A text cut at its markers, for fields shown without Markdown layout. */
export function textParts(
  text: string,
  sections: readonly DraftSection[] = [],
): TextPart[] {
  const parts: TextPart[] = [];
  let lines: string[] = [];
  const endText = () => {
    const plain = lines.join("\n").trim();
    if (plain) parts.push({ kind: "text", text: plain });
    lines = [];
  };
  for (const line of text.split(/\r?\n/)) {
    const id = markerId(line);
    if (id === null) {
      lines.push(line);
      continue;
    }
    endText();
    const section = sections.find((s) => s.id === id) ?? null;
    parts.push({ kind: "section", id, section });
  }
  endText();
  return parts;
}
