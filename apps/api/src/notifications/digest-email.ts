import type { OutgoingMessage } from "../mail/outbound-mail";
import { MAX_WORLD_NAME_LENGTH, safeName } from "../members/invite-email";

/** How much of what happened in a world one person is emailed about. */
export interface DigestCounts {
  /** Replies in threads they wrote in, after their first comment there. */
  replies: number;
  /** Other comments. */
  comments: number;
  /** Records shared with them. */
  revealed: number;
  changes: number;
  /** The people who made the changes. */
  changedBy: number;
}

export function isEmptyDigest(counts: DigestCounts): boolean {
  return (
    counts.replies + counts.comments + counts.revealed + counts.changes === 0
  );
}

/**
 * The email about what is new in a world. Plain text, with the world's
 * name, counts, and links: it never quotes text or names a record or a
 * person, because the reader's access may have changed by the time they
 * open it.
 */
export function digestEmail(digest: {
  to: string;
  worldName: string;
  counts: DigestCounts;
  worldUrl: string;
  settingsUrl: string;
  unsubscribeUrl: string;
  /** Takes the POST that a mail client's own unsubscribe button sends. */
  oneClickUnsubscribeUrl: string;
}): OutgoingMessage {
  const { counts } = digest;
  const world =
    safeName(digest.worldName, MAX_WORLD_NAME_LENGTH) ?? "one of your worlds";
  const lines = [
    counts.replies &&
      count(counts.replies, "reply", "replies", "in threads you wrote in"),
    counts.comments && count(counts.comments, "comment", "comments"),
    counts.revealed &&
      count(counts.revealed, "record", "records", "shared with you"),
    counts.changes &&
      `${count(counts.changes, "change", "changes")} by ${count(counts.changedBy, "person", "people")}`,
  ].filter((line): line is string => typeof line === "string");
  return {
    kind: "WORLD_DIGEST",
    periodKey: null,
    to: [digest.to],
    subject: `New in ${world} on Loreum`,
    text: [
      `New in ${world}:`,
      lines.map((line) => `- ${line}`).join("\n"),
      `Open the world: ${digest.worldUrl}`,
      "Loreum sends at most one of these an hour for each world, and only about what happened since you last opened it.",
      `Choose what you're emailed about: ${digest.settingsUrl}`,
      `Turn off emails about this world: ${digest.unsubscribeUrl}`,
    ].join("\n\n"),
    listUnsubscribeUrl: digest.oneClickUnsubscribeUrl,
  };
}

function count(n: number, one: string, many: string, rest = ""): string {
  return `${n} ${n === 1 ? one : many}${rest && ` ${rest}`}`;
}
