import type { TemplateCustomType, TemplateField } from "./types";

/** The types Loreum can add to any world, in the order the app lists them. */
export const READY_MADE_TYPES = [
  "species",
  "culture",
  "language",
  "magic_system",
  "spell",
  "technology",
] as const;
export type ReadyMadeType = (typeof READY_MADE_TYPES)[number];

/**
 * The character field that links a character to their species. While it is
 * set, it takes the place of the text in Character.species.
 */
export const SPECIES_FIELD_KEY = "species";

/** How many characters one request can link to species records. */
export const MAX_LINKED_SPECIES = 200;

/** A field as a ready-made type defines it; links can name another one. */
export type ReadyMadeField = Omit<TemplateField, "refersTo"> & {
  refersTo?: "LOCATION" | { readyMade: ReadyMadeType };
};

export interface ReadyMadeDefinition extends Omit<
  TemplateCustomType,
  "key" | "fields" | "showSheetOnWiki" | "actsAsCharacter" | "readyMade"
> {
  key: ReadyMadeType;
  fields: ReadyMadeField[];
  /** The link that characters get with the type. */
  characterField?: { key: string; label: string };
  /** Slugs of an author's own type that adding this one uses. */
  sameAs: string[];
}

/** A ready-made type as one world can add it. */
export interface ReadyMadeTypeOption {
  key: ReadyMadeType;
  name: string;
  description: string;
  icon: string;
  color: string;
  /** The labels of its fields. */
  fields: string[];
  /** The world's type that is this one already. */
  added: { name: string; slug: string } | null;
  /** The world's own type that adding this one would use. */
  uses: { name: string; slug: string } | null;
}

/** Body of GET /projects/:slug/ready-made-types. */
export interface ReadyMadeTypesResponse {
  types: ReadyMadeTypeOption[];
  /** Characters whose species is only text. */
  speciesAsText: {
    characters: number;
    /** The words, each once; at most 20 of them. */
    names: string[];
    /** Characters whose words can't become a record, and aren't counted above. */
    skipped: number;
  };
}

/** Body of POST /projects/:slug/ready-made-types. */
export interface AddReadyMadeTypesRequest {
  types: ReadyMadeType[];
  /** Turns the species written on characters into records and links them. */
  linkSpecies?: boolean;
}

export interface AddReadyMadeTypesResponse {
  /** The world's types for the ones asked for, in the order of the request. */
  types: { key: ReadyMadeType; id: string; name: string; slug: string }[];
  linkedCharacters: number;
  /** Characters whose species is still text and can be linked next. */
  remainingCharacters: number;
  /** Characters whose species stays text, since it can't become a record. */
  skippedCharacters: number;
  /** Undoes everything the request did. */
  historyEntryId: string | null;
}
