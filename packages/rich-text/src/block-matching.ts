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
 * Which block of a changed text is which block of the text before. Blocks are
 * matched by what they hold, and secret sections by their id alone, so what
 * is known about one section is never applied to another.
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
/** In a longer stretch, a word in more blocks than this says nothing. */
const COMMON_WORD = 4;

/** Pairs of changed blocks that share the most of their text. */
function matchSimilar(before: PMNode[], after: PMNode[]): Pair[] {
  const words = new Map<PMNode, Words>();
  const known = (block: PMNode) => {
    let found = words.get(block);
    if (!found) words.set(block, (found = wordsOf(block)));
    return found;
  };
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
      else if (found.length <= COMMON_WORD) found.push(a);
    }
  });
  before.forEach((block, b) => {
    const votes = new Map<number, number>();
    for (const word of known(block).counts.keys()) {
      const found = places.get(word) ?? [];
      if (found.length > COMMON_WORD) continue;
      for (const a of found) votes.set(a, (votes.get(a) ?? 0) + word.length);
    }
    [...votes]
      .sort(([, x], [, y]) => y - x)
      .slice(0, COMMON_WORD)
      .forEach(([a]) => compare(b, a));
  });
  return heaviestChain(candidates);
}

/**
 * Pairs each block that is still in the text, changed or not, with what it
 * is now, in order. A single block between two matched ones is taken for the
 * same block rewritten, so that words typed in it at that moment are kept.
 * With `inColumns`, blocks that take each other's place are too.
 */
export function matchBlocks(
  before: PMNode[],
  after: PMNode[],
  { inColumns = false } = {},
): Pair[] {
  const key = (block: PMNode) =>
    isSection(block)
      ? JSON.stringify([block.type.name, block.attrs.id])
      : nodeKey(block);
  const sizes = new Map<string, number>();
  for (const block of before)
    if (isSection(block)) sizes.set(key(block), block.nodeSize);
  const pairs: Pair[] = [];
  const same = matchSame({
    before: before.length,
    after: after.length,
    same: (b, a) => isSameBlock(before[b]!, after[a]!),
    beforeKey: (b) => key(before[b]!),
    afterKey: (a) => key(after[a]!),
    weight: (found) => sizes.get(found) ?? found.length,
  });
  pairs.push(...same);

  const inPlace = (b: number, a: number) => {
    const [from, to] = [before[b]!, after[a]!];
    if (from.type === to.type && !isSection(from)) pairs.push([b, a]);
  };
  for (const gap of gapsBetween(same, before.length, after.length)) {
    const from = before.slice(gap.beforeFrom, gap.beforeTo);
    const to = after.slice(gap.afterFrom, gap.afterTo);
    if (!from.length || !to.length) continue;
    const similar = from.length * to.length > 1 ? matchSimilar(from, to) : [];
    for (const [b, a] of similar)
      pairs.push([gap.beforeFrom + b, gap.afterFrom + a]);
    for (const rest of gapsBetween(similar, from.length, to.length)) {
      const count = rest.beforeTo - rest.beforeFrom;
      if (count !== rest.afterTo - rest.afterFrom) continue;
      if (count !== 1 && !inColumns) continue;
      for (let i = 0; i < count; i++)
        inPlace(
          gap.beforeFrom + rest.beforeFrom + i,
          gap.afterFrom + rest.afterFrom + i,
        );
    }
  }
  return pairs.sort(([a], [b]) => a - b);
}
