/** A source of choices that always makes the same ones for the same seed. */
export interface Random {
  /** A number from 0 up to, but not including, 1. */
  next(): number;
  pick<T>(list: readonly T[]): T;
}

/** A 32-bit hash of a text (FNV-1a), so similar seeds start far apart. */
export function hashOf(text: string): number {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    value = Math.imul(value ^ text.charCodeAt(i), 0x01000193);
  }
  return value >>> 0;
}

/** Choices from the mulberry32 generator, started from a text seed. */
export function seededRandom(seed: string): Random {
  let state = hashOf(seed);
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    pick: (list) => {
      if (list.length === 0) throw new Error("Nothing to pick from");
      return list[Math.floor(next() * list.length)]!;
    },
  };
}

const SEED_LENGTH = 5;
export const SEED_PATTERN = /^[0-9a-z]{1,8}$/;

/** A short seed for an address. `random` gives numbers from 0 up to 1. */
export function newSeed(random: () => number): string {
  return Math.floor(random() * 36 ** SEED_LENGTH)
    .toString(36)
    .padStart(SEED_LENGTH, "0");
}
