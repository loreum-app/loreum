import type { Node as PMNode } from "@tiptap/pm/model";
import { MISSING_SECTION, SECTION } from "./secret-sections.js";
import {
  gapsBetween,
  heaviestChain,
  matchSame,
  type Candidate,
  type Pair,
} from "./sequence-matching.js";

/*
 * Which block of a changed text is which block of the text before. An editor
 * keeps the node objects of blocks that an edit left alone, so those come
 * first: they tell apart blocks that hold the same, such as empty lines. The
 * other blocks are matched by what they hold, and secret sections by their id
 * alone, so what is known about one section is never applied to another.
 */

/** Attributes in an order that doesn't depend on how the object was made. */
function plainAttributes(attrs: PMNode["attrs"]): unknown {
  return Object.keys(attrs)
    .sort()
    .map((name) => {
      const value = attrs[name] as unknown;
      return [
        name,
        value !== null && typeof value === "object"
          ? plainAttributes(value as PMNode["attrs"])
          : (value ?? null),
      ];
    });
}

/** A string that is the same for nodes that are the same. */
export function nodeKey(node: PMNode): string {
  const own = JSON.stringify([
    node.type.name,
    plainAttributes(node.attrs),
    node.marks.map(({ type, attrs }) => [type.name, plainAttributes(attrs)]),
    node.text ?? null,
  ]);
  if (node.childCount === 0) return own;
  const children: string[] = [];
  node.forEach((child) => children.push(nodeKey(child)));
  return `${own}(${children.join()})`;
}

export function isSection(node: PMNode): boolean {
  return node.type.name === SECTION || node.type.name === MISSING_SECTION;
}

/** Whether `a` and `b` are one section, whatever they hold now. */
export function isSameSection(a: PMNode, b: PMNode): boolean {
  return isSection(a) && a.type === b.type && a.attrs.id === b.attrs.id;
}

function isSameBlock(a: PMNode, b: PMNode): boolean {
  return isSection(a) ? isSameSection(a, b) : a === b || a.eq(b);
}

/** A block's text, and the attributes of what is not text in it. */
function outline(block: PMNode): string {
  const parts: string[] = [];
  const add = (node: PMNode) => {
    if (node.isText) parts.push(node.text!);
    else if (node.isLeaf)
      parts.push(` ${Object.values(node.attrs).join(" ")} `);
    else if (node.isTextblock) parts.push("\n");
    node.forEach(add);
  };
  add(block);
  return parts.join("").trim();
}

interface Words {
  text: string;
  counts: Map<string, number>;
}

function wordsOf(block: PMNode): Words {
  const text = outline(block);
  const counts = new Map<string, number>();
  for (const [word] of text.matchAll(/[\p{L}\p{N}]+/gu))
    counts.set(word, (counts.get(word) ?? 0) + 1);
  return { text, counts };
}

/** How many characters two blocks share, or 0 when that is too few. */
function sharedCharacters(a: Words, b: Words): number {
  const shorter = Math.min(a.text.length, b.text.length);
  let edges = 0;
  while (edges < shorter && a.text[edges] === b.text[edges]) edges++;
  for (
    let end = 1;
    edges < shorter && a.text.at(-end) === b.text.at(-end);
    end++
  )
    edges++;
  let words = 0;
  const [few, many] = a.counts.size < b.counts.size ? [a, b] : [b, a];
  for (const [word, count] of few.counts)
    words += word.length * Math.min(count, many.counts.get(word) ?? 0);
  const shared = Math.max(edges, words);
  return shared * 3 >= shorter ? shared : 0;
}

/** Up to this many pairs of changed blocks are all compared. */
const COMPARE_ALL = 2500;
/** A word or child in more blocks than this says nothing about a block. */
const COMMON = 4;

/** Pairs of changed blocks that share the most of their text. */
function matchSimilar(before: PMNode[], after: PMNode[]): Pair[] {
  const words = new Map<PMNode, Words>();
  const known = (block: PMNode) => {
    let found = words.get(block);
    if (!found) words.set(block, (found = wordsOf(block)));
    return found;
  };
  if (before.length * after.length === 1) return [];
  const candidates: Candidate[] = [];
  const compare = (b: number, a: number) => {
    const [from, to] = [before[b]!, after[a]!];
    if (from.type !== to.type || isSection(from)) return;
    const weight = sharedCharacters(known(from), known(to));
    if (weight > 0) candidates.push({ before: b, after: a, weight });
  };
  if (before.length * after.length <= COMPARE_ALL) {
    before.forEach((_, b) => after.forEach((_, a) => compare(b, a)));
    return heaviestChain(candidates);
  }
  // Compare only the blocks that share an uncommon word.
  const places = new Map<string, number[]>();
  after.forEach((block, a) => {
    for (const word of known(block).counts.keys()) {
      const found = places.get(word);
      if (!found) places.set(word, [a]);
      else if (found.length <= COMMON) found.push(a);
    }
  });
  before.forEach((block, b) => {
    const votes = new Map<number, number>();
    for (const word of known(block).counts.keys()) {
      const found = places.get(word) ?? [];
      if (found.length > COMMON) continue;
      for (const a of found) votes.set(a, (votes.get(a) ?? 0) + word.length);
    }
    [...votes]
      .sort(([, x], [, y]) => y - x)
      .slice(0, COMMON)
      .forEach(([a]) => compare(b, a));
  });
  return heaviestChain(candidates);
}

