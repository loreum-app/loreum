import { createElement } from "react";
import { createLucideIcon, MessageSquare, type LucideIcon } from "lucide-react";
import type { QuestNodeKind } from "@loreum/types";

/** Two paths leaving one point: the Quests section, and a choice. */
export const QuestIcon = createLucideIcon("quest", [
  [
    "path",
    {
      d: "M4 12h6M10 12l6-6h4M10 12l6 6h4M17 3l3 3-3 3M17 15l3 3-3 3",
      key: "paths",
    },
  ],
]);

const StepIcon = createLucideIcon("quest-step", [
  ["path", { d: "M5 4h14v16H5zM9 9h6M9 13h6", key: "page" }],
]);

const EndingIcon = createLucideIcon("quest-ending", [
  ["path", { d: "M5 21V4M5 4h13l-3 4 3 4H5", key: "flag" }],
]);

/** What each kind of card is called, with its icon, in toolbar order. */
export const CARD_KINDS: {
  kind: QuestNodeKind;
  label: string;
  icon: LucideIcon;
}[] = [
  { kind: "STEP", label: "Step", icon: StepIcon },
  { kind: "CHOICE", label: "Choice", icon: QuestIcon },
  { kind: "CONVERSATION", label: "Conversation", icon: MessageSquare },
  { kind: "ENDING", label: "Ending", icon: EndingIcon },
];

export function cardKind(kind: QuestNodeKind) {
  return CARD_KINDS.find((entry) => entry.kind === kind)!;
}

/** The icon of a kind of card, beside text that names the card. */
export function CardIcon({ kind }: { kind: QuestNodeKind }) {
  return createElement(cardKind(kind).icon, { "aria-hidden": true });
}
