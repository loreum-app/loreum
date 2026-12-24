import { referenceKey, splitTarget } from "@loreum/references";
import { isRenameableModel } from "../references/reference-index";
import {
  isSectionModel,
  markerIds,
  sectionFieldsOf,
} from "../sections/section-text";
import {
  captureRecord,
  grantsNotLeftOut,
  type LedgerModel,
  type LedgerPlace,
  recordRowOf,
  type RecordSnapshot,
  restorableGrants,
  type Tx,
} from "./record-snapshot";
import { LINK } from "./view-text";

type Row = Record<string, unknown>;

/** A history entry that an undo reverses. */
export interface EntryToUndo extends LedgerPlace {
  operation: string;
  targetModel: string;
  targetId: string;
  beforeData: unknown;
  afterData: unknown;
  /** What its reversal writes back. */
  restore: RecordSnapshot | null;
}

export interface UnsharingPlan {
  /** The sections the undo leaves shared with nobody. */
  unshared: ReadonlySet<string>;
  /** How many of them are shared now or would have been after the undo. */
  losing: number;
}

/** What an undo leaves of a record that can hold secret sections. */
interface RecordAfterUndo {
  projectId: string;
  model: LedgerModel;
  targetId: string;
  row: Row;
  /** Undefined when no entry changed them. */
  sections?: Row[];
  grants?: { rows: Row[]; entry: EntryToUndo };
}

/**
 * Which secret sections an undo of these entries, newest first, leaves shared
 * with nobody: those that get other words than they have now, and those that
 * come back after they were deleted, alone or with their record. Compares the
 * words now with those after the whole undo.
 */
export async function planUnsharing(
  tx: Tx,
  entries: EntryToUndo[],
): Promise<UnsharingPlan> {
  const renames = renamesIn(entries);
  // Deleting an entity type deletes its entities in one entry, whose undo
  // brings back their sections too.
  const unshared = new Set(
    entries.flatMap(({ restore }) =>
      (restore?.cascade.textSection ?? []).map((row) => String(row.id)),
    ),
  );
  const grants: Row[] = entries.flatMap(
    ({ restore }) => restore?.cascade.knowledgeGrant ?? [],
  );
  for (const record of recordsAfter(entries)) {
    const { sections } = record;
    if (!sections?.length || !isSectionModel(record.model)) continue;
    const current = await captureRecord(tx, record, { dependents: false });
    const row = current && recordRowOf(current);
    const words = new Map(
      (current?.rows.textSection ?? []).map(({ id, body }) => [
        String(id),
        String(body),
      ]),
    );
    const fields = sectionFieldsOf(record.model);
    const marked = (text: Row | null) =>
      new Set(
        fields.flatMap((field) => markerIds(text?.[field] as string | null)),
      );
    const markedNow = marked(row);
    const markedThen = marked(record.row);
    for (const section of sections) {
      const id = String(section.id);
      const now = words.get(id);
      if (
        now === undefined ||
        !sameWords(now, String(section.body), renames) ||
        // A release older than 0.15.0 could remove a marker and leave its
        // section, whose words nobody reads until the marker is back.
        (markedThen.has(id) && !markedNow.has(id))
      ) {
        unshared.add(id);
      }
    }
    grants.push(...(current?.rows.knowledgeGrant ?? []));
    if (record.grants) {
      const { rows, entry } = record.grants;
      grants.push(
        ...(await grantsNotLeftOut(
          tx,
          entry,
          await restorableGrants(
            tx,
            { knowledgeGrant: rows, textSection: sections },
            entry.createdAt,
          ),
        )),
      );
    }
  }
  const losing = new Set(
    grants
      .map((grant) => String(grant.sectionId))
      .filter((sectionId) => unshared.has(sectionId)),
  );
  return { unshared, losing: losing.size };
}

/** The records with texts for sections, as the oldest entry of each leaves them. */
function recordsAfter(entries: EntryToUndo[]): RecordAfterUndo[] {
  const records = new Map<string, RecordAfterUndo>();
  for (const entry of entries) {
    const { projectId, targetModel, targetId, restore } = entry;
    if (!isSectionModel(targetModel)) continue;
    const key = `${targetModel}:${targetId}`;
    if (!restore) {
      // The undo of a creation deletes the record.
      records.delete(key);
      continue;
    }
    const grants = restore.rows.knowledgeGrant;
    records.set(key, {
      ...records.get(key),
      projectId,
      model: targetModel,
      targetId,
      row: recordRowOf(restore),
      ...(restore.rows.textSection && { sections: restore.rows.textSection }),
      ...(grants && { grants: { rows: grants, entry } }),
    });
  }
  return [...records.values()];
}

/** A rename, as the keys its record's links have before and after it. */
interface RenamedLinks {
  /** The part of a link that a rename of this kind of record rewrites. */
  part: "prefix" | "name";
  keys: ReadonlySet<string>;
}

function renamesIn(entries: EntryToUndo[]): RenamedLinks[] {
  const nameOf = (view: unknown) => {
    const { name, title } = (view ?? {}) as Row;
    const shown = name ?? title;
    return typeof shown === "string" ? referenceKey(shown) : null;
  };
  return entries.flatMap(
    ({ operation, targetModel, beforeData, afterData }) => {
      if (operation !== "UPDATE" || !isRenameableModel(targetModel)) return [];
      const from = nameOf(beforeData);
      const to = nameOf(afterData);
      if (from === null || to === null || from === to) return [];
      return [
        {
          part: targetModel === "ItemType" ? "prefix" : "name",
          keys: new Set([from, to]),
        },
      ];
    },
  );
}

/**
 * Whether two texts say the same, apart from links to records that these
 * renames renamed: the undo of a rename puts the old name back in every link
 * to the record, which tells a reader nothing new.
 */
function sameWords(a: string, b: string, renames: RenamedLinks[]): boolean {
  if (a === b) return true;
  if (!renames.length) return false;
  const withoutNames = (text: string) =>
    text.replace(LINK, (link: string, target: string, shown = "") => {
      const { prefix, name } = splitTarget(target);
      const at = renames.findIndex(({ part, keys }) =>
        keys.has(referenceKey((part === "prefix" ? prefix : name) ?? "")),
      );
      if (at < 0) return link;
      const rest = renames[at]!.part === "prefix" ? name : "";
      return `[[@${at}:${rest}${shown}]]`;
    });
  return withoutNames(a) === withoutNames(b);
}

/** Tells the person who undoes a change how many sections it stops sharing. */
export function sharingNotice(count: number, tense: "will" | "did"): string[] {
  if (count === 0) return [];
  if (tense === "will") {
    return [
      count === 1
        ? "This section gets its earlier words back and will be shared with nobody until you share it again."
        : `${count} secret sections get their earlier words back and will be shared with nobody until you share them again.`,
    ];
  }
  return [
    count === 1
      ? "This section got its earlier words back and is shared with nobody until you share it again."
      : `${count} secret sections got their earlier words back and are shared with nobody until you share them again.`,
  ];
}
