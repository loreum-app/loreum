import { NARRATOR, PLAYER, type ScriptSheetOptions } from "@loreum/types";
import type { Prisma } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import { exportedText, plainLinks } from "../projects/export/plain-text";
import { inReadingOrder } from "../quests/line-rules";
import { inWorld } from "../quests/linked-records";
import {
  loadPrefixes,
  type ProjectPrefixes,
} from "../references/reference-index";
import { factUsesSelect, usesView } from "../story-facts/fact-uses";

/*
 * The texts of a world's quests and conversations that a player reads or
 * hears, with what was last recorded or sent to translators beside them.
 */

export interface StorySource {
  source: "QUEST" | "CONVERSATION";
  id: string;
  name: string;
  /** Names of the quests it belongs to: itself, or those that use it. */
  quests: string[];
}

export interface StoryText {
  /** Its id in a sheet. */
  id: string;
  /** Where the game data export has it. */
  table: "Quests" | "QuestSteps" | "QuestPaths" | "ConversationLines";
  rowId: string;
  column: string;
  /** What it is, in words. */
  kind: string;
  /** A character's id, NARRATOR, PLAYER, or "" for a text nobody says. */
  speakerKey: string;
  text: string;
  direction: string;
  /** The conditions of a line or option, in words. */
  conditions: string[];
  /** The neighbouring lines, shortened. */
  before: string;
  after: string;
}

/** A text's stored row: its last mark and its translation. */
export type StoredText = Omit<Prisma.ScriptTextGetPayload<object>, "trackId">;

export interface StoryTexts {
  source: StorySource;
  /** The track's id, if anything was marked or translated. */
  trackId: string | null;
  /** In the order they are read, each with its row. */
  texts: (StoryText & { stored: StoredText | null })[];
  /** Rows whose text is gone, or for a speaker's script, said by another. */
  removed: RemovedText[];
}

export interface RemovedText {
  stored: StoredText;
  /** Someone else says the line now, and their script still needs the row. */
  isSaidByAnother: boolean;
}

export interface Speaker {
  id: string;
  name: string;
  secret: boolean;
  /** How the character speaks, for authors. */
  voiceNotes: string;
}

const SOURCES_AT_ONCE = 10;
const EXCERPT_LENGTH = 200;

/** The start of a line, on one line, for the cells that give context. */
function excerpt(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > EXCERPT_LENGTH
    ? `${line.slice(0, EXCERPT_LENGTH)}…`
    : line;
}

/** Everyone who says a line, by name. */
export async function loadSpeakers(
  tx: Tx,
  projectId: string,
): Promise<Map<string, Speaker>> {
  const prefixes = await loadPrefixes(tx, projectId);
  const rows = await tx.entity.findMany({
    where: { projectId, conversationLines: { some: { projectId } } },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: {
      id: true,
      name: true,
      secret: true,
      textSections: true,
      character: { select: { voiceNotes: true } },
    },
  });
  return new Map(
    rows.map(({ id, name, secret, textSections, character }) => [
      id,
      {
        id,
        name,
        secret,
        voiceNotes: exportedText(
          character?.voiceNotes,
          textSections,
          true,
          prefixes,
        ),
      },
    ]),
  );
}

/** The quests and conversations, each quest before those it uses. */
export async function loadSources(
  tx: Tx,
  projectId: string,
): Promise<StorySource[]> {
  const byName = [{ name: "asc" as const }, { id: "asc" as const }];
  const quests = await tx.quest.findMany({
    where: { projectId },
    orderBy: byName,
    select: {
      id: true,
      name: true,
      nodes: {
        where: { conversationId: { not: null } },
        orderBy: [{ y: "asc" }, { x: "asc" }, { id: "asc" }],
        select: { conversationId: true },
      },
    },
  });
  const conversations = new Map(
    (
      await tx.conversation.findMany({
        where: { projectId },
        orderBy: byName,
        select: { id: true, name: true },
      })
    ).map((row) => [
      row.id,
      { source: "CONVERSATION", ...row, quests: [] } as StorySource,
    ]),
  );
  const inOrder = new Set<StorySource>();
  for (const { id, name, nodes } of quests) {
    inOrder.add({ source: "QUEST", id, name, quests: [name] });
    for (const { conversationId } of nodes) {
      const conversation = conversations.get(conversationId!);
      if (!conversation) continue;
      if (!conversation.quests.includes(name)) conversation.quests.push(name);
      inOrder.add(conversation);
    }
  }
  return [
    ...inOrder,
    ...[...conversations.values()].filter((c) => !inOrder.has(c)),
  ];
}

export interface ReadOptions extends ScriptSheetOptions {
  sources: readonly StorySource[];
  /** How a speaker is named in the neighbouring lines. */
  nameOf?: (speakerKey: string) => string;
  /**
   * Called with the ids of the tracks about to be read, before their texts
   * are, so that a writer can lock them.
   */
  beforeTracks?: (trackIds: string[]) => Promise<void>;
}

