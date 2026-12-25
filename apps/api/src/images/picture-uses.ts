import type { Tx } from "../audit/record-snapshot";
import { inBatches } from "../prisma/batches";

interface PictureUse {
  /** The fields that tell its rows apart; `id` unless listed. */
  key?: readonly string[];
  /** Fields that use a picture by holding its id. */
  mentions: readonly string[];
  /**
   * Fields a use depends on besides the hidden set, such as the place a map
   * shows. A change to one can make every use in the row, and in the rows
   * under it, stop counting.
   */
  conditions: readonly string[];
  /** Relations visiblePictureIds follows to a condition field. */
  relations: readonly string[];
  /** Models whose rows belong to this one by a "<model>Id" field. */
  children: readonly string[];
}

/**
 * Every row a picture can be used by, as visiblePictureIds counts uses,
 * beyond the hidden set (HIDDEN_SET_READS). hidden-set-reads.spec.ts records
 * the queries visiblePictureIds makes and fails when it reads a field this
 * and HIDDEN_SET_READS don't list, so this can't fall behind it.
 */
export const PICTURE_USES = {
  Entity: {
    mentions: ["imageUrl", "summary", "description", "backstory", "notes"],
    conditions: [],
    relations: [],
    children: ["EntityImage"],
  },
  EntityImage: {
    key: ["entityId", "imageId"],
    mentions: ["imageId"],
    conditions: ["entityId"],
    relations: ["entity"],
    children: [],
  },
  Map: {
    mentions: ["imageId"],
    conditions: ["locationId"],
    relations: ["location"],
    children: [],
  },
  LoreArticle: {
    mentions: ["content"],
    conditions: [],
    relations: [],
    children: [],
  },
  TimelineEvent: {
    mentions: ["description"],
    conditions: [],
    relations: [],
    children: [],
  },
  Era: {
    mentions: ["description"],
    conditions: [],
    relations: [],
    children: [],
  },
  Work: {
    mentions: ["synopsis"],
    conditions: ["publishManuscript"],
    relations: [],
    children: ["Chapter"],
  },
  Chapter: {
    mentions: [],
    conditions: ["workId"],
    relations: ["work"],
    children: ["Scene"],
  },
  Scene: {
    mentions: ["description", "content"],
    conditions: ["chapterId"],
    relations: ["chapter"],
    children: [],
  },
  Plotline: {
    mentions: ["description", "thematicStatement"],
    conditions: [],
    relations: [],
    children: ["PlotPoint"],
  },
  PlotPoint: {
    mentions: ["description"],
    conditions: ["plotlineId"],
    relations: [],
    children: [],
  },
  Quest: {
    mentions: ["summary"],
    conditions: [],
    relations: [],
    children: [],
  },
} as const satisfies Record<string, PictureUse>;

type UseModel = keyof typeof PICTURE_USES;

/** The fields PICTURE_USES declares as read, by model (for the spy test). */
export const PICTURE_USE_READS: Record<string, readonly string[]> =
  Object.fromEntries(
    Object.entries(PICTURE_USES).map(([model, use]) => [
      model,
      [
        "id",
        "projectId",
        ...((use as PictureUse).key ?? []),
        ...use.mentions,
        ...use.conditions,
        ...use.relations,
      ],
    ]),
  );

interface UseRow {
  id: string;
  /** The id of the row this one belongs to, for a child row. */
  parentId: string | null;
  /** The row's mention fields, joined. */
  text: string;
  /** The row's condition fields. */
  conditions: string;
  children: UseRow[];
}

function delegate(db: Tx, model: string) {
  const name = model[0]!.toLowerCase() + model.slice(1);
  return (
    db as unknown as Record<
      string,
      { findMany: (args: object) => Promise<Record<string, unknown>[]> }
    >
  )[name]!;
}

const foreignKeyTo = (model: string) =>
  `${model[0]!.toLowerCase()}${model.slice(1)}Id`;

/**
 * Rows of `model` matching `where`, each with the rows under it. `parentKey`
 * is the field naming the parent row, for children.
 */
