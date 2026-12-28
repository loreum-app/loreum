import { ConflictException, Injectable } from "@nestjs/common";
import {
  checkStory,
  STORY_CHECK_LIMITS,
  type CheckedConversation,
  type CheckedQuest,
  type StoryCheck,
  type StoryPlace,
} from "@loreum/references";
import type { StoryCheckResult, StoryProblem } from "@loreum/types";
import { setImmediate } from "node:timers/promises";
import { PrismaService } from "../prisma/prisma.service";
import { conditionsOf, factUsesSelect, outcomesOf } from "./fact-uses";

/** How long the check may run before other requests get a turn. */
const TURN_MS = 20;

/**
 * The most cards, paths, and lines one query reads. Prisma names each of them
 * in a parameter to find its conditions, and a query can have 32,767.
 */
const PARTS_AT_ONCE = 2_500;

/**
 * How much of a line's text is read. A problem quotes less of it, and a line
 * can hold a whole speech.
 */
const TEXT_START = 400;

const BY_NAME = [{ name: "asc" as const }, { id: "asc" as const }];

interface Linked {
  id: string;
  name: string;
  slug: string;
}

/** Looks for problems in a world's quests and conversations. Only reads. */
@Injectable()
export class StoryCheckService {
  /**
   * The worlds being checked now. Each process keeps its own list, so while a
   * deploy switches releases a world can be checked once on each.
   */
  private readonly running = new Set<string>();

  constructor(private prisma: PrismaService) {}

  /** Refuses with 409 while another check of the same world runs. */
  async check(projectId: string): Promise<StoryCheckResult> {
    if (this.running.has(projectId)) {
      throw new ConflictException(
        "This world's story is being checked already. Try again in a moment.",
      );
    }
    this.running.add(projectId);
    try {
      return await this.run(projectId);
    } finally {
      this.running.delete(projectId);
    }
  }

  private async run(projectId: string): Promise<StoryCheckResult> {
    const { quests, conversations, complete } = await this.load(projectId);
    const { findings, cutShort } = await inTurns(
      checkStory({ quests, conversations, complete }),
    );
    const placeOf = placesIn(quests, conversations);
    return {
      problems: findings.map(({ place, ...finding }) => ({
        ...finding,
        place: placeOf(place),
      })),
      questCount: quests.length,
      conversationCount: conversations.length,
      cutShort: cutShort === "findings" ? "problems" : cutShort,
    };
  }

  /** The world's quests and conversations, up to the most a check reads. */
  private async load(projectId: string): Promise<{
    quests: (CheckedQuest & Linked)[];
    conversations: (CheckedConversation & Linked)[];
    complete: boolean;
  }> {
    const [questSizes, conversationSizes, uses] = await Promise.all([
      this.prisma.quest.findMany({
        where: { projectId },
        orderBy: BY_NAME,
        select: { id: true, _count: { select: { nodes: true, paths: true } } },
      }),
      this.prisma.conversation.findMany({
        where: { projectId },
        orderBy: BY_NAME,
        select: { id: true, _count: { select: { lines: true } } },
      }),
      this.usesByOwner(projectId),
    ]);
    let partsLeft: number = STORY_CHECK_LIMITS.parts;
    let usesLeft: number = STORY_CHECK_LIMITS.uses;
    const fits = (id: string, parts: number) => {
      partsLeft -= parts + 1;
      usesLeft -= uses.get(id) ?? 0;
      return partsLeft >= 0 && usesLeft >= 0;
    };
    const readable = conversationSizes
      .map(({ id, _count }) => ({ id, parts: _count.lines }))
      .filter(({ id, parts }) => fits(id, parts));
    const readableQuests = questSizes
      .map(({ id, _count }) => ({ id, parts: _count.nodes + _count.paths }))
      .filter(({ id, parts }) => fits(id, parts));

    const conversations: (CheckedConversation & Linked)[] = [];
    for (const ids of batches(readable)) {
      conversations.push(...(await this.conversations(ids)));
    }
    const quests: (CheckedQuest & Linked)[] = [];
    for (const ids of batches(readableQuests)) {
      quests.push(...(await this.quests(ids)));
    }
    return {
      conversations,
      quests,
      complete:
        readable.length === conversationSizes.length &&
        readableQuests.length === questSizes.length,
    };
  }

