import { mkdtemp, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import request from "supertest";
import type { CollabTicketRequest } from "@loreum/types";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import { QueueWorkerGate } from "../queue/queue-worker-gate";
import { shutDown } from "../shutdown";
import {
  collabTabs,
  createCollabApp,
  eventually,
  openSocket,
  upgradeStatus,
  sharedText,
  type InMemoryRoomDocuments,
} from "../test/collab";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { worldMembersFixture, type Session } from "../test/world-members";
import { CollabGateway } from "./collab-gateway";
import type { CollabLimits } from "./collab-limits";

const RESTART = { code: 1012, reason: "service restart" };

describe("Co-editing sockets during a deploy", () => {
  let app: INestApplication | undefined;
  let prisma: PrismaService;
  let module: TestingModule;
  let documents: InMemoryRoomDocuments;
  let tabs: ReturnType<typeof collabTabs>;
  let owner: Session;
  let fixture: ReturnType<typeof worldMembersFixture>;
  let slug: string;
  let article: CollabTicketRequest;
  let dir: string;
  let liveSlotFile: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "collab-slots-"));
    liveSlotFile = path.join(dir, "live-slot");
    process.env.LOREUM_SLOT = "blue";
    process.env.LOREUM_LIVE_SLOT_FILE = liveSlotFile;
  });

  afterEach(async () => {
    tabs?.closeAll();
    await app?.close();
    app = undefined;
    for (const name of [
      "LOREUM_SLOT",
      "LOREUM_LIVE_SLOT_FILE",
      "CO_EDITING_ENABLED",
    ]) {
      delete process.env[name];
    }
    await rm(dir, { recursive: true, force: true });
  });

  /** Starts slot blue while `live` is the live slot. */
  async function start(live: string, limits: Partial<CollabLimits> = {}) {
    await writeFile(liveSlotFile, live);
    ({ app, prisma, module, documents } = await createCollabApp({
      slotPollMs: 20,
      closeMs: 500,
      // Long, so that only a drain or a shutdown stores a text in a test.
      saveAfterMs: 60_000,
      saveAtLeastMs: 60_000,
      ...limits,
    }));
    await cleanDatabase(prisma);
    fixture = worldMembersFixture(app, prisma, module);
    tabs = collabTabs(app, fixture.as);
    owner = await fixture.signIn("Dana");
    const project = await module
      .get(ProjectsService)
      .create(owner.userId, { name: "Saltmere" });
    slug = project.slug;
    const row = await prisma.loreArticle.create({
      data: { projectId: project.id, title: "T", slug: "t", content: "" },
    });
    article = sharedText("LoreArticle", row.id, "content");
  }

  const health = async () =>
    (await request(app!.getHttpServer()).get("/v1/health")).body.coEditing;
  const askTicket = () =>
    fixture
      .as(owner, "post", `/v1/projects/${slug}/collab/tickets`)
      .send(article);

  it("stores the text and closes the sockets once the slot stopped being live", async () => {
    await start("blue", { drainAfterMs: 100 });
    const dana = await tabs.join(owner, slug, article);
    dana.type("Typed before the switch");
    await eventually(() =>
      expect(dana.provider.hasUnsyncedChanges).toBe(false),
    );

    await writeFile(liveSlotFile, "green");

    expect(await dana.tab.closed).toEqual(RESTART);
    expect(documents.textOf(dana.room)).toBe("Typed before the switch");
    await askTicket().expect(503);
    expect(await upgradeStatus(openSocket(app!))).toBe(503);
    await eventually(async () =>
      expect(await health()).toEqual({ state: "closed", rooms: 0, sockets: 0 }),
    );
  });

  it("keeps its sockets when the switch is reverted in time", async () => {
    await start("blue", { drainAfterMs: 300 });
    const dana = await tabs.join(owner, slug, article);
    await writeFile(liveSlotFile, "green");
    await eventually(async () =>
      expect((await health()).state).toBe("draining"),
    );
    await askTicket().expect(201);

    await writeFile(liveSlotFile, "blue");
    await eventually(async () => expect((await health()).state).toBe("open"));
    // Past the time the drain would have started.
    await new Promise((resolve) => setTimeout(resolve, 400));

    expect(await health()).toEqual({ state: "open", rooms: 1, sockets: 1 });
    dana.type("Still connected");
    await eventually(() =>
      expect(dana.provider.hasUnsyncedChanges).toBe(false),
    );
  });

  it("accepts sockets at once when the slot becomes live, before it next polls", async () => {
    await start("green", { slotPollMs: 600_000 });
    await askTicket().expect(503);

    await writeFile(liveSlotFile, "blue");

    const dana = await tabs.join(owner, slug, article);
    expect(dana.refusal).toBeNull();
  });

  it("changes nothing while the live-slot file is missing", async () => {
    await start("blue", { drainAfterMs: 50 });
    await tabs.join(owner, slug, article);

    await rm(liveSlotFile);
    await new Promise((resolve) => setTimeout(resolve, 300));

    expect(await health()).toEqual({ state: "open", rooms: 1, sockets: 1 });
  });

  it("stores the text and closes the sockets at shutdown, so the server can stop", async () => {
    await start("blue");
    const dana = await tabs.join(owner, slug, article);
    dana.type("Typed before the restart");
    await eventually(() =>
      expect(dana.provider.hasUnsyncedChanges).toBe(false),
    );

    const running = app!;
    app = undefined;
    await shutDown({
      sockets: running.get(CollabGateway, { strict: false }),
      server: running.getHttpServer(),
      workers: running.get(QueueWorkerGate, { strict: false }),
      closeApp: () => running.close(),
    });

    expect(await dana.tab.closed).toEqual(RESTART);
    expect(documents.textOf(dana.room)).toBe("Typed before the restart");
    expect(documents.closedRooms).toEqual([dana.room]);
  });

  it("stops in bounded time when a text can't be stored", async () => {
    await start("blue", { shutdownMs: 700, closeMs: 100 });
    const dana = await tabs.join(owner, slug, article);
    dana.type("Lost");
    await eventually(() =>
      expect(dana.provider.hasUnsyncedChanges).toBe(false),
    );
    documents.save = () => new Promise(() => {});

    const startedAt = Date.now();
    await module.get(CollabGateway, { strict: false }).stop();

    expect(Date.now() - startedAt).toBeLessThan(3_000);
    expect(await dana.tab.closed).toEqual(RESTART);
  });

  it("adds no route, upgrade handling, or health field while it is off", async () => {
    await writeFile(liveSlotFile, "blue");
    ({ app, prisma, module } = await createTestApp());
    await cleanDatabase(prisma);
    fixture = worldMembersFixture(app, prisma, module);
    owner = await fixture.signIn("Dana");
    slug = "any";
    article = { model: "Scene", id: "a" };
    const server = app.getHttpServer();

    await askTicket().expect(404);
    expect(server.listenerCount("upgrade")).toBe(0);
    expect(await upgradeStatus(openSocket(app))).toBe(404);
    const res = await request(server).get("/v1/health");
    expect(Object.keys(res.body)).toEqual(["status", "checks", "queueWorkers"]);
  });
});
