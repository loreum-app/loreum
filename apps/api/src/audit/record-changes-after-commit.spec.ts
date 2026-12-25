import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import type Redis from "ioredis";
import { AppConfig } from "../config/app.config";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import { SharedRedis } from "../redis/shared-redis";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { type Session, worldMembersFixture } from "../test/world-members";
import { AuditLedgerService } from "./audit-ledger.service";
import { recordsChangedChannel, type RecordsChanged } from "./record-changes";

describe("Messages about changed records (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let fixture: ReturnType<typeof worldMembersFixture>;
  let subscriber: Redis;
  let dana: Session;
  let slug: string;
  let projectId: string;
  let received: { message: RecordsChanged; saved: Promise<string | null> }[];

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
    fixture = worldMembersFixture(app, prisma, module);
    subscriber = module
      .get(SharedRedis)
      .duplicate({ enableOfflineQueue: true });
    await subscriber.subscribe(recordsChangedChannel(module.get(AppConfig)));
    subscriber.on("message", (_channel, text) => {
      const message = JSON.parse(text) as RecordsChanged;
      if (message.projectId !== projectId) return;
      received.push({
        message,
        // Read as the message arrives, to tell whether it came after commit.
        saved: prisma.entity
          .findFirst({ where: { projectId, name: "Kael" } })
          .then((entity) => entity?.summary ?? null),
      });
    });
  });

  afterAll(async () => {
    subscriber.disconnect();
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    received = [];
    await cleanDatabase(prisma);
    dana = await fixture.signIn("Dana");
    ({ slug, id: projectId } = await module
      .get(ProjectsService)
      .create(dana.userId, { name: "Saltmere" }));
  });

  afterEach(() => vi.restoreAllMocks());

  const api = (method: "post" | "patch", path: string, body: object = {}) =>
    fixture.as(dana, method, `/v1/projects/${slug}${path}`).send(body);

  async function addKael(): Promise<string> {
    const res = await api("post", "/entities", {
      type: "CHARACTER",
      name: "Kael",
    }).expect(201);
    await vi.waitFor(() =>
      expect(
        received.some(({ message }) => message.records[0]?.id === res.body.id),
      ).toBe(true),
    );
    received = [];
    return res.body.id;
  }

  it("names a saved record by model and id only, once it can be read", async () => {
    const id = await addKael();

    await api("patch", "/entities/kael", { summary: "A sailor." }).expect(200);

    await vi.waitFor(() => expect(received).toHaveLength(1));
    expect(received[0]!.message).toEqual({
      projectId,
      records: [{ model: "Entity", id }],
    });
    expect(await received[0]!.saved).toBe("A sailor.");
  });

  it("names the records an undo changes", async () => {
    const id = await addKael();
    await api("patch", "/entities/kael", { summary: "A sailor." }).expect(200);
    const entry = await prisma.ledgerEntry.findFirstOrThrow({
      where: { targetId: id, operation: "UPDATE" },
    });
    await vi.waitFor(() => expect(received).toHaveLength(1));

    await api("post", `/history/${entry.id}/undo`).expect(200);

    await vi.waitFor(() => expect(received).toHaveLength(2));
    expect(received[1]!.message).toEqual({
      projectId,
      records: [{ model: "Entity", id }],
    });
  });

  it("sends nothing about a change that was rolled back", async () => {
    const id = await addKael();
    const ledger = module.get(AuditLedgerService);
    const publish = vi.spyOn(module.get(SharedRedis), "publish");

    await expect(
      ledger.transact({ type: "user", id: dana.userId }, async (tx, writer) => {
        const before = await writer.capture(projectId, "Entity", id, "update");
        await tx.entity.update({ where: { id }, data: { summary: "x" } });
        await writer.record({
          projectId,
          operation: "UPDATE",
          model: "Entity",
          targetId: id,
          before,
        });
        throw new Error("changed my mind");
      }),
    ).rejects.toThrow("changed my mind");

    expect(publish).not.toHaveBeenCalled();
  });

  it("answers the save without waiting for Redis to take the message", async () => {
    await addKael();
    vi.spyOn(module.get(SharedRedis), "publish").mockReturnValue(
      new Promise(() => undefined),
    );

    await api("patch", "/entities/kael", { summary: "A sailor." }).expect(200);
  });
});
