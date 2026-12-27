import type { CollabPerson } from "@loreum/types";
import { personColor } from "./person-color";
import "./co-editing.css";

/*
 * Where the others are in the text. The server writes each person's `user`
 * (CollabAwarenessState), and the color comes from their id, because the
 * extension removes a color it doesn't know.
 */

type Person = Partial<Pick<CollabPerson, "userId" | "name">>;

/** Someone's caret, with their name above it. */
export function renderCaret(user: Person, ownUserId: string): HTMLElement {
  const caret = document.createElement("span");
  caret.className = "co-editing-caret";
  // The list of people says who is here; a name inside the words would be
  // read out as part of them.
  caret.setAttribute("aria-hidden", "true");
  const name = document.createElement("span");
  name.className = "co-editing-caret-name";
  name.textContent =
    user.userId === ownUserId ? "You, in another window" : (user.name ?? "");
  caret.append(name);
  // Until the server's name arrives, the caret has no owner to show.
  if (!user.userId) caret.hidden = true;
  else caret.style.setProperty("--person", personColor(user.userId));
  return caret;
}

/** The attributes of the words someone has selected. */
export function selectionAttributes(user: Person): Record<string, string> {
  if (!user.userId) return {};
  return {
    class: "co-editing-selection",
    style: `--person: ${personColor(user.userId)}`,
  };
}
