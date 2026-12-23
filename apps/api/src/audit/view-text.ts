import { createHash } from "node:crypto";

/** A [[link]], with its target and its optional shown text. */
export const LINK = /\[\[([^\]|]+)(\|[^\]]*)?\]\]/g;

/** The most of a line's text an excerpt shows, in characters. */
const EXCERPT_LENGTH = 100;

export function digestOf(value: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(value))
    .digest("base64url")
    .slice(0, 16);
}

/**
 * A long text as a history view stores it: a digest of the text without its
 * link targets, followed by those targets. The history can tell that the text
 * changed, and an undo by a player can still tell a text in which a rename
 * only rewrote links from one that was edited (see isLinkRewrite in
 * audit-ledger.service.ts).
 */
export function textDigest(text: string): string {
  if (!text) return "";
  const targets = [...text.matchAll(LINK)].map((link) => `[[${link[1]}]]`);
  const withoutTargets = text.replace(
    LINK,
    (_link, _target, shown: string = "") => `[[@${shown}]]`,
  );
  return digestOf(withoutTargets) + targets.join("");
}

/**
 * The start of a text, to name it in the history. A link is kept whole and
 * counts as one character, so a rename that rewrites links never moves the
 * cut.
 */
export function excerptOf(text: string): string {
  let room = EXCERPT_LENGTH;
  let end = 0;
  // A cut between the two halves of a character would store invalid text.
  const cutAt = (index: number) =>
    `${text.slice(0, index).replace(/[\uD800-\uDBFF]$/, "")}…`;
  for (const link of text.matchAll(LINK)) {
    const before = link.index - end;
    if (before >= room) return cutAt(end + room);
    room -= before + 1;
    end = link.index + link[0].length;
  }
  return text.length - end > room ? cutAt(end + room) : text;
}
