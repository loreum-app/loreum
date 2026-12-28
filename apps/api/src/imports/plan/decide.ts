import { referenceKey } from "@loreum/references";
import type {
  ImportAction,
  ImportChoices,
  ImportKind,
  ImportRecord,
} from "@loreum/types";
import type { Proposal, ProposedRecord } from "../proposal";
import { NAME_MAX, safeName } from "../readers/names";
import type { WorldSnapshot } from "./world-snapshot";

/** A record that an earlier part of the import saved, and that is still in the world. */
export interface SavedRecord {
  id: string;
  slug: string;
  kind: ImportKind;
  action: "create" | "update";
  /** The history entry of the part that saved it. */
  entry: string;
}

export interface PlannedRecord {
  proposed: ProposedRecord;
  kind: ImportKind;
  name: string;
  secret: boolean;
  clash: ImportRecord["clash"];
  action: ImportAction;
  /** The slug of the world's record with the name, which an update changes. */
  existing: string | null;
  saved: SavedRecord | null;
}

/** Whether saving still has to write the record. */
export const isToSave = (record: PlannedRecord) =>
  record.action !== "skip" && !record.saved;

const clashKey = (kind: ImportKind, name: string) =>
  `${kind.toLowerCase()}\n${referenceKey(name)}`;

/**
 * What happens to each record: Loreum's defaults, changed by what the author
 * chose. Names clash as they do in the world: within a kind, without case.
 */
export function decide(
  proposal: Proposal,
  choices: ImportChoices,
  world: WorldSnapshot,
  saved: Record<string, SavedRecord>,
): PlannedRecord[] {
  const typeNames = new Map(
    world.types.map(({ name }) => [`type:${name.toLowerCase()}`, name]),
  );
  const kindOf = (kind: ImportKind): ImportKind => {
    const typeName = typeNames.get(kind.toLowerCase());
    if (typeName) return `TYPE:${typeName}`;
    // The first spelling of a new type is the one that is used.
    if (kind.startsWith("TYPE:"))
      typeNames.set(kind.toLowerCase(), kind.slice(5));
    return kind;
  };

  const made = new Set(
    Object.values(saved)
      .filter(({ action }) => action === "create")
      .map(({ id }) => id),
  );
  const byId = new Map(world.records.map((record) => [record.id, record]));
  const inWorld = new Map<string, string>();
  const taken = new Set<string>();
  for (const { id, kind, name, slug } of world.records) {
    if (!kind) continue;
    taken.add(clashKey(kind, name));
    // What this import made isn't a clash with the world.
    if (made.has(id)) continue;
    if (!inWorld.has(clashKey(kind, name))) {
      inWorld.set(clashKey(kind, name), slug);
    }
  }
  const inFiles = new Set<string>();
  const names = new Map<string, number>();

  return proposal.records.map((proposed): PlannedRecord => {
    const choice = choices.records?.[proposed.key] ?? {};
    const kind = kindOf(
      saved[proposed.key]?.kind ??
        choice.kind ??
        choices.groups?.[proposed.group]?.kind ??
        proposed.kind,
    );
    let name = safeName(choice.name ?? "") || proposed.name;
    const secret =
      choices.allSecret === true || (choice.secret ?? proposed.secret);
    const key = clashKey(kind, name);
    const done = saved[proposed.key];
    if (done) {
      const now = byId.get(done.id);
      // Links need the name that it was saved with, such as "Mara (2)".
      name = now?.name ?? name;
      inFiles.add(key);
      inFiles.add(clashKey(kind, name));
      return {
        proposed,
        kind,
        name,
        secret,
        clash: null,
        action: done.action,
        existing: now?.slug ?? done.slug,
        saved: done,
      };
    }

    const clash = inFiles.has(key)
      ? "files"
      : inWorld.has(key)
        ? "world"
        : null;
    const action = actionFor(clash, choice.action, proposal.source);
    if (action === "another" && clash) {
      name = freeName(kind, name, (other) => taken.has(other), names);
    }
    if (action !== "skip") {
      inFiles.add(clashKey(kind, name));
      taken.add(clashKey(kind, name));
    }
    return {
      proposed,
      kind,
      name,
      secret,
      clash,
      action,
      existing: clash === "world" ? (inWorld.get(key) ?? null) : null,
      saved: null,
    };
  });
}

/** The author's choice where it is possible, and otherwise the safe default. */
function actionFor(
  clash: PlannedRecord["clash"],
  chosen: ImportAction | undefined,
  source: Proposal["source"],
): ImportAction {
  if (chosen === "skip") return "skip";
  if (!clash) return "create";
  if (clash === "files") return "another";
  if (chosen === "update") return "update";
  // "create" was possible before the world got a record with the name.
  if (chosen) return "another";
  return source === "SPREADSHEET" ? "update" : "skip";
}

function freeName(
  kind: ImportKind,
  name: string,
  isTaken: (key: string) => boolean,
  /** The last number given to a name, so that many repeats stay quick. */
  numbers: Map<string, number>,
): string {
  const base = clashKey(kind, name);
  for (let number = (numbers.get(base) ?? 1) + 1; ; number += 1) {
    const end = ` (${number})`;
    const next = `${name.slice(0, NAME_MAX - end.length).trimEnd()}${end}`;
    if (isTaken(clashKey(kind, next))) continue;
    numbers.set(base, number);
    return next;
  }
}
