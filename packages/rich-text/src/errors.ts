/** Why a text or a shared document could not be converted. */
export type RichTextErrorReason =
  /** It has more blocks, characters or nesting than can be converted safely. */
  | "too-complex"
  /**
   * The document doesn't fit the schema, or has two sections with one id.
   * Editors that merge their changes can cause both. repairSharedDocument
   * restores such a document.
   */
  | "damaged"
  /** The document has a kind of content that this release doesn't know. */
  | "unknown-content";

export class RichTextError extends Error {
  constructor(
    readonly reason: RichTextErrorReason,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "RichTextError";
  }
}
