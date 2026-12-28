import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import type { HistoryListResponse, WorldImport } from "@loreum/types";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { PART_SIZE } from "../imports/plan/import-plan";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { InMemoryImageStorage } from "../test/in-memory-image-storage";
import { questWorld, type QuestWorld } from "../test/quest-world";
import { restoresOf } from "../test/restores";
import { worldMembersFixture } from "../test/world-members";

const FLAGS = [
  "QUESTS_ENABLED",
  "COLLABORATION_ENABLED",
  "SECRET_SECTIONS_ENABLED",
  "WORLD_RESTORE_ENABLED",
];

describe("Restoring a world to before an import (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let world: QuestWorld;
  const { settled, previewBefore, confirm } = restoresOf((...request) =>
    world.call(...request),
  );

  beforeAll(async () => {
    for (const flag of FLAGS) vi.stubEnv(flag, "true");
    ({ app, prisma, module } = await createTestApp({
      imageStorage: new InMemoryImageStorage(),
    }));
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    world = await questWorld(app, prisma, module);
  });

  const owner = (method: "get" | "post", path: string) =>
    worldMembersFixture(app, prisma, module).as(world.owner, method, path);

  const ended = (id: string) =>
    vi.waitFor(
      async () => {
        const { body } = await owner("get", `/v1/me/imports/${id}`).expect(200);
        const { state } = body as WorldImport;
        if (["READING", "SAVING", "UNDOING"].includes(state)) {
          throw new Error(state);
        }
        return body as WorldImport;
      },
      { timeout: 60_000, interval: 100 },
    );

  /** Imports more people than one part of an import holds. */
  async function importPeople(): Promise<string> {
    const names = Array.from({ length: PART_SIZE + 5 }, (_, n) => `P${n}`);
    const { body } = await owner("post", "/v1/me/imports")
      .field("projectSlug", world.slug)
      .attach("files", Buffer.from(["Name", ...names].join("\n")), "people.csv")
      .expect(201);
    expect((await ended(body.id)).state).toBe("READY");
    await owner("post", `/v1/me/imports/${body.id}/save`).expect(202);
    expect(await ended(body.id)).toMatchObject({ state: "DONE", error: null });
    return body.id as string;
  }

  const history = async (query = "") =>
    (await world.call("get", `/history${query}`).expect(200))
      .body as HistoryListResponse;
  const importRow = async (query = "") =>
    (await history(query)).entries.find((entry) => entry.import)!;
  const people = async () =>
    (
      await prisma.entity.findMany({
        where: { projectId: world.projectId },
        orderBy: { name: "asc" },
      })
    ).map(({ name }) => name);

  it("takes back all of it and what came after, from its entry in the history", async () => {
    await world.entity("CHARACTER", "Mira");
    await importPeople();
    await world.entity("CHARACTER", "Kael");
    const row = await importRow();
    expect(row).toMatchObject({
      summary: `Imported ${PART_SIZE + 5} records`,
      canRestoreBefore: true,
    });

    const preview = await previewBefore(row.id);
    expect(preview.before).toBe(row.summary);
    expect((await confirm(preview)).status).toBe("done");

    expect(await people()).toEqual(["Mira"]);
  }, 120_000);

  it("means before all of it for the entry of any of its records", async () => {
    await world.entity("CHARACTER", "Mira");
    const id = await importPeople();
    const { entries } = await history(`?import=${id}&limit=200`);
    // The newest entry is part of the last operation of the import.
    const [last] = entries;
    expect(entries.map(({ canRestoreBefore }) => canRestoreBefore)).toEqual(
      entries.map(() => false),
    );

    expect((await confirm(await previewBefore(last!.id))).status).toBe("done");

    expect(await people()).toEqual(["Mira"]);
  }, 120_000);

  it("brings the records back when it goes to before the import's undo", async () => {
    await world.entity("CHARACTER", "Mira");
    const id = await importPeople();
    await owner("post", `/v1/me/imports/${id}/undo`).expect(202);
    expect((await ended(id)).error).toBeNull();
    expect(await people()).toEqual(["Mira"]);
    const row = (await history()).entries.find((entry) => entry.import?.isUndo);

    expect((await confirm(await previewBefore(row!.id))).status).toBe("done");

    expect(await people()).toHaveLength(PART_SIZE + 6);
  }, 120_000);

  it("isn't offered once the history lost the beginning of the import", async () => {
    await world.entity("CHARACTER", "Mira");
    const id = await importPeople();
    await world.entity("CHARACTER", "Kael");
    const first = await prisma.ledgerEntry.findFirstOrThrow({
      where: { projectId: world.projectId, importId: id },
      orderBy: { sequence: "asc" },
      select: { sequence: true, operationId: true },
    });
    // As the plan's limit deletes the oldest entries.
    await prisma.ledgerEntry.deleteMany({
      where: {
        projectId: world.projectId,
        OR: [
          { sequence: { lt: first.sequence } },
          { operationId: first.operationId },
        ],
      },
    });
    const left = await prisma.ledgerEntry.findFirstOrThrow({
      where: { projectId: world.projectId },
      orderBy: { sequence: "asc" },
      select: { sequence: true },
    });
    await prisma.project.update({
      where: { id: world.projectId },
      data: { historyCompleteFrom: left.sequence - 1n },
    });

    const { entries } = await history();
    expect(
      entries.map((entry) => [!!entry.import, entry.canRestoreBefore]),
    ).toEqual([
      [false, true],
      [true, false],
    ]);
    const { body } = await world
      .call("post", "/restores", { beforeEntryId: entries[1]!.id })
      .expect(400);
    expect(body.message).toBe(
      "The history doesn't hold the beginning of this import any more, so the world can't be restored to before it.",
    );
    const { body: later } = await world
      .call("post", "/restores", { beforeEntryId: entries[0]!.id })
      .expect(201);
    expect((await settled(later.id as string)).status).toBe("ready");
  }, 120_000);
});
