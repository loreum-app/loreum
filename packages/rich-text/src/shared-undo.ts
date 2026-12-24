import {
  AbstractType,
  ContentType,
  Item,
  XmlElement,
  getItem,
  iterateDeletedStructs,
  type Transaction,
  type UndoManager,
} from "yjs";

/*
 * What an undo removes. It deletes the elements that the undone change made,
 * and Yjs would delete everything in them, words that other authors typed
 * there included. An element that holds something the change didn't put there
 * stays, and so do its attributes: a secret section would lose its id.
 */

type Step = UndoManager["undoStack"][number];

const CELLS = new Set(["tableCell", "tableHeader"]);

const nameOf = ({ content }: Item): string | null =>
  content instanceof ContentType && content.type instanceof XmlElement
    ? content.type.nodeName
    : null;

const parentOf = ({ parent }: Item): Item | null =>
  parent instanceof AbstractType ? parent._item : null;

/** What an element or text holds now, without its attributes. */
function childrenOf({ content }: Item): Item[] {
  const children: Item[] = [];
  if (!(content instanceof ContentType)) return children;
  for (let child = content.type._start; child; child = child.right)
    if (!child.deleted && child.countable) children.push(child);
  return children;
}

/** What a step added, apart from what is gone. */
function addedBy(step: Step, transaction: Transaction): Set<Item> {
  const added = new Set<Item>();
  iterateDeletedStructs(transaction, step.insertions, (struct) => {
    let item: unknown = struct;
    // An undo or redo brings an item back as a new one.
    while (item instanceof Item && item.redone)
      item = getItem(transaction.doc.store, item.redone);
    if (item instanceof Item && !item.deleted) added.add(item);
  });
  return added;
}

/** The elements and texts a step added that have to stay when it is undone. */
function keptFrom(step: Step, transaction: Transaction): Set<Item> {
  const added = addedBy(step, transaction);
  const kept = new Set<Item>();
  const keep = (item: Item) => {
    for (let up: Item | null = item; up && added.has(up); up = parentOf(up))
      kept.add(up);
  };
  for (const item of added)
    if (childrenOf(item).some((child) => !added.has(child))) keep(item);

  const tableOf = (cell: Item) => {
    const row = parentOf(cell);
    return row && parentOf(row);
  };
  const cells = [...added].filter((item) => CELLS.has(nameOf(item) ?? ""));
  const tables = new Set(
    cells.filter((cell) => kept.has(cell)).map((cell) => tableOf(cell)),
  );
  // Words would change columns if only their own cell stayed.
  for (const cell of cells) if (tables.has(tableOf(cell))) keep(cell);
  // A cell holds a paragraph, and a list item starts with one.
  for (const item of [...kept]) {
    const name = nameOf(item) ?? "";
    const first = childrenOf(item)[0];
    if (first && (CELLS.has(name) || name === "listItem")) keep(first);
  }
  return kept;
}

/** Makes undo and redo leave what other authors wrote in what they remove. */
export function keepOthersWords(manager: UndoManager): void {
  let steps: readonly Step[] = [];
  let stack: () => readonly Step[] = () => manager.undoStack;
  const run = (kind: "undo" | "redo") => {
    const original = manager[kind].bind(manager);
    return () => {
      stack = () => (kind === "undo" ? manager.undoStack : manager.redoStack);
      steps = [...stack()];
      return original();
    };
  };
  manager.undo = run("undo");
  manager.redo = run("redo");

  let known: { step: Step; kept: Set<Item> } | null = null;
  manager.deleteFilter = (item) => {
    // The step that is being undone was just taken off the stack.
    const step = steps[stack().length]!;
    if (known?.step !== step)
      known = { step, kept: keptFrom(step, manager.doc._transaction!) };
    if (item.content instanceof ContentType) return !known.kept.has(item);
    const parent = parentOf(item);
    return item.parentSub === null || !parent || !known.kept.has(parent);
  };
}
