"use client";

import { createContext, useContext, useSyncExternalStore } from "react";
import type { Quest, QuestEntityRef, QuestPhrase } from "@loreum/types";
import type { LinePlace } from "@/lib/quests/conversations-tree";
import type {
  ConversationEditor,
  EditorSnapshot,
  TypedText,
} from "@/lib/quests/conversations-editor";

/** A character who can speak, with how they talk. */
export type SpeakingCharacter = QuestEntityRef & { voiceNotes: string | null };

/** What the author is choosing a line for: a new jump, or an existing one. */
export type JumpPick =
  { kind: "new"; place: LinePlace } | { kind: "change"; jumpId: string };

export interface ConversationContextValue {
  projectSlug: string;
  editor: ConversationEditor;
  snapshot: EditorSnapshot;
  /** Nobody can edit here: a read-only world or a read-only member. */
  readOnly: boolean;
  quests: readonly Quest[];
  phrases: readonly QuestPhrase[];
  characters: readonly SpeakingCharacter[];
  createCharacter: (
    name: string,
    onCreated: (characterId: string) => void,
  ) => void;

  selectedId: string | null;
  /** Bumped to move focus into the selected line's text. */
  focusRequest: number;
  /** Selects a line, showing it if a reply above it is collapsed. */
  select: (lineId: string | null, options?: { focus?: boolean }) => void;
  /** The side panel is a sheet here, opened with openDetails. */
  detailsInSheet: boolean;
  openDetails: () => void;

  collapsed: ReadonlySet<string>;
  toggleCollapsed: (replyId: string) => void;

  pick: JumpPick | null;
  startPick: (pick: JumpPick) => void;
  finishPick: (lineId: string) => void;

  add: (kind: "LINE" | "REPLY" | "ENDING", place: LinePlace) => void;
  /** Moves a reply or an opening line up or down among its siblings. */
  move: (lineId: string, by: -1 | 1) => void;
  /** Deletes a line, after asking when more than it goes. */
  requestDelete: (lineId: string) => void;
}

const ConversationContext = createContext<ConversationContextValue | null>(
  null,
);

export const ConversationProvider = ConversationContext.Provider;

export function useConversation(): ConversationContextValue {
  const value = useContext(ConversationContext);
  if (!value) {
    throw new Error("useConversation needs a ConversationProvider");
  }
  return value;
}

/** Text being typed into a line; only that line's fields render again. */
export function useTypedText(
  editor: ConversationEditor,
  lineId: string,
): TypedText | null {
  const read = () => {
    const typing = editor.getTyping();
    return typing?.lineId === lineId ? typing : null;
  };
  return useSyncExternalStore(editor.subscribe, read, read);
}