/**
 * The texts that the options cover, a quest or conversation at a time, and
 * last the tracks of those that were deleted. Without a language the texts
 * are the spoken ones, compared with what was recorded.
 */
export async function* readStoryTexts(
  tx: Tx,
  projectId: string,
  options: ReadOptions,
): AsyncGenerator<StoryTexts> {
  const { language = "", speaker, quest, conversation, beforeTracks } = options;
  const prefixes = await loadPrefixes(tx, projectId);
  // Of a line that changed hands, the first speaker's script says that it was
  // removed. A translation doesn't depend on who speaks.
  const wentToAnother = (row: StoryTexts["texts"][number]) =>
    !language && !covers(row) && row.stored !== null && covers(row.stored);
  const covers = (row: { speakerKey: string }) =>
    speaker === undefined || row.speakerKey === speaker;
  const goneFrom = (rows: readonly StoredText[]) =>
    rows.filter(covers).map((stored) => ({ stored, isSaidByAnother: false }));
  const used = new Set(
    quest === undefined
      ? []
      : (
          await tx.questNode.findMany({
            where: { projectId, questId: quest, conversationId: { not: null } },
            select: { conversationId: true },
          })
        ).map((row) => row.conversationId!),
  );
  const sources = options.sources.filter(
    ({ id, source }) =>
      (language !== "" || source === "CONVERSATION") &&
      (quest === undefined || id === quest || used.has(id)) &&
      (conversation === undefined || id === conversation),
  );
  const tracksOf = async (where: Prisma.ScriptTrackWhereInput) => {
    const found = { projectId, language, ...where };
    if (beforeTracks) {
      const rows = await tx.scriptTrack.findMany({
        where: found,
        orderBy: { id: "asc" },
        select: { id: true },
      });
      await beforeTracks(rows.map(({ id }) => id));
    }
    return tx.scriptTrack.findMany({
      where: found,
      orderBy: [{ name: "asc" }, { id: "asc" }],
      include: { texts: { orderBy: { textId: "asc" } } },
    });
  };

  for (let start = 0; start < sources.length; start += SOURCES_AT_ONCE) {
    const batch = sources.slice(start, start + SOURCES_AT_ONCE);
    const ids = batch.map(({ id }) => id);
    const tracks = new Map(
      (await tracksOf({ sourceId: { in: ids } })).map((track) => [
        track.sourceId,
        track,
      ]),
    );
    const texts = new Map([
      ...(language ? await questTexts(tx, projectId, ids, prefixes) : []),
      ...(await conversationTexts(tx, projectId, ids, prefixes, options)),
    ]);
    for (const source of batch) {
      const track = tracks.get(source.id);
      const stored = new Map(track?.texts.map((row) => [row.textId, row]));
      const current = (texts.get(source.id) ?? []).map((text) => {
        const row = stored.get(text.id) ?? null;
        stored.delete(text.id);
        return { ...text, stored: row };
      });
      yield {
        source,
        trackId: track?.id ?? null,
        texts: current.filter(covers),
        removed: [
          ...current.filter(wentToAnother).map((text) => ({
            stored: text.stored!,
            isSaidByAnother: true,
          })),
          ...goneFrom([...stored.values()]),
        ],
      };
    }
  }

  if (quest !== undefined || conversation !== undefined) return;
  const gone = await tracksOf({
    sourceId: { notIn: options.sources.map(({ id }) => id) },
  });
  for (const { id, source, sourceId, name, texts } of gone) {
    yield {
      source: {
        source,
        id: sourceId,
        name,
        quests: source === "QUEST" ? [name] : [],
      },
      trackId: id,
      texts: [],
      removed: goneFrom(texts),
    };
  }
}

/** What the texts of each kind of step are called in the sheet. */
const NODE_TITLES = {
  STEP: "Step title",
  CHOICE: "Choice title",
  ENDING: "Ending title",
};
const NODE_DESCRIPTIONS = {
  STEP: "Step description",
  CHOICE: "Choice description",
  CONVERSATION: "Conversation description",
  ENDING: "Ending description",
};

const NOT_SPOKEN = {
  speakerKey: "",
  direction: "",
  conditions: [],
  before: "",
  after: "",
} satisfies Partial<StoryText>;

