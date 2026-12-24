import { NotFoundException } from "@nestjs/common";
import { WORLD_KIND_RULES, type StoryGrid } from "@loreum/types";
import type { Prisma } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";

/** A work's scenes, and its quests when the world has them. */
export async function readStoryGrid(
  tx: Tx,
  projectId: string,
  workSlug: string,
  { questsEnabled }: { questsEnabled: boolean },
): Promise<StoryGrid> {
  const work = await tx.work.findUnique({
    where: { projectId_slug: { projectId, slug: workSlug } },
    select: {
      id: true,
      title: true,
      slug: true,
      format: true,
      project: { select: { kind: true } },
      chapters: {
        // As in SCENE_READING_ORDER.
        orderBy: [{ sequenceNumber: "asc" }, { id: "asc" }],
        select: {
          id: true,
          title: true,
          sequenceNumber: true,
          scenes: {
            orderBy: [{ sequenceNumber: "asc" }, { id: "asc" }],
            select: sceneSelect,
          },
        },
      },
    },
  });
  if (!work) throw new NotFoundException("Work not found");
  const { project, chapters, ...summary } = work;
  const hasQuests = questsEnabled && WORLD_KIND_RULES[project.kind].hasQuests;
  const quests = hasQuests
    ? await questsByPart(
        tx,
        projectId,
        chapters.map(({ id }) => id),
      )
    : new Map<string, never[]>();
  const parts = chapters.map(({ scenes, ...part }) => ({
    ...part,
    scenes: scenes.map(sceneRow),
    quests: quests.get(part.id) ?? [],
  }));

  const rows = parts.flatMap((part) => [...part.scenes, ...part.quests]);
  const characterIds = new Set(
    rows.flatMap(({ characters }) =>
      characters.map((character) =>
        typeof character === "string" ? character : character.id,
      ),
    ),
  );
  const placeIds = new Set(rows.flatMap(({ places }) => places));
  const entities = await tx.entity.findMany({
    where: { projectId, id: { in: [...characterIds, ...placeIds] } },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: {
      id: true,
      name: true,
      slug: true,
      type: true,
      item: { select: { itemType: { select: { slug: true } } } },
    },
  });
  return {
    work: summary,
    characters: entities
      .filter(({ id }) => characterIds.has(id))
      .map(({ item, ...entity }) => ({
        ...entity,
        itemTypeSlug: item?.itemType?.slug ?? null,
      })),
    plotlines: await tx.plotline.findMany({
      where: { projectId },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: { id: true, name: true, slug: true },
    }),
    places: entities
      .filter(({ id }) => placeIds.has(id))
      .map(({ id, name, slug }) => ({ id, name, slug })),
    parts,
  };
}

const sceneSelect = {
  id: true,
  title: true,
  draftStatus: true,
  locationId: true,
  plotlineId: true,
  characters: { select: { entityId: true, isPov: true, role: true } },
  settings: { orderBy: { position: "asc" }, select: { entityId: true } },
  arcs: { orderBy: { position: "asc" }, select: { plotlineId: true } },
  plotPoints: {
    orderBy: [{ plotlineId: "asc" }, { sequenceNumber: "asc" }],
    select: { plotlineId: true, title: true },
  },
} satisfies Prisma.SceneSelect;

function sceneRow({
  locationId,
  plotlineId,
  characters,
  settings,
  arcs,
  ...scene
}: Prisma.SceneGetPayload<{ select: typeof sceneSelect }>) {
  return {
    ...scene,
    characters: characters.map(({ entityId, isPov, role }) => ({
      id: entityId,
      isPov,
      role,
    })),
    plotlines: distinct([plotlineId, ...arcs.map((arc) => arc.plotlineId)]),
    places: distinct([locationId, ...settings.map((s) => s.entityId)]),
  };
}

async function questsByPart(tx: Tx, projectId: string, chapterIds: string[]) {
  const quests = await tx.quest.findMany({
    where: { projectId, chapterId: { in: chapterIds } },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: {
      id: true,
      name: true,
      slug: true,
      chapterId: true,
      locationId: true,
      giver: { select: { id: true, type: true } },
      nodes: {
        orderBy: [{ y: "asc" }, { x: "asc" }, { id: "asc" }],
        select: {
          locationId: true,
          conversationId: true,
          characters: { select: { entityId: true } },
        },
      },
    },
  });
  // Grouped here, because a conversation can have a thousand lines.
  const spoken = await tx.conversationLine.groupBy({
    by: ["conversationId", "speakerId"],
    where: {
      projectId,
      speakerId: { not: null },
      conversationId: {
        in: distinct(
          quests.flatMap(({ nodes }) => nodes.map((n) => n.conversationId)),
        ),
      },
    },
    orderBy: [{ conversationId: "asc" }, { speakerId: "asc" }],
  });
  const speakers = new Map<string, (string | null)[]>();
  for (const { conversationId, speakerId } of spoken) {
    speakers.set(conversationId, [
      ...(speakers.get(conversationId) ?? []),
      speakerId,
    ]);
  }
  const rows = quests.map(
    ({ chapterId, giver, locationId, nodes, ...quest }) => {
      const giverId = giver && giver.type !== "ORGANIZATION" ? giver.id : null;
      return {
        chapterId,
        row: {
          ...quest,
          giverId,
          characters: distinct([
            giverId,
            ...nodes.flatMap((node) => [
              ...node.characters.map(({ entityId }) => entityId),
              ...(speakers.get(node.conversationId ?? "") ?? []),
            ]),
          ]),
          places: distinct([locationId, ...nodes.map((n) => n.locationId)]),
        },
      };
    },
  );
  const byPart = new Map<string, (typeof rows)[number]["row"][]>();
  for (const { chapterId, row } of rows) {
    if (!chapterId) continue;
    byPart.set(chapterId, [...(byPart.get(chapterId) ?? []), row]);
  }
  return byPart;
}

/** The ids once each, in order, without the missing ones. */
const distinct = (ids: (string | null)[]): string[] => [
  ...new Set(ids.filter((id) => id !== null)),
];
