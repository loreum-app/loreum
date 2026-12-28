import type { Random } from "./random";

/** One choice above the result, such as the setting. */
export interface GeneratorOption {
  key: string;
  label: string;
  /** The first is the default. */
  choices: readonly { value: string; label: string }[];
}

export interface PartContext {
  random: Random;
  /** The chosen value of each option. */
  options: Readonly<Record<string, string>>;
  /** What the part this one follows was made of; see GeneratorPart.follows. */
  followed: Readonly<Record<string, string>>;
}

/** What a part says, and what a part that follows it needs to know. */
export interface PartText {
  text: string;
  /** The pattern the text was made from, when it was one of a list. */
  line?: string;
  facts?: Readonly<Record<string, string>>;
}

/** One line of a result, which can be generated again on its own. */
export interface GeneratorPart {
  /** Names the part's seed in the address, so it can't change later. */
  key: string;
  label: string;
  /** Saved in the record's Secrets field, which players never see. */
  secret?: boolean;
  /**
   * An earlier or later part this one is worded from, as a quest's title is
   * from its goal. Changing that part changes this one too.
   */
  follows?: string;
  write(context: PartContext): PartText;
}

/** The kinds of record a result can be added to a world as. */
export type RecordTarget =
  "CHARACTER" | "LOCATION" | "ORGANIZATION" | "ITEM" | "QUEST" | "LORE";

export interface Generator {
  /** The last part of the page's address. */
  slug: string;
  /** "Character generator" */
  title: string;
  /** "character", for buttons: "New character". */
  noun: string;
  /** Under the title on the page, and on the list of generators. */
  lede: string;
  /** For search engines. */
  metaTitle: string;
  metaDescription: string;
  options: readonly GeneratorOption[];
  /** The first is the result's name, unless `nameList` is set. */
  parts: readonly GeneratorPart[];
  /** Each part is a name of its own, and one is added to a world at a time. */
  nameList?: boolean;
  /** What a result can be saved as; the first is suggested. */
  targets: readonly RecordTarget[];
  /** Ways to use a result, shown below it. */
  uses: readonly { title: string; text: string }[];
}
