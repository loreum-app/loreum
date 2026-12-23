/** Limits the API enforces and the editors respect. */
export const SECTION_LIMITS = {
  /** Most secret sections in one record, across its fields. */
  sections: 100,
  /** Most listed in one save: those the record has, and those it deletes. */
  listed: 200,
  bodyLength: 100_000,
} as const;

/**
 * A secret section of a record's text, as an author saves it. The text holds
 * the section's marker, a line of its own: `<!-- loreum:section <id> -->`.
 */
export interface SecretSectionInput {
  /** Made by the client, in the form of CLIENT_ID_PATTERN. */
  id: string;
  /** The field whose text holds the marker, such as "description". */
  field: string;
  /** Markdown. It can't hold the marker of another section. */
  body: string;
}

/** A secret section as an author reads it. Other readers never get these. */
export interface SecretSection extends SecretSectionInput {
  /** How many grants show the section to someone. */
  grantCount: number;
}
