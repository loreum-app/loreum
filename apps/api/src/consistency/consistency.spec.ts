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
import { UnlinkedNamesService } from "../references/unlinked-names.service";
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

    expect(counts).toEqual({
      entityCount: 1,
      eventCount: 2,
      cutShort: false,
      unchecked: [],
    });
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

  describe("events that name what readers can't see", () => {
    const character = async (name: string, secret = true) =>
      (
        await prisma.entity.create({
          data: {
            projectId,
            type: "CHARACTER",
            name,
            slug: name.toLowerCase().replaceAll(" ", "-"),
            secret,
          },
        })
      ).id;
    const event = async (
      name: string,
      description: string,
      { secret = false }: { secret?: boolean } = {},
    ) => {
      const { id } = await prisma.timelineEvent.create({
        data: {
          projectId,
          name,
          description,
          secret,
          date: "Year 1220",
          dateValue: 1220,
          sortOrder: 2 + (await prisma.timelineEvent.count()),
        },
      });
      await reindexSource(prisma, projectId, "TimelineEvent", id);
      return id;
    };
    const publish = () =>
      prisma.project.update({
        where: { id: projectId },
        data: { visibility: "PUBLIC" },
      });
    const found = async () =>
      (await check()).problems.filter(({ kind }) => kind === "names-hidden");
    const messages = async () => (await found()).map(({ message }) => message);

    it("lists each event and record once, with a link to both", async () => {
      await character("Orrin Tal");
      await character("Vane");
      await character("Ilsa Marsh", false);
      await event("Orrin Tal returns", "Ilsa Marsh hid Orrin Tal at home.");
      await event("The long night", "Orrin Tal kept watch. Vane slept.");
      await event("The toast", "To [[Vane|the lady in grey]]!");
      await event("Vane's plan", "Orrin Tal agrees.", { secret: true });

      expect(
        (await found()).map(({ likely, message, records }) => ({
          likely,
          message,
          records: records.map(({ model, title }) => [model, title]),
        })),
      ).toEqual([
        {
          likely: false,
          message:
            "The title and description of “Orrin Tal returns” name “Orrin Tal”, which is hidden from readers.",
          records: [
            ["TimelineEvent", "Orrin Tal returns"],
            ["Entity", "Orrin Tal"],
          ],
        },
        {
          likely: false,
          message:
            "The description of “The long night” names “Orrin Tal”, which is hidden from readers.",
          records: [
            ["TimelineEvent", "The long night"],
            ["Entity", "Orrin Tal"],
          ],
        },
        {
          likely: false,
          message:
            "The description of “The long night” names “Vane”, which is hidden from readers.",
          records: [
            ["TimelineEvent", "The long night"],
            ["Entity", "Vane"],
          ],
        },
        {
          likely: false,
          message:
            "The description of “The toast” links to “Vane”, which is hidden from readers.",
          records: [
            ["TimelineEvent", "The toast"],
            ["Entity", "Vane"],
          ],
        },
      ]);
    });

    it("needs a link for a name that is also an everyday word", async () => {
      await character("Hope");
      await event("A new Hope", "They lost all hope. Hope came in spring.");
      expect(await messages()).toEqual([]);

      await event("The summer", "[[Hope]] came back.");

      expect(await messages()).toEqual([
        "The description of “The summer” links to “Hope”, which is hidden from readers.",
      ]);
    });

    it("leaves out a name that a record in view has too, and one an author said isn't meant", async () => {
      await character("Saltmere Light");
      await prisma.loreArticle.create({
        data: {
          projectId,
          title: "Saltmere Light",
          slug: "saltmere-light",
          content: "",
        },
      });
      const wolf = await character("Grey Wolf");
      await event("The storm", "Saltmere Light went dark. A Grey Wolf howled.");
      expect(await messages()).toEqual([
        "The description of “The storm” names “Grey Wolf”, which is hidden from readers.",
      ]);

      await request(app.getHttpServer())
        .put("/v1/projects/saltmere/references/unlinked/dismissals")
        .set("Cookie", owner.cookie)
        .set("x-csrf-token", owner.csrfToken)
        .send({
          targets: [{ model: "Entity", id: wolf }],
          name: "Grey Wolf",
          dismissed: true,
        })
        .expect(200);

      expect(await messages()).toEqual([]);
    });

    it("counts a record that all players were shown only once the public reads the world", async () => {
      const id = await character("Orrin Tal");
      await event("The storm", "Orrin Tal drowned.");
      await prisma.knowledgeGrant.create({
        data: { projectId, entityId: id, audience: "ALL_PLAYERS" },
      });
      expect(await messages()).toEqual([]);

      await publish();

      expect(await messages()).toEqual([
        "The description of “The storm” names “Orrin Tal”, which is hidden from readers.",
      ]);
    });

    it("reports none in a private world that no player reads", async () => {
      await character("Orrin Tal");
      await event("The storm", "Orrin Tal drowned.");
      expect(await messages()).toHaveLength(1);

      await prisma.worldMember.update({
        where: { id: memberId },
        data: { status: "REMOVED" },
      });

      expect(await messages()).toEqual([]);
    });

    it("gives the other results while the world's names are being searched", async () => {
      await character("Orrin Tal");
      await event("The storm", "Orrin Tal drowned.");
      let endSearch!: () => void;
      const search = module
        .get(UnlinkedNamesService)
        ["turns"].run(
          { person: author.userId, world: projectId, wholeWorld: true },
          () => new Promise<void>((resolve) => (endSearch = resolve)),
        );

      const [first, second] = [await check(), await check()];
      endSearch();
      await search;
      const after = await check();

      const kindsOf = ({ problems, unchecked }: WorldCheckResult) => ({
        kinds: problems.map(({ kind }) => kind),
        unchecked,
      });
      const meanwhile = {
        kinds: ["after-death", "dead-link"],
        unchecked: ["names-hidden"],
      };
      expect([first, second, after].map(kindsOf)).toEqual([
        meanwhile,
        meanwhile,
        { kinds: ["after-death", "names-hidden", "dead-link"], unchecked: [] },
      ]);
    });
  });

  it("refuses to hide or show a problem in a read-only world", async () => {
    const [hidden, kept] = ["a".repeat(40), "b".repeat(40)];
    await call(author, "post", "/dismissals", { key: hidden }).expect(204);
    process.env.BILLING_ENABLED = "true";
    try {
      await prisma.project.update({
        where: { id: projectId },
        data: { readOnlySince: new Date("2026-12-01T00:00:00Z") },
      });

      await call(author, "post", "/dismissals", { key: kept }).expect(403);
      await call(author, "delete", `/dismissals/${hidden}`).expect(403);

      expect(
        await prisma.dismissedProblem.findMany({
          where: { projectId },
          select: { key: true },
        }),
      ).toEqual([{ key: hidden }]);
    } finally {
      process.env.BILLING_ENABLED = "false";
    }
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

    it("still searches for hidden names after a check that failed during its own search", async () => {
      const names = module.get(UnlinkedNamesService);
      const loadReaders = names["loadReaders"].bind(names);
      let searching = () => {};
      let endSearch = () => {};
      const started = new Promise<void>((resolve) => (searching = resolve));
      const ended = new Promise<void>((resolve) => (endSearch = resolve));
      vi.spyOn(
        names as unknown as { loadReaders: typeof loadReaders },
        "loadReaders",
      ).mockImplementationOnce(async (id) => {
        searching();
        await ended;
        return loadReaders(id);
      });
      let fail = () => {};
      vi.spyOn(
        module.get(ReferencesService),
        "unresolved",
      ).mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            fail = () => reject(new Error("database unavailable"));
          }),
      );
      const check = vi.spyOn(module.get(WorldCheckService), "check");

      const first = call(owner, "get").then(({ status }) => status);
      await started;
      const second = call(author, "get").then(
        ({ body }: { body: WorldCheckResult }) => body.unchecked,
      );
      await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(2));
      fail();
      // Long enough for a check that doesn't wait for the search to answer.
      await Promise.race([
        second,
        new Promise((resolve) => setTimeout(resolve, 500)),
      ]);
      endSearch();

      expect(await first).toBe(500);
      expect(await second).toEqual([]);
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
        expect(check.mock.calls[0]![1].signal!.aborted).toBe(true),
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