async function questTexts(
  tx: Tx,
  projectId: string,
  ids: readonly string[],
  prefixes: ProjectPrefixes,
): Promise<[string, StoryText[]][]> {
  const quests = await tx.quest.findMany({
    where: { projectId, id: { in: [...ids] } },
    select: {
      id: true,
      name: true,
      summary: true,
      reward: true,
      nodes: {
        orderBy: [{ y: "asc" }, { x: "asc" }, { id: "asc" }],
        select: {
          id: true,
          kind: true,
          title: true,
          description: true,
          pathsOut: {
            orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
            select: { id: true, label: true, factUses: factUsesSelect },
          },
        },
      },
    },
  });
  return quests.map(({ id, name, summary, reward, nodes }) => {
    const text = (
      table: StoryText["table"],
      rowId: string,
      column: string,
      kind: string,
      value: string | null,
      conditions: string[] = [],
    ): StoryText => ({
      ...NOT_SPOKEN,
      id: `${rowId}_${column}`,
      table,
      rowId,
      column,
      kind,
      text: plainLinks(value, prefixes),
      conditions,
    });
    return [
      id,
      [
        // The export writes a quest's name as it is.
        {
          ...text("Quests", id, "DisplayName", "Quest name", null),
          text: name,
        },
        text("Quests", id, "Summary", "Quest summary", summary),
        text("Quests", id, "Reward", "Quest reward", reward),
        ...nodes.flatMap((node) => [
          ...(node.kind === "CONVERSATION"
            ? []
            : [
                {
                  ...text(
                    "QuestSteps",
                    node.id,
                    "DisplayName",
                    NODE_TITLES[node.kind],
                    null,
                  ),
                  text: node.title,
                },
              ]),
          text(
            "QuestSteps",
            node.id,
            "Description",
            NODE_DESCRIPTIONS[node.kind],
            node.description,
          ),
          ...(node.kind === "CHOICE"
            ? node.pathsOut.map((path) =>
                text(
                  "QuestPaths",
                  path.id,
                  "Label",
                  "Option",
                  path.label,
                  usesView(path.factUses).onlyIf,
                ),
              )
            : []),
        ]),
      ].filter(isWritten),
    ];
  });
}

const isWritten = ({ text }: { text: string }) => text.trim() !== "";

async function conversationTexts(
  tx: Tx,
  projectId: string,
  ids: readonly string[],
  prefixes: ProjectPrefixes,
  { nameOf = () => "" }: Pick<ReadOptions, "nameOf">,
): Promise<[string, StoryText[]][]> {
  const conversations = await tx.conversation.findMany({
    where: { projectId, id: { in: [...ids] } },
    select: {
      id: true,
      lines: {
        include: {
          factUses: factUsesSelect,
          speaker: { select: { id: true, projectId: true } },
        },
      },
    },
  });
  return conversations.map((conversation) => {
    const lines = inReadingOrder(conversation.lines).map((line) => ({
      ...line,
      text: plainLinks(line.text, prefixes),
      speakerKey:
        line.kind === "REPLY"
          ? PLAYER
          : (inWorld(projectId, line.speaker)?.id ?? NARRATOR),
    }));
    type Line = (typeof lines)[number];
    const byId = new Map(lines.map((line) => [line.id, line]));
    const next = new Map<string, Line[]>();
    for (const line of lines) {
      if (line.parentId === null) continue;
      next.set(line.parentId, [...(next.get(line.parentId) ?? []), line]);
    }

    const words = (line: Line | undefined): string => {
      if (!line) return "";
      const text = excerpt(line.text);
      switch (line.kind) {
        case "LINE":
        case "REPLY":
          return `${nameOf(line.speakerKey)}: ${text}`;
        case "ENDING":
          return `Ending: ${text}`;
        case "SECTION":
          return `Section: ${text}`;
        case "CHECK":
          return `Check: ${[text, line.difficulty].filter(Boolean).join(" ")}`;
        case "JUMP": {
          const target = byId.get(line.goesToId ?? "");
          return target && target.kind !== "JUMP"
            ? `Goes to: ${words(target)}`
            : "";
        }
      }
    };
    // A check is where the player rolls, so the line above it is what the
    // actor hears.
    const before = (line: Line): string => {
      const parent = byId.get(line.parentId ?? "");
      if (!parent) return "";
      const result = line.outcome === "PASS" ? "passed" : "failed";
      return parent.kind === "CHECK"
        ? [before(parent), `${words(parent)}, ${result}`]
            .filter(Boolean)
            .join("\n")
        : words(parent);
    };
    return [
      conversation.id,
      lines
        .filter((line) => line.kind === "LINE" || line.kind === "REPLY")
        .map((line): StoryText => ({
          id: line.id,
          table: "ConversationLines",
          rowId: line.id,
          column: "Text",
          kind: line.kind === "REPLY" ? "Reply" : "Line",
          speakerKey: line.speakerKey,
          text: line.text,
          direction: plainLinks(line.direction, prefixes),
          conditions: usesView(line.factUses).onlyIf,
          before: before(line),
          after: (next.get(line.id) ?? [])
            .map(words)
            .filter(Boolean)
            .join("\n"),
        }))
        .filter(isWritten),
    ];
  });
}

/** How a text compares with what was last marked, in words; "" for no change. */
export function changeOf(
  text: Pick<StoryText, "text" | "speakerKey" | "direction">,
  stored: StoredText | null,
  { recording }: { recording: boolean },
): string {
  if (!stored) return "New";
  const changed = [
    ...(stored.sentText === text.text ? [] : ["text"]),
    ...(recording && stored.speakerKey !== text.speakerKey ? ["speaker"] : []),
    ...(recording && stored.direction !== text.direction ? ["direction"] : []),
  ];
  return changed.length ? `Changed ${changed.join(", ")}` : "";
}