/** Blocks that are the same objects, which an edit left alone. */
function matchUntouched(before: PMNode[], after: PMNode[]): Pair[] {
  const numbers = new Map(before.map((block, b) => [block, b]));
  if (!after.some((block) => numbers.has(block))) return [];
  const key = (block: PMNode) => String(numbers.get(block) ?? "");
  return matchSame({
    before: before.length,
    after: after.length,
    same: (b, a) => before[b] === after[a],
    beforeKey: (b) => key(before[b]!),
    afterKey: (a) => key(after[a]!),
    weight: (number) => before[Number(number)]!.nodeSize,
  });
}

/** Blocks that still hold some of the same objects, such as a table's row. */
function matchParents(before: PMNode[], after: PMNode[]): Pair[] {
  const homes = new Map<PMNode, number[]>();
  before.forEach((block, b) => {
    if (block.isTextblock) return;
    // A new table has one object for many of its empty cells.
    block.forEach((child) => {
      const found = homes.get(child);
      if (!found) homes.set(child, [b]);
      else if (found.length <= COMMON) found.push(b);
    });
  });
  const candidates: Candidate[] = [];
  after.forEach((block, a) => {
    if (block.isTextblock) return;
    const weights = new Map<number, number>();
    block.forEach((child) => {
      const found = homes.get(child) ?? [];
      if (found.length > COMMON) return;
      for (const b of found)
        weights.set(b, (weights.get(b) ?? 0) + child.nodeSize);
    });
    for (const [b, weight] of weights) {
      const from = before[b]!;
      if (
        isSection(block) ? isSameSection(from, block) : from.type === block.type
      )
        candidates.push({ before: b, after: a, weight });
    }
  });
  return heaviestChain(candidates);
}

/** Blocks that hold the same, and sections with the same id. */
function matchEqual(before: PMNode[], after: PMNode[]): Pair[] {
  const key = (block: PMNode) =>
    isSection(block)
      ? JSON.stringify([block.type.name, block.attrs.id])
      : nodeKey(block);
  const sizes = new Map<string, number>();
  for (const block of before)
    if (isSection(block)) sizes.set(key(block), block.nodeSize);
  const pairs = matchSame({
    before: before.length,
    after: after.length,
    same: (b, a) => isSameBlock(before[b]!, after[a]!),
    beforeKey: (b) => key(before[b]!),
    afterKey: (a) => key(after[a]!),
    weight: (found) => sizes.get(found) ?? found.length,
  });
  return keepFirst(pairs, before);
}

/**
 * Nothing tells which of several equal blocks in a row were removed. The
 * first ones are kept, because empty rows and items are filled from the top,
 * so those are the ones an author is most likely typing in.
 */
function keepFirst(pairs: readonly Pair[], before: PMNode[]): Pair[] {
  let [nextB, nextA] = [0, 0];
  return pairs.map(([b, a]) => {
    let kept = b;
    let removed = b - nextB - (a - nextA);
    const block = before[b]!;
    while (
      removed > 0 &&
      !isSection(block) &&
      isSameBlock(before[kept - 1]!, block)
    ) {
      kept--;
      removed--;
    }
    [nextB, nextA] = [kept + 1, a + 1];
    return [kept, a];
  });
}

/**
 * Pairs for blocks without a match. A single block is taken for the same
 * block rewritten, so that words typed in it at that moment are kept, and
 * with `inColumns` so are blocks that take each other's place. A block
 * without words becomes the next new one: words typed in it stay in the text.
 */
function matchRest(
  before: PMNode[],
  after: PMNode[],
  inColumns: boolean,
): Pair[] {
  const pairs: Pair[] = [];
  const inPlace = before.length === after.length;
  let next = 0;
  before.forEach((block, b) => {
    if (isSection(block)) return;
    const rewritten = inPlace && (before.length === 1 || inColumns);
    if (!rewritten && outline(block) !== "") return;
    let a = inPlace ? b : next;
    if (!inPlace) while (a < after.length && after[a]!.type !== block.type) a++;
    if (after[a]?.type !== block.type) return;
    pairs.push([b, a]);
    next = a + 1;
  });
  return pairs;
}

/**
 * Pairs each block that is still in the text, changed or not, with what it
 * is now, in order.
 */
export function matchBlocks(
  before: PMNode[],
  after: PMNode[],
  { inColumns = false } = {},
): Pair[] {
  const steps = [
    matchUntouched,
    matchParents,
    matchEqual,
    matchSimilar,
    (from: PMNode[], to: PMNode[]) => matchRest(from, to, inColumns),
  ];
  let pairs: Pair[] = [];
  for (const step of steps) {
    // Each step only matches what the ones before it left.
    const found = gapsBetween(pairs, before.length, after.length).flatMap(
      ({ beforeFrom, beforeTo, afterFrom, afterTo }): Pair[] =>
        beforeFrom === beforeTo || afterFrom === afterTo
          ? []
          : step(
              before.slice(beforeFrom, beforeTo),
              after.slice(afterFrom, afterTo),
            ).map(([b, a]) => [beforeFrom + b, afterFrom + a]),
    );
    pairs = [...pairs, ...found].sort(([a], [b]) => a - b);
  }
  return pairs;
}
