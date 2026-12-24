import { Injectable } from "@nestjs/common";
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

interface Linked {
  id: string;
  name: string;
  slug: string;
}

/** Looks for problems in a world's quests and conversations. Only reads. */
@Injectable()
export class StoryCheckService {
  constructor(private prisma: PrismaService) {}

  async check(projectId: string): Promise<StoryCheckResult> {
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
    const byName = [{ name: "asc" as const }, { id: "asc" as const }];
    const [questSizes, conversationSizes] = await Promise.all([
      this.prisma.quest.findMany({
        where: { projectId },
        orderBy: byName,
        select: { id: true, _count: { select: { nodes: true, paths: true } } },
      }),
      this.prisma.conversation.findMany({
        where: { projectId },
        orderBy: byName,
        select: { id: true, _count: { select: { lines: true } } },
      }),
    ]);
    let left: number = STORY_CHECK_LIMITS.parts;
    const fits = (parts: number) => {
      left -= parts + 1;
      return left >= 0;
    };
    const conversationIds = conversationSizes
      .filter(({ _count }) => fits(_count.lines))
      .map(({ id }) => id);
    const questIds = questSizes
      .filter(({ _count }) => fits(_count.nodes + _count.paths))
      .map(({ id }) => id);

    const conversations = await this.prisma.conversation.findMany({
      where: { id: { in: conversationIds } },
      orderBy: byName,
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
            text: true,
            goesToId: true,
            outcome: true,
            factUses: factUsesSelect,
          },
        },
      },
    });
    const quests = await this.prisma.quest.findMany({
      where: { id: { in: questIds } },
      orderBy: byName,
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
    return {
      conversations: conversations.map(({ lines, ...conversation }) => ({
        ...conversation,
        lines: lines.map(({ factUses, ...line }) => ({
          ...line,
          conditions: conditionsOf(factUses),
          outcomes: outcomesOf(factUses),
        })),
      })),
      quests: quests.map(({ nodes, paths, ...quest }) => ({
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
      })),
      complete:
        conversationIds.length === conversationSizes.length &&
        questIds.length === questSizes.length,
    };
  }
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
