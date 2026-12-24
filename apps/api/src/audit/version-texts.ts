import type { HistoryText } from "@loreum/types";
import {
  isSectionModel,
  markerIds,
  sectionFieldsOf,
  type SectionModel,
} from "../sections/section-text";
import { fieldLabel } from "./describe-entry";

/** The long texts of each kind of record that can be restored from history. */
const RESTORABLE_FIELDS: Partial<Record<string, readonly string[]>> = {
  Entity: ["description", "backstory", "notes", "secrets"],
  LoreArticle: ["content"],
  TimelineEvent: ["description"],
  Plotline: ["description", "thematicStatement"],
  PlotPoint: ["description"],
  Work: ["synopsis"],
  Chapter: ["notes"],
  Scene: ["description", "content"],
  StyleGuide: [
    "voice",
    "tone",
    "pacing",
    "dialogueRules",
    "proseStyle",
    "vocabulary",
    "customRules",
  ],
};

type View = Record<string, unknown>;

interface VersionEntry {
  targetModel: string;
  beforeData: unknown;
  afterData: unknown;
}

/**
 * The texts an entry gave their content: those it changed, or for a new
 * record those it was created with. A text also counts as changed when only
 * the words of a secret section in it did. None for a delete.
 */
export function textsOfVersion(entry: VersionEntry): HistoryText[] {
  const { targetModel: model } = entry;
  const fields = RESTORABLE_FIELDS[model];
  const after = entry.afterData as View | null;
  if (!fields || !after) return [];
  const before = entry.beforeData as View | null;
  const changed = before
    ? fieldsWithChangedSections(model, fields, before, after)
    : null;
  return fields
    .filter((field) =>
      before
        ? (before[field] ?? null) !== (after[field] ?? null) ||
          changed?.has(field)
        : !!after[field],
    )
    .map((field) => ({ field, label: fieldLabel(model, field) }));
}

/** The digests of a version's section words, as its view keeps them. */
export function sectionDigests(view: unknown): string[] {
  const digests = (view as View | null)?.sectionTexts;
  return Array.isArray(digests) ? digests.map(String) : [];
}

function fieldsWithChangedSections(
  model: string,
  fields: readonly string[],
  before: View,
  after: View,
): Set<string> {
  if (!isSectionModel(model)) return new Set();
  const was = digestsById(model, before);
  const is = digestsById(model, after);
  return new Set(
    fields.filter((field) =>
      markerIds(after[field] as string | null).some((id) =>
        was && is
          ? was.get(id) !== is.get(id)
          : // Which section has which words can't be told, so each text that
            // holds one counts as changed when any words did.
            sectionDigests(before).join() !== sectionDigests(after).join(),
      ),
    ),
  );
}

/**
 * Each section's digest by its id. A view lists digests in the order of the
 * sections' ids (see sectionsView) without naming them, and the texts' markers
 * name the ids. Null when a section has no marker or a marker no section.
 */
export function digestsById(
  model: SectionModel,
  view: unknown,
): Map<string, string> | null {
  const ids = [
    ...new Set(
      sectionFieldsOf(model).flatMap((field) =>
        markerIds((view as View | null)?.[field] as string | null),
      ),
    ),
  ].sort((a, b) => a.localeCompare(b));
  const digests = sectionDigests(view);
  if (ids.length !== digests.length) return null;
  return new Map(ids.map((id, index) => [id, digests[index]!]));
}
