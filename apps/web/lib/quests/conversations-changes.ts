import {
  QUEST_LIMITS,
  type Conversation,
  type ConversationLineChange,
  type ConversationLineInput,
  type UpdateConversationRequest,
} from "@loreum/types";
import {
  DETAILS_ROW,
  isIdList,
  isInputList,
  isObject,
  rewriteDetails,
  rewriteInputs,
  type ChangeRows,
} from "./change-rows";
import { applyLineChange, type LineLookups } from "./conversations-tree";
import { factInputs } from "./story-facts";

/** One edit to a conversation, saved with one request as one history entry. */
export type ConversationChange =
  ConversationLineChange | { details: UpdateConversationRequest };

/** The conversation as it is once a change saves. */
export function applyConversationChange(
  conversation: Conversation,
  change: ConversationChange,
  lookups: LineLookups,
): Conversation {
  if ("details" in change) return { ...conversation, ...change.details };
  return {
    ...conversation,
    lines: applyLineChange(conversation.lines, change, lookups),
  };
}

/** How a conversation's changes are made of lines and its own fields. */
export const CONVERSATION_ROWS: ChangeRows<Conversation, ConversationChange> = {
  rewrite: (change, onInput, keepsDeletion) => {
    if ("details" in change) {
      const details = rewriteDetails(change.details, onInput);
      return details && { details };
    }
    const lines = rewriteInputs(change.lines, onInput);
    const deleteLineIds = change.deleteLineIds?.filter(keepsDeletion);
    if (lines.length === 0 && !deleteLineIds?.length) return null;
    return {
      ...(lines.length > 0 && { lines }),
      ...(deleteLineIds?.length && { deleteLineIds }),
    };
  },
  // Only a new line has a kind.
  creates: (input) => "kind" in input,
  savedRow: (conversation, id) => {
    if (id === DETAILS_ROW) return conversation;
    const line = conversation.lines.find((other) => other.id === id);
    return (
      line && {
        ...line,
        speakerId: line.speaker?.id,
        conditions: factInputs(line.conditions),
        outcomes: factInputs(line.outcomes),
      }
    );
  },
  refersTo: (input) => {
    const { parentId, goesToId } = input as ConversationLineInput;
    return [parentId, goesToId];
  },
  // The API clears a moved line's outcome unless the move names it.
  goesWith: { outcome: "parentId" },
};

/** The text an author typed in a change, to show while it isn't saved. */
export function typedInConversation(change: ConversationChange): string[] {
  const texts =
    "details" in change
      ? [change.details.name, change.details.notes]
      : (change.lines ?? []).flatMap((line) => [
          line.text,
          line.direction,
          line.difficulty,
        ]);
  return texts.filter((text) => !!text) as string[];
}

/** Why a change can't be made: it would pass a limit the API enforces. */
export function pastLineLimit(
  before: Conversation,
  after: Conversation,
): string | null {
  return after.lines.length > QUEST_LIMITS.lines &&
    after.lines.length > before.lines.length
    ? `A conversation holds at most ${QUEST_LIMITS.lines.toLocaleString("en-US")} lines.`
    : null;
}

/** Whether a stored draft's change has the structure of a line change. */
export function isLineChange(value: unknown): value is ConversationLineChange {
  if (!isObject(value)) return false;
  const { lines = [], deleteLineIds = [] } = value;
  return isInputList(lines) && isIdList(deleteLineIds);
}
