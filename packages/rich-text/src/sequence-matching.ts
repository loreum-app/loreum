/*
 * Matching two versions of a list, such as the blocks of a text before and
 * after a change. The cost stays near linear for long lists: where many items
 * are unmatched, the result may match fewer items than possible, never wrong
 * ones.
 */

/** The positions of one item in both lists. */
export type Pair = [before: number, after: number];

export interface Candidate {
  before: number;
  after: number;
  /** How much is kept by matching the two; more is better. */
  weight: number;
}

/**
 * The candidates with the greatest total weight that are in the same order in
 * both lists, with each item at most once.
 */
export function heaviestChain(candidates: readonly Candidate[]): Pair[] {
  const sorted = [...candidates].sort(
    (a, b) => a.before - b.before || b.after - a.after,
  );
  const afters = [...new Set(sorted.map(({ after }) => after))].sort(
    (a, b) => a - b,
  );
  const rank = new Map(afters.map((after, i) => [after, i + 1]));
  // A Fenwick tree of the heaviest chain that ends at or before each rank.
  const tree = new Int32Array(afters.length + 1).fill(-1);
  const totals: number[] = [];
  const previous: number[] = [];
  let last = -1;
  sorted.forEach(({ after, weight }, i) => {
    let best = -1;
    for (let r = rank.get(after)! - 1; r > 0; r -= r & -r) {
      const chain = tree[r]!;
      if (chain !== -1 && (best === -1 || totals[chain]! > totals[best]!))
        best = chain;
    }
    totals[i] = weight + (best === -1 ? 0 : totals[best]!);
    previous[i] = best;
    for (let r = rank.get(after)!; r < tree.length; r += r & -r) {
      if (tree[r] === -1 || totals[tree[r]!]! < totals[i]!) tree[r] = i;
    }
    if (last === -1 || totals[last]! < totals[i]!) last = i;
  });
  const chain: Pair[] = [];
  for (let i = last; i !== -1; i = previous[i]!)
    chain.push([sorted[i]!.before, sorted[i]!.after]);
  return chain.reverse();
}

export interface Lists {
  before: number;
  after: number;
  same: (before: number, after: number) => boolean;
  /** Items that are the same have equal keys. */
  beforeKey: (index: number) => string;
  afterKey: (index: number) => string;
  /** How much matching two items with this key keeps. */
  weight?: (key: string) => number;
}

/** Up to this many comparisons, every way to match a stretch is considered. */
const EXHAUSTIVE = 4096;
/** Stretches between matches are searched again, at most this deep. */
const MAX_DEPTH = 12;

/** Pairs of the same items, in the order of both lists. */
export function matchSame(lists: Lists): Pair[] {
  const { same, weight = () => 1 } = lists;
  const beforeKey = remembered(lists.beforeKey);
  const afterKey = remembered(lists.afterKey);
  const pairs: Pair[] = [];

  const search = (
    b0: number,
    b1: number,
    a0: number,
    a1: number,
    depth = 0,
  ) => {
    while (b0 < b1 && a0 < a1 && same(b0, a0)) pairs.push([b0++, a0++]);
    const tail: Pair[] = [];
    while (b0 < b1 && a0 < a1 && same(b1 - 1, a1 - 1)) tail.push([--b1, --a1]);
    if (b0 < b1 && a0 < a1 && depth < MAX_DEPTH) {
      const exhaustive = (b1 - b0) * (a1 - a0) <= EXHAUSTIVE;
      const places = new Map<string, { before: number[]; after: number[] }>();
      for (let b = b0; b < b1; b++) {
        const key = beforeKey(b);
        const found = places.get(key);
        if (found) found.before.push(b);
        else places.set(key, { before: [b], after: [] });
      }
      for (let a = a0; a < a1; a++) places.get(afterKey(a))?.after.push(a);
      const shared = [...places].filter(([, { after }]) => after.length > 0);
      // Items that are equally often in both lists are the surest matches.
      const sure = shared.filter(
        ([, { before, after }]) => before.length === after.length,
      );
      const candidates: Candidate[] = [];
      for (const [key, { before, after }] of exhaustive || !sure.length
        ? shared
        : sure) {
        const value = weight(key);
        const add = (b: number, a: number) => {
          if (same(b, a))
            candidates.push({ before: b, after: a, weight: value });
        };
        if (exhaustive)
          for (const b of before) for (const a of after) add(b, a);
        else before.forEach((b, i) => i < after.length && add(b, after[i]!));
      }
      let [b, a] = [b0, a0];
      for (const [nextB, nextA] of heaviestChain(candidates)) {
        if (!exhaustive) search(b, nextB, a, nextA, depth + 1);
        pairs.push([nextB, nextA]);
        [b, a] = [nextB + 1, nextA + 1];
      }
      if (!exhaustive && a > a0) search(b, b1, a, a1, depth + 1);
    }
    pairs.push(...tail.reverse());
  };
  search(0, lists.before, 0, lists.after);
  return pairs;
}

function remembered(key: (index: number) => string) {
  const keys = new Map<number, string>();
  return (index: number) => {
    let value = keys.get(index);
    if (value === undefined) keys.set(index, (value = key(index)));
    return value;
  };
}

export interface Gap {
  beforeFrom: number;
  beforeTo: number;
  afterFrom: number;
  afterTo: number;
}

/** The stretches between matched items, in order, leaving out empty ones. */
export function gapsBetween(
  pairs: readonly Pair[],
  before: number,
  after: number,
): Gap[] {
  const gaps: Gap[] = [];
  let [b, a] = [0, 0];
  for (const [nextB, nextA] of [...pairs, [before, after] as Pair]) {
    if (nextB > b || nextA > a)
      gaps.push({
        beforeFrom: b,
        beforeTo: nextB,
        afterFrom: a,
        afterTo: nextA,
      });
    [b, a] = [nextB + 1, nextA + 1];
  }
  return gaps;
}
