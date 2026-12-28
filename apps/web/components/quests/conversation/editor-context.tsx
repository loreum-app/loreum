"use client";

import { createContext, useContext, useSyncExternalStore } from "react";
import type {
  CreateStoryFactRequest,
  Quest,
  QuestEntityRef,
  StoryFact,
} from "@loreum/types";
import type { LinePlace } from "@/lib/quests/conversations-tree";
import type {
  ConversationEditor,
  EditorSnapshot,
  TypedText,
} from "@/lib/quests/conversations-editor";

/** A character who can speak, with how they talk. */
export type SpeakingCharacter = QuestEntityRef & {
  voiceNotes: string | null;
  /** The world's own type it belongs to; null for a Character. */
  customType: { name: string; slug: string } | null;
};

/** What the author is choosing a line for: a new jump, or an existing one. */
export type JumpPick =
  { kind: "new"; place: LinePlace } | { kind: "change"; jumpId: string };

/** What a line is being chosen for: a jump's target, or a reply's new place. */
export type LinePick = JumpPick | { kind: "move"; replyId: string };

export type ConversationView = "outline" | "flowchart";

export interface ConversationContextValue {
  projectSlug: string;
  editor: ConversationEditor;
  snapshot: EditorSnapshot;
  /** Nobody can edit here: a read-only world or a read-only member. */
  readOnly: boolean;
  quests: readonly Quest[];
  facts: readonly StoryFact[];
  /** Saves a new story fact and adds it to `facts`. */
  createFact: (request: CreateStoryFactRequest) => Promise<StoryFact>;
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
  /** Collapses or shows what is under a reply or in a section. */
  toggleCollapsed: (lineId: string) => void;

  pick: LinePick | null;
  startPick: (pick: LinePick) => void;
  finishPick: (lineId: string) => void;

  /** How the lines are laid out. */
  view: ConversationView;

  add: (kind: "LINE" | "REPLY" | "ENDING", place: LinePlace) => void;
  addCheck: (place: LinePlace) => void;
  /** Adds an empty section, and gives its name focus. */
  addSection: () => void;
  /** Adds a jump back to the replies the place belongs to. */
  goBackAt: (place: LinePlace) => void;
  /** Adds or changes a jump, to a line, a section, or a new section. */
  goTo: (jump: JumpPick, target: { lineId: string } | "new-section") => void;
  /** Moves a line and what follows it into a section of its own. */
  makeSection: (lineId: string) => void;
  /** Names the lines that are outside any section. */
  nameStart: (name: string) => void;
  /** Moves a reply, an alternative, or a section up or down. */
  move: (lineId: string, by: -1 | 1) => void;
  moveBeside: (
    lineId: string,
    besideId: string,
    side: "before" | "after",
  ) => void;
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
