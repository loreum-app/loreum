import { sectionMarker } from "../sections/section-text";
import type { PrismaService } from "../prisma/prisma.service";
import {
  reindexSources,
  type SourceModel,
} from "../references/reference-index";

/**
 * Adds `count` records of every kind whose text can hold links, each linking
 * to `name` in every text it has, and the links' index rows. Every second
 * article and event links only in its secret section, and one player knows
 * each section. A world can have one such set.
 *
 * The rows are written directly, because a test with many records would
 * spend most of its time on the requests.
 */
export async function recordsLinkingTo(
  prisma: PrismaService,
  projectId: string,
  name: string,
  count: number,
): Promise<void> {
  const numbers = Array.from({ length: count }, (_, i) =>
    String(i).padStart(5, "0"),
  );
  const each = <T>(row: (n: string) => T): T[] => numbers.map(row);
  const link = `[[${name}]]`;
  const inSection = (n: string) => Number(n) % 2 === 1;
  const own = (n: string, text: string) =>
    inSection(n) ? "Nobody is named here." : text;

  await prisma.entity.createMany({
    data: each((n) => ({
      id: `person${n}`,
      projectId,
      type: "CHARACTER" as const,
      name: `Person ${n}`,
      slug: `person-${n}`,
      summary: `A friend of ${link}.`,
      description: `Met ${link}.\n\n${sectionMarker(`ofperson${n}`)}`,
      backstory: `Grew up with [[character:${name}|someone]].`,
      notes: `Ask ${link}.`,
      secrets: `Owes ${link} money.`,
    })),
  });
  await prisma.character.createMany({
    data: each((n) => ({
      entityId: `person${n}`,
      voiceNotes: `Sounds like ${link}.`,
    })),
  });
  await prisma.loreArticle.createMany({
    data: each((n) => ({
      id: `article${n}`,
      projectId,
      title: `Article ${n}`,
      slug: `article-${n}`,
      content: `${own(n, `About ${link}.`)}\n\n${sectionMarker(`ofarticle${n}`)}`,
      infobox: [
        { label: "Place", value: "The coast" },
        { label: "Founder", value: own(n, link) },
      ],
    })),
  });
  await prisma.timelineEvent.createMany({
    data: each((n) => ({
      id: `event${n}`,
      projectId,
      name: `Event ${n}`,
      date: "0100-01-01",
      sortOrder: Number(n),
      description: `${own(n, `${link} arrives.`)}\n\n${sectionMarker(`ofevent${n}`)}`,
    })),
  });
  const section = { projectId, body: `${link} did it.` };
  await prisma.textSection.createMany({
    data: each((n) => [
      {
        ...section,
        id: `ofperson${n}`,
        field: "description",
        entityId: `person${n}`,
      },
      {
        ...section,
        id: `ofarticle${n}`,
        field: "content",
        loreArticleId: `article${n}`,
      },
      {
        ...section,
        id: `ofevent${n}`,
        field: "description",
        timelineEventId: `event${n}`,
      },
    ]).flat(),
  });
  const player = await prisma.worldMember.create({
    data: {
      id: "aplayer",
      project: { connect: { id: projectId } },
      role: "PLAYER",
      user: {
        create: {
          email: "linking-player@example.com",
          username: "linking-player",
          name: "Oren",
        },
      },
    },
  });
  await prisma.knowledgeGrant.createMany({
    data: each((n) =>
      ["ofperson", "ofarticle", "ofevent"].map((of) => ({
        id: `told${of}${n}`,
        projectId,
        audience: "MEMBER" as const,
        memberId: player.id,
        sectionId: `${of}${n}`,
      })),
    ).flat(),
  });

  await prisma.plotline.createMany({
    data: each((n) => ({
      id: `plotline${n}`,
      projectId,
      name: `Plotline ${n}`,
      slug: `plotline-${n}`,
      description: `${link} falls.`,
      thematicStatement: `What ${link} wants.`,
    })),
  });
  await prisma.plotPoint.createMany({
    data: each((n) => ({
      id: `plotpoint${n}`,
      projectId,
      plotlineId: `plotline${n}`,
      sequenceNumber: 1,
      title: "It begins",
      description: `${link} leaves.`,
    })),
  });
  await prisma.work.createMany({
    data: each((n) => ({
      id: `work${n}`,
      projectId,
      title: `Work ${n}`,
      slug: `work-${n}`,
      chronologicalOrder: Number(n),
      releaseOrder: Number(n),
      synopsis: `The story of ${link}.`,
    })),
  });
  await prisma.chapter.createMany({
    data: each((n) => ({
      id: `chapter${n}`,
      projectId,
      workId: `work${n}`,
      title: "One",
      sequenceNumber: 1,
      notes: `More ${link}.`,
    })),
  });
  await prisma.scene.createMany({
    data: each((n) => ({
      id: `scene${n}`,
      projectId,
      chapterId: `chapter${n}`,
      sequenceNumber: 1,
      description: `${link} waits.`,
      content: `"Go," said ${link}. ${link} went.`,
      styleNotes: `Slow, for ${link}.`,
    })),
  });
  await prisma.quest.createMany({
    data: each((n) => ({
      id: `quest${n}`,
      projectId,
      name: `Quest ${n}`,
      slug: `quest-${n}`,
      summary: `Find ${link}.`,
      notes: `${link} hides.`,
    })),
  });
  await prisma.questNode.createMany({
    data: each((n) =>
      ["a", "b"].map((card) => ({
        id: `card${card}${n}`,
        projectId,
        questId: `quest${n}`,
        kind: "STEP" as const,
        x: 0,
        y: 0,
        description: card === "a" ? `Talk to ${link}.` : "Go home.",
      })),
    ).flat(),
  });
  await prisma.conversation.createMany({
    data: each((n) => ({
      id: `conversation${n}`,
      projectId,
      name: `Conversation ${n}`,
      slug: `conversation-${n}`,
      notes: `${link} listens.`,
    })),
  });
  await prisma.conversationLine.createMany({
    data: each((n) =>
      ["a", "b"].map((line) => ({
        id: `line${line}${n}`,
        projectId,
        conversationId: `conversation${n}`,
        kind: "LINE" as const,
        text: line === "a" ? `Seen ${link}?` : "No.",
      })),
    ).flat(),
  });

  const sources: Record<SourceModel, string> = {
    Entity: "person",
    LoreArticle: "article",
    TimelineEvent: "event",
    Plotline: "plotline",
    PlotPoint: "plotpoint",
    Work: "work",
    Chapter: "chapter",
    Scene: "scene",
    Quest: "quest",
    Conversation: "conversation",
  };
  for (const [model, id] of Object.entries(sources)) {
    await reindexSources(
      prisma,
      projectId,
      model as SourceModel,
      each((n) => `${id}${n}`),
    );
  }
}
