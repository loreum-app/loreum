/*
 * Markers for secret sections: a text holds a marker line where a section
 * goes, and the record carries the sections' text beside it. This module needs
 * neither the editor nor the Markdown parser, so a page that only reads a
 * text can use it without loading them.
 */

import { RichTextError } from "./errors.js";

/** A section of a text that is being edited. */
export interface DraftSection {
  id: string;
  body: string;
  /** Null until the section is saved. */
  grantCount: number | null;
}

const MARKER = /^[ \t]*<!-- loreum:section ([\w-]+) -->[ \t]*$/;

/** Whether a marker can hold `id`, so that the section is found again. */
export function isSectionId(id: unknown): id is string {
  return typeof id === "string" && /^[\w-]+$/.test(id);
}

/** Throws RichTextError for an id that couldn't be read back. */
export function sectionMarker(id: string): string {
  if (!isSectionId(id))
    throw new RichTextError("damaged", "A secret section has no valid id");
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

const ID_CHARACTERS = "abcdefghijklmnopqrstuvwxyz0123456789";

/** An id for a new section, in the form of CLIENT_ID_PATTERN in @loreum/types. */
export function newSectionId(): string {
  return Array.from(
    crypto.getRandomValues(new Uint32Array(24)),
    (value) => ID_CHARACTERS[value % ID_CHARACTERS.length],
  ).join("");
}