  private async conversations(
    ids: string[],
  ): Promise<(CheckedConversation & Linked)[]> {
    const [rows, texts] = await Promise.all([
      this.prisma.conversation.findMany({
        where: { id: { in: ids } },
        orderBy: BY_NAME,
        select: {
          id: true,
          name: true,
          slug: true,
          lines: {
            orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
            select: {
              id: true,
              parentId: true,
              sortOrder: true,
              kind: true,
              goesToId: true,
              outcome: true,
              factUses: factUsesSelect,
            },
          },
        },
      }),
      this.prisma.$queryRaw<{ id: string; text: string }[]>`
        SELECT "id", left(ltrim("text", E' \\t\\r\\n'), ${TEXT_START}::int) AS "text"
        FROM "conversation_lines"
        WHERE "conversationId" = ANY(${ids}::text[])
      `,
    ]);
    const textOf = new Map(texts.map(({ id, text }) => [id, text]));
    return rows.map(({ lines, ...conversation }) => ({
      ...conversation,
      lines: lines.map(({ factUses, ...line }) => ({
        ...line,
        // A line added between the two reads has no text yet.
        text: textOf.get(line.id) ?? "",
        conditions: conditionsOf(factUses),
        outcomes: outcomesOf(factUses),
      })),
    }));
  }

  private async quests(ids: string[]): Promise<(CheckedQuest & Linked)[]> {
    const rows = await this.prisma.quest.findMany({
      where: { id: { in: ids } },
      orderBy: BY_NAME,
      select: {
        id: true,
        name: true,
        slug: true,
        nodes: {
          select: {
            id: true,
            kind: true,
            title: true,
            x: true,
            y: true,
            conversation: { select: { id: true } },
            factUses: factUsesSelect,
          },
        },
        paths: {
          orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
          select: {
            id: true,
            fromNodeId: true,
            toNodeId: true,
            label: true,
            sortOrder: true,
            endingLineId: true,
            factUses: factUsesSelect,
          },
        },
      },
    });
    return rows.map(({ nodes, paths, ...quest }) => ({
      ...quest,
      nodes: nodes.map(({ factUses, ...node }) => ({
        ...node,
        outcomes: outcomesOf(factUses),
      })),
      paths: paths.map(({ factUses, ...path }) => ({
        ...path,
        conditions: conditionsOf(factUses),
        outcomes: outcomesOf(factUses),
      })),
    }));
  }

  /** How many conditions and outcomes each quest and conversation has. */
  private async usesByOwner(projectId: string): Promise<Map<string, number>> {
    const rows = await this.prisma.$queryRaw<{ id: string; uses: number }[]>`
      SELECT coalesce(l."conversationId", n."questId", p."questId") AS "id",
             count(*)::int AS "uses"
      FROM "story_fact_uses" u
      LEFT JOIN "conversation_lines" l ON l."id" = u."lineId"
      LEFT JOIN "quest_nodes" n ON n."id" = u."nodeId"
      LEFT JOIN "quest_paths" p ON p."id" = u."pathId"
      WHERE u."projectId" = ${projectId}
      GROUP BY 1
    `;
    return new Map(rows.map(({ id, uses }) => [id, uses]));
  }
}

/** The ids in their order, in groups of at most PARTS_AT_ONCE parts. */
function batches(rows: readonly { id: string; parts: number }[]): string[][] {
  const groups: string[][] = [];
  let parts = Infinity;
  for (const row of rows) {
    parts += row.parts + 1;
    if (parts > PARTS_AT_ONCE) {
      groups.push([]);
      parts = row.parts + 1;
    }
    groups.at(-1)!.push(row.id);
  }
  return groups;
}

/** Gives each place the name and address that a link to it needs. */
function placesIn(
  quests: readonly Linked[],
  conversations: readonly Linked[],
): (place: StoryPlace) => StoryProblem["place"] {
  const linkTo = (rows: readonly Linked[]) => {
    const byId = new Map(
      rows.map(({ id, name, slug }) => [id, { id, name, slug }]),
    );
    return (id: string) => byId.get(id)!;
  };
  const quest = linkTo(quests);
  const conversation = linkTo(conversations);
  return (place) => {
    switch (place.kind) {
      case "card":
      case "path":
        return {
          kind: "quest",
          ...quest(place.questId),
          nodeId: place.nodeId,
          pathId: place.kind === "path" ? place.pathId : null,
        };
      case "line":
        return {
          kind: "conversation",
          ...conversation(place.conversationId),
          lineId: place.lineId,
        };
      case "fact":
        return { kind: "fact", id: place.factId, name: place.name };
    }
  };
}

/** Runs a check a little at a time, so other requests are answered between. */
async function inTurns(
  check: Generator<void, StoryCheck>,
): Promise<StoryCheck> {
  let turnEnds = performance.now() + TURN_MS;
  for (;;) {
    const step = check.next();
    if (step.done) return step.value;
    if (performance.now() < turnEnds) continue;
    await setImmediate();
    turnEnds = performance.now() + TURN_MS;
  }
}
