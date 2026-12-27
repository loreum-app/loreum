import type {
  Ending,
  SetAside,
  SharedTextState,
} from "@/lib/co-editing/shared-text";

/* What the co-editor says, in one place. */

/** How the text stands. A problem is also read out by screen readers. */
export interface Status {
  text: string;
  problem: boolean;
}

const problem = (text: string): Status => ({ text, problem: true });
const quiet = (text: string): Status => ({ text, problem: false });

const BUSY = "Loreum is busy right now.";

/** Says whether the person's words are saved, once the text is open. */
export function statusOf(state: SharedTextState): Status {
  const { connection, kept, mode, status, hasUnsavedChanges } = state;
  const reads = mode === "read";
  const goOn = kept
    ? "Keep writing: your changes are kept in this browser and saved when you reconnect."
    : "Your browser can't keep a copy of your changes, so leave this page open until you reconnect.";
  switch (connection) {
    case "offline":
      return problem(reads ? "You are offline." : `You are offline. ${goOn}`);
    case "unreachable":
      return problem(
        reads ? "Can't reach Loreum." : `Can't reach Loreum. ${goOn}`,
      );
    case "busy":
      return problem(reads ? BUSY : `${BUSY} ${goOn}`);
    case "limited":
      return problem(
        reads
          ? "This page sent too much at once. It reconnects in a moment."
          : `This page sent too much at once, and reconnects in a moment. ${goOn}`,
      );
    case "full":
      return problem(
        `Too many people are in this text now. You come back in when someone leaves.${reads ? "" : ` ${goOn}`}`,
      );
    case "connecting":
    case "restarting":
      return quiet(
        hasUnsavedChanges && kept
          ? "Reconnecting... Your changes are kept in this browser."
          : "Reconnecting...",
      );
  }
  if (reads) return quiet("You can read this text, but not change it.");
  switch (status.kind) {
    case "unsaved":
      return problem(
        status.earlier
          ? `This text already had changes that are not saved yet. ${status.message}`
          : `Not saved yet. ${status.message}`,
      );
    case "late":
      return problem(
        kept
          ? "Your last changes are not saved yet. They are kept in this browser, and Loreum keeps trying."
          : "Your last changes are not saved yet. Leave this page open while Loreum keeps trying.",
      );
    case "saving":
      return quiet("Saving...");
    case "saved":
      return quiet("Saved");
    case "none":
      return quiet("");
  }
}

/** Why the text isn't shown yet, while it opens. */
export function openingMessage({ connection }: SharedTextState): Status {
  switch (connection) {
    case "offline":
      return problem("You are offline. The text opens when you reconnect.");
    case "unreachable":
      return problem("Can't reach Loreum. Trying again...");
    case "busy":
      return problem(`${BUSY} Trying again in a moment...`);
    case "limited":
      return problem(
        "Too many texts are open, or too much was sent at once. Trying again in a moment...",
      );
    case "full":
      return problem(
        "Too many people are in this text now. It opens when someone leaves.",
      );
    default:
      return quiet("Opening the text...");
  }
}

/** Why the text can't be written here any more. */
export const ENDINGS: Record<Ending, string> = {
  access:
    "You can't edit this text any more. Your access to this world changed, or the world was deleted.",
  gone: "This text can't be edited any more, because its record was deleted.",
  "signed-out": "You are signed out. Sign in again to go on writing.",
  "other-account":
    "Someone signed out or signed in with another account in this browser. Reload the page to go on.",
  reload:
    "Loreum was updated while this page was open. Reload the page to go on writing.",
  "too-complex":
    "This text is too complex to be edited together: it has very many paragraphs, list items, or table cells, or lists and quotes deep inside one another. You can go on in its form, where you save it yourself.",
  "turned-off":
    "Live editing was turned off. You can go on in the text's form, where you save it yourself.",
};

/** Copies of secret sections, and ones that came back after a removal. */
export function unsharedMessage(count: number): string {
  return count === 1
    ? "Nobody but the authors can read one of the secret sections in this text until an author shares it. It is a copy, or it came back after it was removed."
    : `Nobody but the authors can read ${count} of the secret sections in this text until an author shares them. Each is a copy, or came back after it was removed.`;
}

/** Why these words are shown to be copied. */
export function setAsideMessage({ reason, kept }: SetAside): string {
  if (reason === "removed")
    return "Someone else's change removed words that you had just typed. Here they are, so you can copy what you need. Nothing else keeps them, so copy them before you leave this page.";
  // The next opening of the text brings these back by itself.
  if (kept && reason === "signed-out")
    return "Your last changes are not saved yet. This browser keeps them, and Loreum saves them when you sign in and open this text again.";
  if (kept && reason === "reload")
    return "Your last changes are not saved yet. This browser keeps them, and Loreum saves them when you reload the page and open this text again.";
  return [
    WHY_SET_ASIDE[reason],
    "This is the text as you had it, so you can copy what you need.",
    kept
      ? "This browser keeps it until you dismiss it or sign out."
      : "Nothing else keeps it, so copy it before you leave this page.",
  ].join(" ");
}

const NOT_SAVED = "Your last changes were not saved.";

const WHY_SET_ASIDE: Record<Exclude<SetAside["reason"], "removed">, string> = {
  earlier: "You typed here earlier, and your last changes were never saved.",
  "started-again": "The text was opened again without your last changes.",
  "too-large": "The text grew too large, so your last changes were not saved.",
  "not-accepted":
    "Loreum could not accept your last changes, so they were not saved.",
  "read-only":
    "This text became read-only before your last changes were saved.",
  access: NOT_SAVED,
  gone: NOT_SAVED,
  "signed-out": NOT_SAVED,
  reload: NOT_SAVED,
  "too-complex": NOT_SAVED,
  "turned-off": NOT_SAVED,
};
