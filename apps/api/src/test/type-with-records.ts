import { sectionMarker } from "../sections/section-text";
import type { PrismaService } from "../prisma/prisma.service";

/**
 * Adds a custom type with `count` records to a world, and gives every record
 * one of each kind of row that deleting it removes, and each kind of link
 * that deleting it clears, such as a line it speaks. Returns the type's slug
 * and id. A world can have one such type.
 *
 * The rows are written directly, because a test with many records would
 * spend most of its time on the requests.
 */
export async function typeWithRecords(
  prisma: PrismaService,
  projectId: string,
  count: number,
): Promise<{ id: string; slug: string }> {
  const numbers = Array.from({ length: count }, (_, i) =>
    String(i).padStart(5, "0"),
  );
  const each = <T>(row: (n: string) => T): T[] => numbers.map(row);
  const creature = (n: string) => `creature-${n}`;
  const pack = "thepack";

  const player = await prisma.worldMember.create({
    data: {
      id: "aplayer",
      project: { connect: { id: projectId } },
      role: "PLAYER",
      user: {
        create: {
          email: "large-type-player@example.com",
          username: "large-type-player",
          name: "Mira",
        },
      },
    },
  });
  const type = await prisma.itemType.create({
    data: {
      projectId,
      name: "Creatures",
      slug: "creatures",
      actsAsCharacter: true,
    },
  });
  await prisma.entity.create({
    data: {
      id: pack,
      projectId,
      type: "ORGANIZATION",
      name: "The Pack",
      slug: "the-pack",
      organization: { create: {} },
    },
  });
  await prisma.entity.createMany({
    data: each((n) => ({
      id: creature(n),
      projectId,
      type: "ITEM" as const,
      name: `Creature ${n}`,
      slug: creature(n),
      summary: "It hunts along the coast with [[The Pack]].",
      description: `Few have seen it.\n\n${sectionMarker(`section${n}`)}`,
      secrets: "It fears [[organization:The Pack]].",
    })),
  });
  await prisma.item.createMany({
    data: each((n) => ({
      entityId: creature(n),
      itemTypeId: type.id,
      fields: { teeth: Number(n) },
    })),
  });

  // What belongs to the record.
  await prisma.tag.create({ data: { id: "atag", projectId, name: "Wild" } });
  await prisma.entityTag.createMany({
    data: each((n) => ({ projectId, entityId: creature(n), tagId: "atag" })),
  });
  await prisma.image.create({
    data: {
      id: "animage",
      projectId,
      storageKey: `large-type/${projectId}.png`,
      contentType: "image/png",
      byteSize: 1,
      width: 1,
      height: 1,
    },
  });
  await prisma.entityImage.createMany({
    data: each((n) => ({
      projectId,
      entityId: creature(n),
      imageId: "animage",
      position: 0,
    })),
  });
  const event = { id: "anevent", name: "The Hunt", date: "100" };
  await prisma.timelineEvent.create({
    data: { ...event, projectId, dateValue: 100, sortOrder: 0 },
  });
  await prisma.entityName.createMany({
    data: each((n) => ({
      id: `name${n}`,
      entityId: creature(n),
      name: `Beast ${n}`,
      slug: `beast-${n}`,
      position: 0,
      startEventId: event.id,
    })),
  });
  await prisma.entityStatus.createMany({
    data: each((n) => ({
      id: `status${n}`,
      entityId: creature(n),
      status: "Hunted",
      position: 0,
      eventId: event.id,
    })),
  });
  await prisma.textSection.createMany({
    data: each((n) => ({
      id: `section${n}`,
      projectId,
      entityId: creature(n),
      field: "description",
      body: "It guards [[The Pack]].",
    })),
  });
  await prisma.entityFormerSlug.createMany({
    data: each((n) => ({
      id: `former${n}`,
      projectId,
      entityId: creature(n),
      slug: `old-creature-${n}`,
    })),
  });

  // Rows of other records that go with it.
  await prisma.relationship.createMany({
    data: each((n) => [
      {
        id: `friend${n}`,
        projectId,
        sourceEntityId: creature(n),
        targetEntityId: creature(numbers[(Number(n) + 1) % count]!),
        label: "Hunts with",
      },
      {
        id: `member${n}`,
        projectId,
        sourceEntityId: creature(n),
        targetEntityId: pack,
        label: "Member",
        kind: "membership" as const,
      },
    ]).flat(),
  });
  await prisma.timelineEventEntity.createMany({
    data: each((n) => ({
      projectId,
      timelineEventId: event.id,
      entityId: creature(n),
    })),
  });
  await prisma.loreArticle.create({
    data: {
      id: "anarticle",
      projectId,
      title: "Beasts",
      slug: "beasts",
      content: "They hunt.",
    },
  });
  await prisma.loreArticleEntity.createMany({
    data: each((n) => ({
      projectId,
      loreArticleId: "anarticle",
      entityId: creature(n),
    })),
  });
  await prisma.plotline.create({
    data: {
      id: "aplotline",
      projectId,
      name: "The Chase",
      slug: "the-chase",
      plotPoints: {
        create: { id: "aplotpoint", sequenceNumber: 1, title: "It begins" },
      },
    },
  });
  await prisma.plotPointEntity.createMany({
    data: each((n) => ({
      projectId,
      plotPointId: "aplotpoint",
      entityId: creature(n),
    })),
  });
  await prisma.work.create({
    data: {
      id: "awork",
      projectId,
      title: "Salt",
      slug: "salt",
      chronologicalOrder: 1,
      releaseOrder: 1,
      chapters: {
        create: {
          id: "achapter",
          title: "One",
          sequenceNumber: 1,
          scenes: { create: { id: "ascene", sequenceNumber: 1 } },
        },
      },
    },
  });
  await prisma.sceneCharacter.createMany({
    data: each((n) => ({
      projectId,
      sceneId: "ascene",
      entityId: creature(n),
    })),
  });
  await prisma.map.create({
    data: {
      id: "amap",
      projectId,
      name: "Coast",
      slug: "coast",
      width: 9,
      height: 9,
    },
  });
  await prisma.mapPlacement.createMany({
    data: [pack, ...each(creature)].map((entityId) => ({
      projectId,
      mapId: "amap",
      entityId,
      x: 0.5,
      y: 0.5,
    })),
  });
  await prisma.mapRoute.createMany({
    data: each((n) => ({
      id: `route${n}`,
      mapId: "amap",
      fromEntityId: creature(n),
      toEntityId: pack,
      waypoints: [],
    })),
  });

  // Links to it that a delete clears.
  await prisma.mapRegion.createMany({
    data: each((n) => ({
      id: `region${n}`,
      projectId,
      mapId: "amap",
      name: `Lair ${n}`,
      color: "#aa3344",
      entityId: creature(n),
    })),
  });
  await prisma.conversation.create({
    data: { id: "aconversation", projectId, name: "Howls", slug: "howls" },
  });
  await prisma.conversationLine.createMany({
    data: each((n) => ({
      id: `line${n}`,
      projectId,
      conversationId: "aconversation",
      kind: "LINE" as const,
      text: "It howls.",
      speakerId: creature(n),
    })),
  });
  await prisma.quest.createMany({
    data: each((n) => ({
      id: `quest${n}`,
      projectId,
      name: `Hunt ${n}`,
      slug: `hunt-${n}`,
      giverId: creature(n),
    })),
  });
  await prisma.questNode.create({
    data: {
      id: "acard",
      projectId,
      questId: `quest${numbers[0]}`,
      kind: "STEP",
      x: 0,
      y: 0,
    },
  });
  await prisma.questNodeCharacter.createMany({
    data: each((n) => ({ projectId, nodeId: "acard", entityId: creature(n) })),
  });

  // What the player was told about it, and what it was told itself.
  const told = { projectId, audience: "MEMBER" as const, memberId: player.id };
  await prisma.knowledgeGrant.createMany({
    data: each((n) => [
      { id: `told${n}`, ...told, entityId: creature(n) },
      { id: `toldname${n}`, ...told, entityNameId: `name${n}` },
      { id: `toldstatus${n}`, ...told, entityStatusId: `status${n}` },
      { id: `toldpart${n}`, ...told, sectionId: `section${n}` },
      { id: `toldfriend${n}`, ...told, relationshipId: `friend${n}` },
      {
        id: `knows${n}`,
        projectId,
        audience: "CHARACTER" as const,
        characterId: creature(n),
        loreArticleId: "anarticle",
      },
      {
        id: `knowsnext${n}`,
        projectId,
        audience: "CHARACTER" as const,
        characterId: creature(n),
        entityId: creature(numbers[(Number(n) + 1) % count]!),
      },
    ]).flat(),
  });
  return { id: type.id, slug: type.slug };
}

/**
 * What storedRows gives once the delete of the type is undone: every row,
 * except who knew the secret sections, which come back shared with nobody.
 */
export function rowsBroughtBack(
  before: Record<string, string[]>,
): Record<string, string[]> {
  return {
    ...before,
    knowledge_grants: before.knowledge_grants!.filter(
      (row) => !row.includes('"id": "toldpart'),
    ),
  };
}