async function useRows(
  db: Tx,
  model: UseModel,
  where: object,
  parentKey: string | null = null,
): Promise<UseRow[]> {
  const use: PictureUse = PICTURE_USES[model];
  const key = use.key ?? ["id"];
  const fields = new Set([...key, ...use.mentions, ...use.conditions]);
  if (use.children.length) fields.add("id");
  if (parentKey) fields.add(parentKey);
  const rows = await delegate(db, model).findMany({
    where,
    select: Object.fromEntries([...fields].map((field) => [field, true])),
  });
  if (rows.length === 0) return [];
  const ownKey = foreignKeyTo(model);
  const children = use.children.length
    ? (
        await Promise.all(
          use.children.map((child) =>
            useRows(
              db,
              child as UseModel,
              { [ownKey]: { in: rows.map((row) => String(row.id)) } },
              ownKey,
            ),
          ),
        )
      ).flat()
    : [];
  const childrenOf = new Map<string | null, UseRow[]>();
  for (const child of children) {
    const others = childrenOf.get(child.parentId);
    if (others) others.push(child);
    else childrenOf.set(child.parentId, [child]);
  }
  return rows.map((row) => ({
    id: JSON.stringify(key.map((field) => row[field])),
    parentId: parentKey ? String(row[parentKey]) : null,
    text: use.mentions.map((field) => String(row[field] ?? "")).join("\n"),
    conditions: JSON.stringify(use.conditions.map((field) => row[field])),
    children: childrenOf.get(String(row.id)) ?? [],
  }));
}

/**
 * The pictures whose uses a transaction's history entries changed so that
 * a use may no longer count: a row that used a picture is gone, a field the
 * use depends on (PICTURE_USES conditions) changed, or the row's text or
 * id field no longer holds the picture's id. Compares the rows as
 * committed (`committed`) with the rows as the transaction leaves them
 * (`tx`), for each entry's record and the rows under it.
 *
 * A picture outside this set keeps every use it had, unless the record a
 * use belongs to became hidden, which the caller adds; so outside both
 * sets, a picture the reader could open before can still be opened.
 * `pictureIds` gives the world's pictures and is read only when some text
 * or id was lost.
 */
export async function picturesWithChangedUses(
  tx: Tx,
  committed: Tx,
  pictureIds: () => Promise<readonly string[]>,
  entries: readonly { targetModel: string; targetId: string }[],
): Promise<Set<string>> {
  /** Text as committed, and as the transaction leaves it (null: gone). */
  const lost: [string, string | null][] = [];
  const drop = (row: UseRow) => {
    lost.push([row.text, null]);
    row.children.forEach(drop);
  };
  const compare = (before: UseRow[], after: UseRow[]) => {
    const now = new Map(after.map((row) => [row.id, row]));
    for (const row of before) {
      const later = now.get(row.id);
      if (!later || later.conditions !== row.conditions) {
        drop(row);
        continue;
      }
      if (later.text !== row.text) lost.push([row.text, later.text]);
      compare(row.children, later.children);
    }
  };
  const written = new Map<UseModel, Set<string>>();
  for (const { targetModel, targetId } of entries) {
    if (!(targetModel in PICTURE_USES)) continue;
    const model = targetModel as UseModel;
    const ids = written.get(model);
    if (ids) ids.add(targetId);
    else written.set(model, new Set([targetId]));
  }
  for (const [model, all] of written) {
    for (const ids of inBatches([...all])) {
      const [before, after] = await Promise.all([
        useRows(committed, model, { id: { in: ids } }),
        useRows(tx, model, { id: { in: ids } }),
      ]);
      compare(before, after);
    }
  }
  const changed = new Set<string>();
  if (!lost.some(([text]) => text)) return changed;
  const pictures = await pictureIds();
  if (!pictures.length) return changed;
  // An id has no spaces, so only words at least as long can hold one. Few
  // are, which spares looking for every picture in the whole of every text.
  const shortest = Math.min(...pictures.map((id) => id.length));
  const longWords = new RegExp(`\\S{${shortest},}`, "g");
  const candidates = lost.flatMap(([before, after]) => {
    const words = before.match(longWords);
    return words ? [{ words: words.join(" "), after }] : [];
  });
  for (const id of pictures) {
    if (
      candidates.some(
        ({ words, after }) => words.includes(id) && !after?.includes(id),
      )
    ) {
      changed.add(id);
    }
  }
  return changed;
}
