import type { StoryFactPlace } from "@loreum/types";
import { Prisma } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";

/** Where conditions and outcomes are, and how a message names the place. */

const recordSelect = { select: { id: true, name: true, slug: true } };

/** The card, path, or line of a StoryFactUse. */
export const usePlaceSelect = {
  id: true,
  node: {
    select: {
      id: true,
      title: true,
      y: true,
      quest: recordSelect,
      conversation: { select: { name: true } },
    },
  },
  path: {
    select: {
      id: true,
      label: true,
      sortOrder: true,
      quest: recordSelect,
      from: { select: { y: true } },
    },
  },
  line: {
    select: {
      id: true,
      text: true,
      sortOrder: true,
      conversation: recordSelect,
    },
  },
} satisfies Prisma.StoryFactUseSelect;

type PlacedUse = Prisma.StoryFactUseGetPayload<{
  select: typeof usePlaceSelect;
}>;

/** Where a use is. The database gives each exactly one card, path, or line. */
export function placeOf({ node, path, line }: PlacedUse): StoryFactPlace {
  if (node) {
    const text = node.conversation?.name ?? node.title;
    return { kind: "quest", ...node.quest, part: { id: node.id, text } };
  }
  if (path) {
    return {
      kind: "quest",
      ...path.quest,
      part: { id: path.id, text: path.label },
    };
  }
  return {
    kind: "conversation",
    ...line!.conversation,
    part: { id: line!.id, text: line!.text },
  };
}

/** Quests before conversations, by name, and then as they are laid out. */
export function byPlace(a: PlacedUse, b: PlacedUse): number {
  const key = (use: PlacedUse): [number, string, number, number, string] => {
    const { kind, name } = placeOf(use);
    return [
      kind === "quest" ? 0 : 1,
      name,
      use.node?.y ?? use.path?.from.y ?? 0,
      (use.path ?? use.line)?.sortOrder ?? -1,
      use.id,
    ];
  };
  const [kindA, nameA, yA, orderA, idA] = key(a);
  const [kindB, nameB, yB, orderB, idB] = key(b);
  return (
    kindA - kindB ||
    nameA.localeCompare(nameB) ||
    yA - yB ||
    orderA - orderB ||
    idA.localeCompare(idB)
  );
}

/** "the quest "A" and the conversation "B"", with a count past a few. */
export function namedPlaces(uses: readonly PlacedUse[]): string {
  const names = [
    ...new Set(
      [...uses].sort(byPlace).map((use) => {
        const { kind, name } = placeOf(use);
        return `the ${kind} "${name}"`;
      }),
    ),
  ];
  const shown = names.length > 6 ? names.slice(0, 5) : names;
  const all =
    names.length > shown.length
      ? [...shown, `${names.length - shown.length} more`]
      : shown;
  return all.length === 1
    ? all[0]!
    : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`;
}

/** The quest or conversation whose cards, paths, or lines a request writes. */
export type UsesHolder = { questId: string } | { conversationId: string };

/** A card, path, or line as stored, or as a request sends it. */
export interface NamedPart {
  id?: string;
  /** Of a card. */
  title?: string;
  /** Of a path. */
  label?: string;
  /** Of a line. */
  text?: string;
  /** Only a path has one. */
  fromNodeId?: string;
}

/** "the line "Hello." of the conversation "Talk"", for a message. */
export async function namedPart(
  tx: Tx,
  holder: UsesHolder,
  sent: NamedPart,
): Promise<string> {
  const { id = "" } = sent;
  const named = (what: string, words: string, of: string) => {
    const line = words.replace(/\s+/g, " ").trim();
    const short = line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line;
    return short ? `the ${what} "${short}" of ${of}` : `a ${what} of ${of}`;
  };
  if ("conversationId" in holder) {
    const conversation = await tx.conversation.findUniqueOrThrow({
      where: { id: holder.conversationId },
      select: {
        name: true,
        lines: { where: { id }, select: { text: true } },
      },
    });
    return named(
      "line",
      sent.text ?? conversation.lines[0]?.text ?? "",
      `the conversation "${conversation.name}"`,
    );
  }
  const quest = await tx.quest.findUniqueOrThrow({
    where: { id: holder.questId },
    select: {
      name: true,
      nodes: {
        where: { id },
        select: { title: true, conversation: { select: { name: true } } },
      },
      paths: { where: { id }, select: { label: true } },
    },
  });
  const of = `the quest "${quest.name}"`;
  const [path] = quest.paths;
  if (path || sent.label !== undefined || sent.fromNodeId !== undefined) {
    return named("path", sent.label ?? path?.label ?? "", of);
  }
  const [node] = quest.nodes;
  return named(
    "card",
    node?.conversation?.name ?? sent.title ?? node?.title ?? "",
    of,
  );
}
