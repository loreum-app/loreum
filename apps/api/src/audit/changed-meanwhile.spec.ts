import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import request from "supertest";
import { PrismaService } from "../prisma/prisma.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";

/*
 * Two people save the same record. A save that says which values the person
 * was shown (`expected`) is refused whole when one of them changed since.
 */

type Session = { cookie: string; csrfToken: string; userId: string };
type Json = Record<string, unknown>;

const refusal = (...fields: string[]) => ({
  statusCode: 409,
  error: "changed_meanwhile",
  message:
    "Someone else changed this since you opened it, so nothing was saved. Load it again and check your changes.",
  fields,
});

describe("Saving a record someone else changed (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let owner: Session;
  let player: Session;
  let slug: string;
  let projectId: string;
  let kaelId: string;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  function as(
    session: Session,
    method: "get" | "post" | "patch" | "put",
    path: string,
  ) {
    return request(app.getHttpServer())
      [method](`/v1/projects/${slug}${path}`)
      .set("Cookie", session.cookie)
      .set("x-csrf-token", session.csrfToken);
  }

  const create = async (path: string, body: object): Promise<Json> =>
    (await as(owner, "post", path).send(body).expect(201)).body;

  const read = async (path: string, session = owner): Promise<Json> =>
    (await as(session, "get", path).expect(200)).body;

  beforeEach(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    await cleanDatabase(prisma);
    const signIn = async (email: string): Promise<Session> => {
      const auth = await createAuthenticatedUser(prisma, module, { email });
      return {
        cookie: auth.cookie,
        csrfToken: auth.csrfToken,
        userId: auth.user.id,
      };
    };
    owner = await signIn("gm@example.com");
    player = await signIn("mira@example.com");
    const created = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", owner.cookie)
      .set("x-csrf-token", owner.csrfToken)
      .send({ name: "Saltmere" })
      .expect(201);
    slug = created.body.slug;
    projectId = created.body.id;
    const kael = await create("/entities", {
      type: "CHARACTER",
      name: "Kael",
      summary: "A sailor.",
    });
    kaelId = kael.id as string;
    const member = await prisma.worldMember.create({
      data: { projectId, userId: player.userId, role: "PLAYER" },
    });
    await prisma.characterAssignment.create({
      data: { projectId, entityId: kaelId, memberId: member.id },
    });
  });

  afterEach(() => {
    delete process.env.COLLABORATION_ENABLED;
  });

  /**
   * For each kind of record: where it is read and saved, one change by the
   * other person, one that collides with it, and one beside it.
   */
  interface Case {
    /** Creates the record and says where it is. */
    setUp: () => Promise<{
      save: string;
      /** The record as the workspace reads it. */
      open: () => Promise<Json>;
    }>;
    method?: "put";
    theirs: Json;
    clashing: Json;
    beside: Json;
  }

  const at = (path: string) => ({ save: path, open: () => read(path) });

  const cases: Record<string, Case> = {
    entity: {
      setUp: async () => at("/entities/kael"),
      theirs: { summary: "A smith." },
      clashing: { summary: "A captain." },
      beside: { backstory: "Raised at sea." },
    },
    "lore article": {
      setUp: async () => {
        await create("/lore", { title: "The Tides", content: "They rise." });
        return at("/lore/the-tides");
      },
      theirs: { category: "Sea" },
      clashing: { category: "Moon" },
      beside: { content: "They fall." },
    },
    "timeline event": {
      setUp: async () => {
        const event = await create("/timeline", { name: "Flood", date: "12" });
        return at(`/timeline/${event.id}`);
      },
      theirs: { significance: "major" },
      clashing: { significance: "minor" },
      beside: { description: "The harbor is lost." },
    },
    era: {
      setUp: async () => {
        const era = await create("/timeline/eras", {
          name: "The Ebb",
          startDate: 1,
          endDate: 9,
        });
        return {
          save: `/timeline/eras/${era.slug}`,
          open: async () => {
            const eras = await read("/timeline/eras");
            return (eras as unknown as Json[])[0]!;
          },
        };
      },
      theirs: { endDate: 12 },
      clashing: { endDate: 15 },
      beside: { description: "The water left." },
    },
    relationship: {
      setUp: async () => {
        await create("/entities", { type: "CHARACTER", name: "Ilse" });
        const relationship = await create("/relationships", {
          sourceEntitySlug: "kael",
          targetEntitySlug: "ilse",
          label: "friend of",
          targetLabel: "friend of",
        });
        return at(`/relationships/${relationship.id}`);
      },
      theirs: { label: "rival of" },
      clashing: { label: "in love with" },
      beside: { description: "They met at the harbor." },
    },
    "style guide": {
      setUp: async () => at("/style-guide"),
      method: "put",
      theirs: { voice: "Dry." },
      clashing: { voice: "Warm." },
      beside: { tone: "Somber." },
    },
    work: {
      setUp: async () => {
        await create("/storyboard/works", {
          title: "Low Water",
          chronologicalOrder: 1,
          releaseOrder: 1,
        });
        return at("/storyboard/works/low-water");
      },
      theirs: { status: "drafting" },
      clashing: { status: "outlining" },
      beside: { synopsis: "A drowned town returns." },
    },
    chapter: {
      setUp: async () => {
        await create("/storyboard/works", {
          title: "Low Water",
          chronologicalOrder: 1,
          releaseOrder: 1,
        });
        const chapter = await create("/storyboard/works/low-water/chapters", {
          title: "One",
          sequenceNumber: 1,
        });
        return {
          save: `/storyboard/chapters/${chapter.id}`,
          open: async () => {
            const work = await read("/storyboard/works/low-water");
            return (work.chapters as Json[])[0]!;
          },
        };
      },
      theirs: { title: "Ebb" },
      clashing: { title: "Flood" },
      beside: { notes: "Open on the bell." },
    },
    scene: {
      setUp: async () => {
        await create("/storyboard/works", {
          title: "Low Water",
          chronologicalOrder: 1,
          releaseOrder: 1,
        });
        const chapter = await create("/storyboard/works/low-water/chapters", {
          title: "One",
          sequenceNumber: 1,
        });
        const scene = await create("/storyboard/scenes", {
          chapterId: chapter.id,
          title: "The bell",
          sequenceNumber: 1,
        });
        return at(`/storyboard/scenes/${scene.id}`);
      },
      theirs: { title: "The drowned bell" },
      clashing: { title: "A bell" },
      beside: { styleNotes: "Short sentences." },
    },
    plotline: {
      setUp: async () => {
        await create("/storyboard/plotlines", { name: "The Drowned Bell" });
        return at("/storyboard/plotlines/the-drowned-bell");
      },
      theirs: { description: "It rings." },
      clashing: { description: "It is silent." },
      beside: { thematicStatement: "Nothing stays under." },
    },
    "plot point": {
      setUp: async () => {
        await create("/storyboard/plotlines", { name: "The Drowned Bell" });
        const point = await create(
          "/storyboard/plotlines/the-drowned-bell/points",
          { title: "It rings" },
        );
        return {
          save: `/storyboard/points/${point.id}`,
          open: async () => {
            const plotline = await read(
              "/storyboard/plotlines/the-drowned-bell",
            );
            return (plotline.plotPoints as Json[])[0]!;
          },
        };
      },
      theirs: { title: "It rings twice" },
      clashing: { title: "It cracks" },
      beside: { description: "At low water." },
    },
  };

  const shownValues = (record: Json, changes: Json) =>
    Object.fromEntries(
      Object.keys(changes).map((key) => [key, record[key] ?? null]),
    );

  describe.each(Object.entries(cases))("%s", (_kind, record) => {
    it("saves nothing when a value the person was shown has changed", async () => {
      const { save, open } = await record.setUp();
      const method = record.method ?? "patch";
      const opened = await open();
      await as(owner, method, save).send(record.theirs).expect(200);
      const before = await open();
      const changes = { ...record.beside, ...record.clashing };

      const refused = await as(owner, method, save).send({
        ...changes,
        expected: shownValues(opened, changes),
      });

      expect(refused.status).toBe(409);
      expect(refused.body).toEqual(refusal(...Object.keys(record.clashing)));
      expect(await open()).toEqual(before);
    });

    it("saves beside someone else's change of another value", async () => {
      const { save, open } = await record.setUp();
      const method = record.method ?? "patch";
      const opened = await open();
      await as(owner, method, save).send(record.theirs).expect(200);

      await as(owner, method, save)
        .send({
          ...record.beside,
          expected: shownValues(opened, record.beside),
        })
        .expect(200);

      expect(await open()).toMatchObject({
        ...record.theirs,
        ...record.beside,
      });
    });
  });

  it("compares linked records and custom fields as the page was sent them", async () => {
    await as(owner, "patch", "/entities/kael")
      .send({ tags: ["crew"], names: [{ name: "The Red" }] })
      .expect(200);
    const opened = await read("/entities/kael");
    const expected = {
      entityTags: opened.entityTags,
      names: opened.names,
      character: opened.character,
    };

    await as(owner, "patch", "/entities/kael")
      .send({ tags: ["crew", "harbor"], expected })
      .expect(200);
    const refused = await as(owner, "patch", "/entities/kael").send({
      tags: ["crew", "ghosts"],
      expected,
    });

    expect(refused.body).toEqual(refusal("entityTags"));
  });

  it.each([
    ["timeline event", "entities", "entitySlugs"],
    ["scene", "characters", "characterSlugs"],
  ])(
    "compares the people of a %s whatever order they were read in",
    async (kind, list, slugs) => {
      await create("/entities", { type: "CHARACTER", name: "Mira" });
      const { save, open } = await cases[kind]!.setUp();
      await as(owner, "patch", save)
        .send({ [slugs]: ["kael", "mira"] })
        .expect(200);
      const people = (await open())[list] as Json[];
      expect(people).toHaveLength(2);
      const expected = { [list]: [...people].reverse() };

      const saved = await as(owner, "patch", save).send({
        [slugs]: ["kael"],
        expected,
      });
      const refused = await as(owner, "patch", save).send({
        [slugs]: ["mira"],
        expected,
      });

      expect(saved.status).toBe(200);
      expect(refused.body).toEqual(refusal(list));
      expect((await open())[list]).toHaveLength(1);
    },
  );

  it("saves a character's gender beside someone else's change of its species", async () => {
    const saveGender = (gender: string, expected: string | null) =>
      as(owner, "patch", "/entities/kael").send({
        character: { gender },
        expected: { character: { gender: expected } },
      });
    await as(owner, "patch", "/entities/kael")
      .send({ character: { species: "Selkie" } })
      .expect(200);

    const saved = await saveGender("male", null);
    const refused = await saveGender("female", null);

    expect(saved.status).toBe(200);
    expect(refused.body).toEqual(refusal("character"));
    expect((await read("/entities/kael")).character).toMatchObject({
      gender: "male",
      species: "Selkie",
    });
  });

  it("refuses a value the record doesn't have", async () => {
    const refused = await as(owner, "patch", "/entities/kael").send({
      summary: "A captain.",
      expected: { sumary: "A sailor." },
    });

    expect(refused.status).toBe(400);
    expect(refused.body.message).toContain("sumary");
    expect(await read("/entities/kael")).toMatchObject({
      summary: "A sailor.",
    });
  });

  it("saves over the newer value when nothing is expected", async () => {
    await as(owner, "patch", "/entities/kael")
      .send({ summary: "A smith." })
      .expect(200);

    await as(owner, "patch", "/entities/kael")
      .send({ summary: "A captain." })
      .expect(200);

    expect(await read("/entities/kael")).toMatchObject({
      summary: "A captain.",
    });
  });

  describe("a player's save of their character", () => {
    it("isn't refused for a secret name the player can't see", async () => {
      const opened = await read("/entities/kael", player);
      await as(owner, "patch", "/entities/kael")
        .send({ names: [{ name: "The Lost Heir", secret: true }] })
        .expect(200);

      const saved = await as(player, "patch", "/entities/kael").send({
        name: "Kael the Red",
        names: [],
        expected: { name: opened.name, names: opened.names },
      });

      expect(saved.status).toBe(200);
      expect(JSON.stringify(saved.body)).not.toContain("The Lost Heir");
    });

    it("is refused for what changed, also when it renames the character", async () => {
      const opened = await read("/entities/kael", player);
      await as(owner, "patch", "/entities/kael")
        .send({ summary: "A smith." })
        .expect(200);

      const refused = await as(player, "patch", "/entities/kael").send({
        name: "Kael the Red",
        summary: "A captain.",
        expected: { name: opened.name, summary: opened.summary },
      });

      expect(refused.body).toEqual(refusal("summary"));
      expect(await read("/entities/kael")).toMatchObject({
        name: "Kael",
        summary: "A smith.",
      });
    });

    it("can't ask about the notes, which only authors read, and isn't refused when they change", async () => {
      const opened = await read("/entities/kael", player);
      await as(owner, "patch", "/entities/kael")
        .send({ notes: "Will lie." })
        .expect(200);

      const save = (expected: object) =>
        as(player, "patch", "/entities/kael").send({
          summary: "A captain.",
          expected,
        });
      const right = await save({ notes: "Will lie." });
      const wrong = await save({ notes: "Will sing." });
      const saved = await save({ summary: opened.summary });

      expect([right.status, right.body]).toEqual([wrong.status, wrong.body]);
      expect(right.status).toBe(400);
      expect(saved.status).toBe(200);
      expect(saved.body).not.toHaveProperty("notes");
    });

    it("can't ask about the voice notes, which only authors read", async () => {
      await as(owner, "patch", "/entities/kael")
        .send({ character: { voiceNotes: "Will lie." } })
        .expect(200);

      const guess = (voiceNotes: string) =>
        as(player, "patch", "/entities/kael").send({
          summary: "A captain.",
          expected: { character: { voiceNotes } },
        });
      const right = await guess("Will lie.");
      const wrong = await guess("Will sing.");

      expect([right.status, right.body]).toEqual([wrong.status, wrong.body]);
    });
  });
});
