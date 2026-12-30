import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import request from "supertest";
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
import type { WorldCheckResult } from "@loreum/types";
import { reindexSource } from "../references/reference-index";
import { ReferencesService } from "../references/references.service";
import { PrismaService } from "../prisma/prisma.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { DismissalsService } from "./dismissals.service";
import { WorldCheckService } from "./world-check.service";

/** The rules are tested in world-rules.spec.ts. */
describe("Checking a world for mistakes (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let owner: Session;
  let author: Session;
  let player: Session;
  let projectId: string;
  let deathId: string;
  let feastId: string;
  let memberId: string;

  type Session = { cookie: string; csrfToken: string; userId: string };
  const call = (
    session: Session,
    method: "get" | "post" | "delete",
    path = "",
    body?: object,
  ) =>
    request(app.getHttpServer())
      [method](`/v1/projects/saltmere/consistency${path}`)
      .set("Cookie", session.cookie)
      .set("x-csrf-token", session.csrfToken)
      .send(body);
  const check = async (): Promise<WorldCheckResult> =>
    (await call(owner, "get").expect(200)).body;

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    const signIn = async (email: string): Promise<Session> => {
      const { cookie, csrfToken, user } = await createAuthenticatedUser(
        prisma,
        module,
        { email },
      );
      return { cookie, csrfToken, userId: user.id };
    };
    [owner, author, player] = [
      await signIn("owner@example.com"),
      await signIn("author@example.com"),
      await signIn("player@example.com"),
    ];
    projectId = (
      await prisma.project.create({
        data: {
          ownerId: owner.userId,
          name: "Saltmere",
          slug: "saltmere",
          timelineMode: "custom",
          timelineLabelPrefix: "Year ",
        },
      })
    ).id;
    await prisma.worldMember.create({
      data: { projectId, userId: author.userId, role: "AUTHOR" },
    });
    memberId = (
      await prisma.worldMember.create({
        data: { projectId, userId: player.userId, role: "PLAYER" },
      })
    ).id;
    const event = async (name: string, dateValue: number) =>
      (
        await prisma.timelineEvent.create({
          data: {
            projectId,
            name,
            date: `Year ${dateValue}`,
            dateValue,
            sortOrder: 1,
          },
        })
      ).id;
    deathId = await event("Shipwreck", 1200);
    feastId = await event("Harvest feast", 1210);
    await prisma.entity.create({
      data: {
        projectId,
        type: "CHARACTER",
        name: "Vela",
        slug: "vela",
        summary: "The captain of a ship from the north.",
        character: { create: {} },
        statuses: {
          create: { status: "Deceased", position: 0, eventId: deathId },
        },
        timelineEventEntities: {
          create: {
            timelineEvent: {
              connect: { projectId_id: { projectId, id: feastId } },
            },
          },
        },
      },
    });
    const { id: articleId } = await prisma.loreArticle.create({
      data: {
        projectId,
        title: "Tides",
        slug: "tides",
        content: "See [[Vella]], [[Vella]] and [[Vela]].",
      },
    });
    await reindexSource(prisma, projectId, "LoreArticle", articleId);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    delete process.env.COLLABORATION_ENABLED;
    await app.close();
  });

  it("lists each problem with the records to open", async () => {
    const { problems, ...counts } = await check();

    expect(counts).toEqual({ entityCount: 1, eventCount: 2, cutShort: false });
    expect(
      problems.map(({ kind, likely, message, dismissed, records }) => ({
        kind,
        likely,
        message,
        dismissed,
        records: records.map(({ model, title, slug }) => [model, title, slug]),
      })),
    ).toEqual([
      {
        kind: "after-death",
        likely: true,
        message:
          "Vela takes part in “Harvest feast” (Year 1210), after “Shipwreck” (Year 1200).",
        dismissed: false,
        records: [
          ["Entity", "Vela", "vela"],
          ["TimelineEvent", "Harvest feast", null],
        ],
      },
      {
        kind: "dead-link",
        likely: false,
        message: "The link “Vella” in Tides leads to no record.",
        dismissed: false,
        records: [["LoreArticle", "Tides", "tides"]],
      },
    ]);
  });

  it("lets a character whose species record outlasts death act after it", async () => {
    const type = await prisma.itemType.create({
      data: { projectId, name: "Species", slug: "species", fieldSchema: [] },
    });
    const ghosts = await prisma.entity.create({
      data: {
        projectId,
        type: "ITEM",
        name: "Harbor Ghosts",
        slug: "harbor-ghosts",
        item: { create: { itemTypeId: type.id } },
      },
    });
    await prisma.entityFieldSchema.create({
      data: {
        projectId,
        entityType: "CHARACTER",
        fieldSchema: [
          {
            key: "species",
            label: "Species",
            type: "entity_ref",
            entityTypeId: type.id,
          },
        ],
      },
    });
    await prisma.character.updateMany({
      where: { entity: { projectId, slug: "vela" } },
      data: { customFields: { species: ghosts.id } },
    });

    expect((await check()).problems.map(({ kind }) => kind)).toEqual([
      "dead-link",
    ]);
  });

  it("keeps a problem dismissed until the facts behind it change", async () => {
    const dismissed = async () =>
      (await check()).problems.map((problem) => problem.dismissed);
    const { key } = (await check()).problems[0]!;

    await call(author, "post", "/dismissals", { key }).expect(204);
    await call(author, "post", "/dismissals", { key }).expect(204);
    expect(await dismissed()).toEqual([false, true]);

    await prisma.timelineEvent.update({
      where: { id: feastId },
      data: { dateValue: 1211 },
    });
    expect(await dismissed()).toEqual([false, false]);

    await prisma.timelineEvent.update({
      where: { id: feastId },
      data: { dateValue: 1210 },
    });
    await call(author, "delete", `/dismissals/${key}`).expect(204);
    expect(await dismissed()).toEqual([false, false]);
  });

  it("is closed to players, and to an author viewing the world as one", async () => {
    await call(player, "get").expect(403);
    await call(owner, "get").set("Loreum-View-As", memberId).expect(403);
    await call(player, "post", "/dismissals", { key: "a".repeat(40) }).expect(
      403,
    );
    await call(player, "delete", `/dismissals/${"a".repeat(40)}`).expect(403);
    await call(author, "get").expect(200);
  });

  describe("while the world is being checked", () => {
    /** Holds the next check once it has read the world, until `release`. */
    function holdNextCheck() {
      let release = () => {};
      let reached = () => {};
      const held = new Promise<void>((resolve) => (reached = resolve));
      const released = new Promise<void>((resolve) => (release = resolve));
      const references = module.get(ReferencesService);
      const unresolved = references.unresolved.bind(references);
      vi.spyOn(references, "unresolved").mockImplementationOnce(async (id) => {
        const found = await unresolved(id);
        reached();
        await released;
        return found;
      });
      return { held, release };
    }

    it("answers another author with what they saved just before", async () => {
      const { held, release } = holdNextCheck();
      const first = call(owner, "get").then(({ body }) => body);
      await held;
      await prisma.contentReference.deleteMany({ where: { projectId } });
      const second = call(author, "get").then(
        ({ status, body }: { status: number; body: WorldCheckResult }) => ({
          status,
          kinds: body.problems.map(({ kind }) => kind),
        }),
      );
      release();

      expect(
        ((await first) as WorldCheckResult).problems.map(({ kind }) => kind),
      ).toEqual(["after-death", "dead-link"]);
      expect(await second).toEqual({ status: 200, kinds: ["after-death"] });
    });

    it("ends the check of someone who has left", async () => {
      const { held, release } = holdNextCheck();
      const dismissals = vi.spyOn(module.get(DismissalsService), "among");
      const check = vi.spyOn(module.get(WorldCheckService), "check");
      const leaving = call(owner, "get");
      leaving.end(() => {});
      await held;
      leaving.abort();
      await vi.waitFor(() =>
        expect(check.mock.calls[0]![1]!.aborted).toBe(true),
      );
      release();
      await call(author, "get").expect(200);

      expect(dismissals).toHaveBeenCalledTimes(1);
    });
  });

  it("refuses a key that no problem has", async () => {
    await call(owner, "post", "/dismissals", { key: "Vela died" }).expect(400);
  });
});
