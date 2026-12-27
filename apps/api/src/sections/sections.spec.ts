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
import type { KnowledgeGrantInput } from "@loreum/types";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { PrismaService } from "../prisma/prisma.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";

/*
 * Secret sections through the API: how authors save, undo, and read them,
 * what a player's save keeps, and what a grant shows. That no route shows a
 * section to someone without a grant is the canary leak test's
 * (canary-leak.spec.ts); the text rules are section-text.spec.ts's.
 */

type Session = { cookie: string; csrfToken: string; userId: string };

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFElEQVR4nGM8ISfHAAZMEIqBgQEAEy4BCM4gtFgAAAAASUVORK5CYII=",
  "base64",
);

const id = (name: string) => name.padEnd(24, "0");
const marker = (name: string) => `<!-- loreum:section ${id(name)} -->`;
const text = (...blocks: string[]) => blocks.join("\n\n");

describe("Secret sections (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let owner: Session;
  let player: Session;
  let slug: string;
  let projectId: string;
  let memberId: string;
  let kaelId: string;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  function as(
    session: Session,
    method: "get" | "post" | "patch" | "delete",
    path: string,
  ) {
    return request(app.getHttpServer())
      [method](`/v1/projects/${slug}${path}`)
      .set("Cookie", session.cookie)
      .set("x-csrf-token", session.csrfToken);
  }

  const patchKael = (session: Session, body: object) =>
    as(session, "patch", "/entities/kael").send(body);

  /** Kael's description and its section "heir", saved by the author. */
  const saveHeir = (body = "Kael is the lost heir.") =>
    patchKael(owner, {
      description: text("A sailor.", marker("heir"), "Fears storms."),
      sections: [{ id: id("heir"), field: "description", body }],
    }).expect(200);

  /** The section "heir" as a client lists it, still in the text or removed. */
  const heirListed = {
    id: id("heir"),
    field: "description",
    body: "Kael is the lost heir.",
  };

  const storedKael = () =>
    prisma.entity.findUniqueOrThrow({
      where: { id: kaelId },
      select: { description: true, backstory: true, notes: true },
    });

  const storedSections = () =>
    prisma.textSection.findMany({
      orderBy: { id: "asc" },
      select: { id: true, field: true, body: true },
    });

  const grantHeir = () =>
    prisma.knowledgeGrant.create({
      data: {
        projectId,
        sectionId: id("heir"),
        audience: "MEMBER",
        memberId,
      },
    });

  const undoLatest = async (session: Session) => {
    const history = await as(session, "get", "/history").expect(200);
    return as(
      session,
      "post",
      `/history/${history.body.entries[0].id}/undo`,
    ).expect(200);
  };

  async function mcp(session: Session) {
    const { key } = await module
      .get(ApiKeysService)
      .create(projectId, session.userId, {
        name: "test",
        permissions: "READ_WRITE",
      });
    const client = new TestMcpClient(app, `/v1/mcp/${slug}`, key);
    await client.initialize();
    return async (name: string, args: object) => {
      const { message } = await client.rpc("tools/call", {
        name,
        arguments: args,
      });
      return {
        isError: message?.result?.isError === true,
        text: message?.result?.content?.[0]?.text ?? "",
      };
    };
  }

  beforeEach(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    process.env.SECRET_SECTIONS_ENABLED = "true";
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
    const kael = await as(owner, "post", "/entities")
      .send({ type: "CHARACTER", name: "Kael" })
      .expect(201);
    kaelId = kael.body.id;
    const member = await prisma.worldMember.create({
      data: {
        projectId,
        userId: player.userId,
        role: "PLAYER",
        canConnectAi: true,
      },
    });
    memberId = member.id;
    await prisma.characterAssignment.create({
      data: { projectId, entityId: kaelId, memberId },
    });
  });

  afterEach(() => {
    delete process.env.COLLABORATION_ENABLED;
    delete process.env.SECRET_SECTIONS_ENABLED;
  });

  describe("an author's save", () => {
    it("reads back the markers and the sections, with how many grants each has", async () => {
      const saved = await saveHeir();
      await grantHeir();

      const read = await as(owner, "get", "/entities/kael").expect(200);

      const heir = {
        id: id("heir"),
        field: "description",
        body: "Kael is the lost heir.",
      };
      expect(saved.body.sections).toEqual([{ ...heir, grantCount: 0 }]);
      expect(read.body.sections).toEqual([{ ...heir, grantCount: 1 }]);
      expect(read.body.description).toBe(
        text("A sailor.", marker("heir"), "Fears storms."),
      );
    });

    it("creates an entity, a lore article, and an event with a section", async () => {
      const section = (name: string, field: string) => ({
        sections: [{ id: id(name), field, body: `${name} words` }],
      });
      const entity = await as(owner, "post", "/entities")
        .send({
          type: "CHARACTER",
          name: "Vela",
          backstory: marker("vela"),
          ...section("vela", "backstory"),
        })
        .expect(201);
      const lore = await as(owner, "post", "/lore")
        .send({
          title: "Tides",
          content: marker("tides"),
          ...section("tides", "content"),
        })
        .expect(201);
      const event = await as(owner, "post", "/timeline")
        .send({
          name: "Harvest",
          date: "1100-01-01",
          description: marker("harvest"),
          ...section("harvest", "description"),
        })
        .expect(201);

      expect([entity, lore, event].map((res) => res.body.sections)).toEqual([
        [{ ...section("vela", "backstory").sections[0], grantCount: 0 }],
        [{ ...section("tides", "content").sections[0], grantCount: 0 }],
        [{ ...section("harvest", "description").sections[0], grantCount: 0 }],
      ]);
    });

    it("keeps who a section was granted to when its words or place change", async () => {
      await saveHeir();
      const grant = await grantHeir();

      await patchKael(owner, {
        description: "A sailor.",
        notes: marker("heir"),
        sections: [{ id: id("heir"), field: "notes", body: "New words." }],
      }).expect(200);

      expect(await storedSections()).toEqual([
        { id: id("heir"), field: "notes", body: "New words." },
      ]);
      expect(
        await prisma.knowledgeGrant.findMany({ select: { id: true } }),
      ).toEqual([{ id: grant.id }]);
    });

    it("deletes a section that is listed and whose marker is gone from the text", async () => {
      await saveHeir();

      const res = await patchKael(owner, {
        description: "A sailor.",
        sections: [heirListed],
      }).expect(200);

      expect(res.body.sections).toEqual([]);
      expect(await storedSections()).toEqual([]);
    });

    it("puts the marker back when a client that sends no sections drops it", async () => {
      await saveHeir();

      const res = await patchKael(owner, {
        description: text("A captain.", "Fears storms."),
      }).expect(200);

      expect(markersIn(res.body.description)).toEqual([id("heir")]);
      expect(await storedSections()).toHaveLength(1);
    });

    it("keeps a section the save neither lists nor marks, with its grants, and deletes the one it lists", async () => {
      await patchKael(owner, {
        description: text("A sailor.", marker("heir"), marker("plan")),
        sections: [
          heirListed,
          { id: id("plan"), field: "description", body: "Plan words." },
        ],
      }).expect(200);
      const grant = await grantHeir();

      const res = await patchKael(owner, {
        description: "A captain.",
        sections: [
          { id: id("plan"), field: "description", body: "Plan words." },
        ],
      }).expect(200);

      expect(res.body.description).toBe(text(marker("heir"), "A captain."));
      expect(await storedSections()).toEqual([heirListed]);
      expect(
        await prisma.knowledgeGrant.findMany({ select: { id: true } }),
      ).toEqual([{ id: grant.id }]);
    });

    it("saves a full record that lists the section it replaces", async () => {
      const names = Array.from({ length: 100 }, (_, index) => `n${index}x`);
      const listed = (name: string) => ({
        id: id(name),
        field: "notes",
        body: name,
      });
      await patchKael(owner, {
        notes: text(...names.map(marker)),
        sections: names.map(listed),
      }).expect(200);

      await patchKael(owner, {
        notes: text(...names.slice(1).map(marker), marker("new")),
        sections: [...names, "new"].map(listed),
      }).expect(200);

      const bodies = (await storedSections()).map((section) => section.body);
      expect(bodies.sort()).toEqual([...names.slice(1), "new"].sort());
    });

    it("shows a section whose marker an older release lost at the end of its field", async () => {
      await saveHeir();
      await prisma.entity.update({
        where: { id: kaelId },
        data: { description: "Rewritten." },
      });

      const read = await as(owner, "get", "/entities/kael").expect(200);

      expect(read.body.description).toBe(text("Rewritten.", marker("heir")));
    });

    it("doesn't create a section while they are turned off, and still edits and deletes one", async () => {
      await saveHeir();
      delete process.env.SECRET_SECTIONS_ENABLED;

      const refused = await patchKael(owner, {
        notes: marker("other"),
        sections: [{ id: id("other"), field: "notes", body: "x" }],
      }).expect(400);
      await saveHeir("Edited.");
      const edited = await storedSections();
      await patchKael(owner, {
        description: "",
        sections: [heirListed],
      }).expect(200);

      expect(refused.body.message).toBe(
        "Secret sections can't be created on this server yet.",
      );
      expect((await storedKael()).notes).toBeNull();
      expect(edited.map((section) => section.body)).toEqual(["Edited."]);
      expect(await storedSections()).toEqual([]);
    });

    it("keeps the sections of fields a save doesn't send, and one whose marker is in the text but isn't listed", async () => {
      await patchKael(owner, {
        description: marker("heir"),
        notes: marker("plan"),
        sections: [
          { id: id("heir"), field: "description", body: "Heir words." },
          { id: id("plan"), field: "notes", body: "Plan words." },
        ],
      }).expect(200);
      const before = await storedSections();

      await patchKael(owner, {
        description: text("New.", marker("heir")),
        sections: [],
      }).expect(200);

      expect(await storedSections()).toEqual(before);
      expect((await storedKael()).notes).toBe(marker("plan"));
    });

    it("saves a section without words", async () => {
      const res = await saveHeir("");

      expect(res.body.sections).toEqual([
        { id: id("heir"), field: "description", body: "", grantCount: 0 },
      ]);
    });

    it("lists entities and events with their sections for an author and without them for a player", async () => {
      await saveHeir();
      const harvest = {
        id: id("harvest"),
        field: "description",
        body: "Harvest words.",
      };
      await as(owner, "post", "/timeline")
        .send({
          name: "Harvest",
          date: "1100-01-01",
          description: text("Open.", marker("harvest")),
          sections: [harvest],
        })
        .expect(201);
      const lists = async (session: Session) => {
        const out = [];
        for (const path of ["/entities", "/timeline"]) {
          const [record] = (await as(session, "get", path).expect(200)).body;
          out.push([record.description, record.sections]);
        }
        return out;
      };

      expect(await lists(owner)).toEqual([
        [
          text("A sailor.", marker("heir"), "Fears storms."),
          [
            {
              id: id("heir"),
              field: "description",
              body: "Kael is the lost heir.",
              grantCount: 0,
            },
          ],
        ],
        [text("Open.", marker("harvest")), [{ ...harvest, grantCount: 0 }]],
      ]);
      expect(await lists(player)).toEqual([
        [text("A sailor.", "Fears storms."), undefined],
        ["Open.", undefined],
      ]);
    });

    it("removes a copied marker from the text, and leaves the section where it was", async () => {
      await saveHeir();
      const before = await storedSections();
      const copied = text("Copied.", marker("heir"), "End.");

      const notes = await patchKael(owner, {
        notes: copied,
        sections: [],
      }).expect(200);
      const twice = await patchKael(owner, {
        description: text("One.", marker("heir"), "Two.", marker("heir")),
      }).expect(200);
      const vela = await as(owner, "post", "/entities")
        .send({ type: "CHARACTER", name: "Vela", description: copied })
        .expect(201);
      const lore = await as(owner, "post", "/lore")
        .send({ title: "Tides", content: copied })
        .expect(201);
      const event = await as(owner, "post", "/timeline")
        .send({ name: "Harvest", date: "1100-01-01", description: copied })
        .expect(201);
      const edited = await as(owner, "patch", "/lore/tides")
        .send({ content: text(copied, "More."), sections: [] })
        .expect(200);

      const clean = text("Copied.", "End.");
      expect({
        notes: notes.body.notes,
        twice: twice.body.description,
        created: [
          vela.body.description,
          lore.body.content,
          event.body.description,
        ],
        edited: edited.body.content,
      }).toEqual({
        notes: clean,
        twice: text("One.", marker("heir"), "Two."),
        created: [clean, clean, clean],
        edited: text(clean, "More."),
      });
      expect(await storedSections()).toEqual(before);
    });

    it("moves a section to the field the author lists it in, and removes the marker it leaves behind", async () => {
      await saveHeir();
      await grantHeir();

      await patchKael(owner, {
        notes: marker("heir"),
        sections: [{ id: id("heir"), field: "notes", body: "Moved." }],
      }).expect(200);

      expect(await storedKael()).toEqual({
        description: text("A sailor.", "Fears storms."),
        backstory: null,
        notes: marker("heir"),
      });
      expect(await storedSections()).toEqual([
        { id: id("heir"), field: "notes", body: "Moved." },
      ]);
      expect(await prisma.knowledgeGrant.count()).toBe(1);
    });

    it.each(["REST", "MCP"])(
      "takes away who could read a section that a save through %s moves out of Notes",
      async (channel) => {
        await patchKael(owner, {
          notes: marker("heir"),
          sections: [{ ...heirListed, field: "notes" }],
        }).expect(200);
        // As an earlier release could share it.
        await grantHeir();
        const move = {
          description: text("A sailor.", marker("heir")),
          sections: [heirListed],
        };

        if (channel === "REST") {
          await patchKael(owner, move).expect(200);
        } else {
          const saved = await (
            await mcp(owner)
          )("entities", { update: [{ entitySlug: "kael", ...move }] });
          expect(saved.isError, saved.text).toBe(false);
        }

        expect(await storedSections()).toEqual([heirListed]);
        expect(await prisma.knowledgeGrant.count()).toBe(0);
        const read = await as(player, "get", "/entities/kael").expect(200);
        expect(read.body.description).toBe("A sailor.");
      },
    );

    it("refuses to share a section of Notes with anyone, and still stops sharing one", async () => {
      await patchKael(owner, {
        notes: marker("heir"),
        sections: [{ ...heirListed, field: "notes" }],
      }).expect(200);
      const refusal =
        "Only the world's authors read Notes, so a secret section in them can't be shared. Move it to another text first.";
      const share = (change: object) =>
        as(owner, "patch", `/knowledge/section/${id("heir")}`).send(change);

      const viaRest = await share({ set: [{ audience: "ALL_PLAYERS" }] });
      const viaMcp = await (
        await mcp(owner)
      )("knowledge", {
        change: [
          {
            kind: "section",
            target: id("heir"),
            reveal: [{ allPlayers: true }],
          },
        ],
      });

      expect([viaRest.status, viaRest.body.message]).toEqual([400, refusal]);
      expect(viaMcp.isError).toBe(true);
      expect(viaMcp.text).toContain(refusal);
      expect(await prisma.knowledgeGrant.count()).toBe(0);

      await grantHeir();
      await share({
        remove: [{ audience: "MEMBER", member: { id: memberId } }],
      }).expect(200);
      expect(await prisma.knowledgeGrant.count()).toBe(0);
    });

    it("refuses the id of another record's section, and leaves that section as it was", async () => {
      await saveHeir();
      await as(owner, "post", "/entities")
        .send({ type: "CHARACTER", name: "Vela" })
        .expect(201);

      await as(owner, "patch", "/entities/vela")
        .send({
          description: marker("heir"),
          sections: [{ id: id("heir"), field: "description", body: "Taken." }],
        })
        .expect(409);

      expect(await storedSections()).toEqual([
        {
          id: id("heir"),
          field: "description",
          body: "Kael is the lost heir.",
        },
      ]);
    });

    it.each([
      ["a section without a marker", "A sailor.", "Words."],
      ["a section inside a section", marker("heir"), marker("other")],
    ])("refuses %s", async (_what, description, body) => {
      await patchKael(owner, {
        description,
        sections: [{ id: id("heir"), field: "description", body }],
      }).expect(400);

      expect(await storedSections()).toEqual([]);
      expect((await storedKael()).description).toBeNull();
    });
  });

  describe("undo", () => {
    it("restores the text and the section's words, shared with nobody", async () => {
      await saveHeir();
      const before = [await storedKael(), await storedSections()];
      await grantHeir();
      await patchKael(owner, {
        description: text("Changed.", marker("heir")),
        sections: [
          { id: id("heir"), field: "description", body: "Changed too." },
        ],
      }).expect(200);

      await undoLatest(owner);

      expect([await storedKael(), await storedSections()]).toEqual(before);
      expect(await prisma.knowledgeGrant.count()).toBe(0);
    });

    it("restores a deleted section with its marker", async () => {
      await saveHeir();
      const before = [await storedKael(), await storedSections()];
      await patchKael(owner, {
        description: null,
        sections: [heirListed],
      }).expect(200);

      await undoLatest(owner);

      expect([await storedKael(), await storedSections()]).toEqual(before);
    });

    it("removes a section that was added", async () => {
      await saveHeir();

      await undoLatest(owner);

      expect(await storedSections()).toEqual([]);
      expect((await storedKael()).description).toBeNull();
    });

    it("restores the sections of a deleted record of each kind", async () => {
      await saveHeir();
      const body = (name: string, field: string) => ({
        [field]: marker(name),
        sections: [{ id: id(name), field, body: `${name} words` }],
      });
      await as(owner, "post", "/lore")
        .send({ title: "Tides", ...body("tides", "content") })
        .expect(201);
      const event = await as(owner, "post", "/timeline")
        .send({
          name: "Harvest",
          date: "1100-01-01",
          ...body("harvest", "description"),
        })
        .expect(201);
      const before = await storedSections();
      expect(before).toHaveLength(3);

      const remaining: number[] = [];
      for (const path of [
        "/entities/kael",
        "/lore/tides",
        `/timeline/${event.body.id}`,
      ]) {
        const res = await as(owner, "delete", path);
        expect(res.status).toBeLessThan(300);
        remaining.push(await prisma.textSection.count());
        await undoLatest(owner);
      }

      expect(remaining).toEqual([2, 2, 2]);
      expect(await storedSections()).toEqual(before);
    });
  });

  describe("a player's save of their own character", () => {
    it("keeps the sections they can't see and answers without them", async () => {
      await saveHeir();
      const read = await as(player, "get", "/entities/kael").expect(200);
      expect(read.body.description).toBe(text("A sailor.", "Fears storms."));
      expect(read.body).not.toHaveProperty("sections");

      const saved = await patchKael(player, {
        description: text("A sailor.", "Fears nothing."),
      }).expect(200);

      expect(saved.body.description).toBe(text("A sailor.", "Fears nothing."));
      expect(saved.body).not.toHaveProperty("sections");
      expect((await storedKael()).description).toBe(
        text("A sailor.", marker("heir"), "Fears nothing."),
      );
      expect(await storedSections()).toHaveLength(1);
    });

    it("keeps a section when they empty the text, which then reads as empty", async () => {
      await saveHeir();

      const saved = await patchKael(player, { description: "" }).expect(200);

      expect(saved.body.description).toBeNull();
      expect((await storedKael()).description).toBe(marker("heir"));
    });

    it("gives the same answers whether or not the text has a section", async () => {
      const attempts = [
        { description: marker("heir") },
        { description: marker("nosuch") },
        { description: "Mentions loreum:section somewhere" },
        { sections: [] },
        { description: "x".repeat(100_000) },
        { description: "  Odd \n\n\n\n spacing\n" },
        { description: "" },
      ];
      const answers = async () => {
        const out = [];
        for (const attempt of attempts) {
          const { status, body } = await patchKael(player, attempt);
          out.push([status, body.message ?? body.description]);
        }
        return out;
      };

      const without = await answers();
      await saveHeir();
      const having = await answers();

      expect(having).toEqual(without);
      expect(without.map(([status]) => status)).toEqual([
        403, 403, 403, 403, 200, 200, 200,
      ]);
      expect(await storedSections()).toHaveLength(1);
    });

    it("keeps the section when they undo their own edit", async () => {
      await saveHeir();
      const before = await storedKael();
      await patchKael(player, { description: "All new." }).expect(200);

      await undoLatest(player);

      expect(await storedKael()).toEqual(before);
      expect(await storedSections()).toHaveLength(1);
    });

    it("shows their history without the sections", async () => {
      await patchKael(owner, {
        backstory: marker("heir"),
        sections: [
          { id: id("heir"), field: "backstory", body: "The lost heir." },
        ],
      }).expect(200);
      await patchKael(player, { backstory: "Raised at sea." }).expect(200);

      const list = await as(player, "get", "/history").expect(200);
      const entry = await as(
        player,
        "get",
        `/history/${list.body.entries[0].id}`,
      ).expect(200);

      const shown = JSON.stringify([list.body, entry.body]);
      expect(shown).toContain("Raised at sea.");
      expect(shown).not.toMatch(/loreum:section|lost heir|section/i);
      expect(entry.body.beforeData.backstory ?? null).toBeNull();
    });

    it("keeps the sections through their AI connection, which can't write one", async () => {
      await saveHeir();
      const call = await mcp(player);

      const saved = await call("entities", {
        update: [{ entitySlug: "kael", description: "Via AI." }],
      });
      const refused = await call("entities", {
        update: [
          {
            entitySlug: "kael",
            description: marker("mine"),
            sections: [{ id: id("mine"), field: "description", body: "x" }],
          },
        ],
      });

      expect(saved.isError).toBe(false);
      expect(saved.text).not.toMatch(/loreum:section|heir/);
      expect(refused.isError).toBe(true);
      expect(markersIn((await storedKael()).description)).toEqual([id("heir")]);
      expect(await storedSections()).toHaveLength(1);
    });
  });

  describe("a granted section", () => {
    const KAEL = text("A sailor.", "Fears storms.");
    const KAEL_TOLD = text(
      "A sailor.",
      "Kael is the lost heir.",
      "Fears storms.",
    );
    let other: Session;
    let councilId: string;
    let feastId: string;
    let velaId: string;

    const reveal = (name: string, set: KnowledgeGrantInput[]) =>
      as(owner, "patch", `/knowledge/section/${id(name)}`)
        .send({ set })
        .expect(200);
    const toMira = (more: Partial<KnowledgeGrantInput> = {}) => ({
      audience: "MEMBER" as const,
      member: { id: memberId },
      ...more,
    });
    const descriptionFor = async (session: Session, entity = "kael") =>
      (await as(session, "get", `/entities/${entity}`).expect(200)).body
        .description;
    const publicDescription = async () =>
      (
        await request(app.getHttpServer())
          .get(`/v1/worlds/${slug}/entities/kael`)
          .expect(200)
      ).body.description;

    beforeEach(async () => {
      const auth = await createAuthenticatedUser(prisma, module, {
        email: "tomas@example.com",
      });
      other = {
        cookie: auth.cookie,
        csrfToken: auth.csrfToken,
        userId: auth.user.id,
      };
      await prisma.worldMember.create({
        data: { projectId, userId: other.userId, role: "PLAYER" },
      });
      await prisma.project.update({
        where: { id: projectId },
        data: { visibility: "PUBLIC" },
      });
      const make = async (path: string, body: object) =>
        (await as(owner, "post", path).send(body).expect(201)).body
          .id as string;
      councilId = await make("/timeline", {
        name: "Council",
        date: "1150-01-01",
      });
      feastId = await make("/timeline", { name: "Feast", date: "1300-01-01" });
      velaId = await make("/entities", { type: "CHARACTER", name: "Vela" });
      await as(owner, "patch", "/players-now")
        .send({ eventId: councilId })
        .expect(200);
      await saveHeir();
    });

    it("is read in place as plain text only by the player it was granted to", async () => {
      await reveal("heir", [toMira()]);

      expect({
        granted: await descriptionFor(player),
        other: await descriptionFor(other),
        public: await publicDescription(),
      }).toEqual({ granted: KAEL_TOLD, other: KAEL, public: KAEL });
    });

    it("isn't shown to the public when every player knows it", async () => {
      await reveal("heir", [{ audience: "ALL_PLAYERS" }]);

      expect({
        other: await descriptionFor(other),
        public: await publicDescription(),
      }).toEqual({ other: KAEL_TOLD, public: KAEL });
    });

    it("is shown once the players reach the event it is known from", async () => {
      await reveal("heir", [toMira({ from: { eventId: feastId } })]);
      const before = await descriptionFor(player);

      await as(owner, "patch", "/players-now")
        .send({ eventId: feastId })
        .expect(200);

      expect([before, await descriptionFor(player)]).toEqual([KAEL, KAEL_TOLD]);
    });

    it("shows nothing in another record that holds a copy of its marker", async () => {
      await reveal("heir", [toMira()]);
      // The API removes such a marker when it saves one; an older release or
      // an undo can still store it.
      await prisma.entity.update({
        where: { id: velaId },
        data: { description: text("A warden.", marker("heir")) },
      });

      expect(await descriptionFor(player, "vela")).toBe("A warden.");
    });

    it("is found by search, backlinks, and picture for who knows it, and for no one while its record is hidden", async () => {
      const image = await as(owner, "post", "/images")
        .attach("file", PNG, { filename: "p.png", contentType: "image/png" })
        .expect(201);
      const orrin = await as(owner, "post", "/entities")
        .send({
          type: "CHARACTER",
          name: "Orrin",
          description: text("A smith.", marker("orrin")),
          sections: [
            {
              id: id("orrin"),
              field: "description",
              body: `The amberglass heir of [[Vela]]. ![](image:${image.body.id})`,
            },
          ],
        })
        .expect(201);
      await reveal("orrin", [toMira()]);
      const seenBy = async (session: Session) => {
        const page = await as(session, "get", "/entities/orrin");
        const search = await as(session, "get", "/search?q=amberglass").expect(
          200,
        );
        const backlinks = await as(
          session,
          "get",
          `/references/backlinks?targetModel=Entity&targetId=${velaId}`,
        ).expect(200);
        const picture = await request(app.getHttpServer())
          .get(`/v1/images/${image.body.id}`)
          .set("Cookie", session.cookie);
        return {
          page: page.status,
          text: page.text.includes("amberglass"),
          search: search.body.results.map((hit: { name: string }) => hit.name),
          backlink: backlinks.text.includes("Orrin"),
          picture: picture.status,
        };
      };
      const nothing = {
        text: false,
        search: [],
        backlink: false,
        picture: 404,
      };

      const open = [await seenBy(player), await seenBy(other)];
      await as(owner, "patch", `/entities/${orrin.body.slug}`)
        .send({ secret: true })
        .expect(200);
      const hidden = await seenBy(player);

      expect(open).toEqual([
        {
          page: 200,
          text: true,
          search: ["Orrin"],
          backlink: true,
          picture: 200,
        },
        { page: 200, ...nothing },
      ]);
      expect(hidden).toEqual({ page: 404, ...nothing });
    });

    it("keeps its grants when its words, its place in the field, or the name of a record it links change", async () => {
      await reveal("heir", [toMira()]);
      const { grants } = (
        await as(owner, "get", `/knowledge/section/${id("heir")}`).expect(200)
      ).body;

      await patchKael(owner, {
        description: text(marker("heir"), "A sailor.", "Fears storms."),
        sections: [
          {
            id: id("heir"),
            field: "description",
            body: "Sworn to [[Vela]].",
          },
        ],
      }).expect(200);
      await as(owner, "patch", "/entities/vela")
        .send({ name: "Queen Vela" })
        .expect(200);

      const after = await as(
        owner,
        "get",
        `/knowledge/section/${id("heir")}`,
      ).expect(200);
      expect(grants).toHaveLength(1);
      expect(after.body.grants).toEqual(grants);
      expect(await descriptionFor(player)).toBe(
        text("Sworn to [[Queen Vela]].", "A sailor.", "Fears storms."),
      );
    });

    it("comes back shared with nobody when its deletion, or its record's, is undone", async () => {
      await reveal("heir", [toMira()]);

      await patchKael(owner, {
        description: "Gone.",
        sections: [heirListed],
      }).expect(200);
      await undoLatest(owner);
      const sectionUndone = await descriptionFor(player);
      await reveal("heir", [toMira()]);
      const sharedAgain = await descriptionFor(player);
      await as(owner, "delete", "/entities/kael").expect(204);
      await undoLatest(owner);

      expect(sectionUndone).toBe(KAEL);
      expect(sharedAgain).toBe(KAEL_TOLD);
      expect(await descriptionFor(player)).toBe(KAEL);
      expect(await prisma.knowledgeGrant.count()).toBe(0);
    });

    it("is kept, as is one they can't see, when the player edits around both, and can't be changed by them", async () => {
      await patchKael(owner, {
        description: text(
          "A sailor.",
          marker("heir"),
          marker("plan"),
          "Fears storms.",
        ),
        sections: [
          { id: id("plan"), field: "description", body: "Will be betrayed." },
        ],
      }).expect(200);
      await reveal("heir", [toMira()]);
      const before = await storedSections();

      const saved = await patchKael(player, {
        description: text(
          "A captain.",
          "Kael is the lost heir.",
          "Fears storms.",
        ),
      }).expect(200);
      const refused = await patchKael(player, {
        description: text("A captain.", "Kael is nobody.", "Fears storms."),
      }).expect(403);

      expect(saved.body.description).toBe(
        text("A captain.", "Kael is the lost heir.", "Fears storms."),
      );
      expect(refused.body.message).toMatch(/shared with you to read/);
      expect((await storedKael()).description).toBe(
        text("A captain.", marker("heir"), marker("plan"), "Fears storms."),
      );
      expect(await storedSections()).toEqual(before);
      expect(await prisma.knowledgeGrant.count()).toBe(1);
    });
  });

  describe("a player's save that names the text they were shown", () => {
    const CHANGED = {
      statusCode: 409,
      message:
        "This text changed since you opened it. Copy your changes, then reload the page.",
    };
    const SHOWN = text("A sailor.", "Kael is the lost heir.", "Fears storms.");
    const EDITED = text("A sailor.", "Kael is the lost heir.", "Fears fire.");
    const reveal = () =>
      as(owner, "patch", `/knowledge/section/${id("heir")}`)
        .send({ set: [{ audience: "MEMBER", member: { id: memberId } }] })
        .expect(200);

    it.each<[string, () => PromiseLike<unknown>]>([
      [
        "the section was taken back from them",
        () =>
          as(owner, "patch", `/knowledge/section/${id("heir")}`)
            .send({
              remove: [{ audience: "MEMBER", member: { id: memberId } }],
            })
            .expect(200),
      ],
      ["the section's words changed", () => saveHeir("Kael is nobody's heir.")],
      [
        "the open text changed",
        () =>
          patchKael(owner, {
            description: text("A smith.", marker("heir"), "Fears storms."),
          }).expect(200),
      ],
    ])("is refused and changes nothing when %s", async (_what, change) => {
      await saveHeir();
      await reveal();
      await change();
      const before = [await storedKael(), await storedSections()];

      const refused = await patchKael(player, {
        // Also a new name: its own refusals mustn't replace this one.
        name: "Kael the Red",
        description: EDITED,
        shownTexts: { description: SHOWN },
      });

      expect(refused.body).toMatchObject(CHANGED);
      expect([await storedKael(), await storedSections()]).toEqual(before);
    });

    it("is saved when they read the same text, whatever changed that they can't see", async () => {
      const image = await as(owner, "post", "/images")
        .attach("file", PNG, { filename: "p.png", contentType: "image/png" })
        .expect(201);
      const heir = `Kael is the lost heir. ![](image:${image.body.id})`;
      await saveHeir(heir);
      await reveal();
      const shown = (await as(player, "get", "/entities/kael")).body;
      await patchKael(owner, {
        description: text(
          "A sailor.",
          marker("heir"),
          marker("plan"),
          "Fears storms.",
        ),
        notes: "The GM's own.",
        sections: [
          { id: id("plan"), field: "description", body: "Will be betrayed." },
        ],
      }).expect(200);

      await patchKael(player, {
        description: text("A sailor.", heir, "Fears fire."),
        backstory: "Raised at sea.",
        shownTexts: {
          description: shown.description,
          backstory: shown.backstory ?? "",
        },
      }).expect(200);

      expect(await storedKael()).toEqual({
        description: text(
          "A sailor.",
          marker("heir"),
          marker("plan"),
          "Fears fire.",
        ),
        backstory: "Raised at sea.",
        notes: "The GM's own.",
      });
    });

    it("is refused for a field that can't be compared", async () => {
      const refused = await patchKael(player, {
        description: "A captain.",
        shownTexts: { descripton: "" },
      }).expect(400);

      expect(refused.body.message).toMatch(/descripton/);
      expect((await storedKael()).description).toBeNull();
    });

    it("is refused the same way through their AI connection", async () => {
      await saveHeir();
      await reveal();
      const call = await mcp(player);
      await saveHeir("Kael is nobody's heir.");
      const update = (shown: string) =>
        call("entities", {
          update: [
            {
              entitySlug: "kael",
              description: text(
                "A sailor.",
                "Kael is nobody's heir.",
                "Fears fire.",
              ),
              shownTexts: { description: shown },
            },
          ],
        });

      const stale = await update(SHOWN);
      const current = await update(
        text("A sailor.", "Kael is nobody's heir.", "Fears storms."),
      );

      expect(stale).toMatchObject({
        isError: true,
        text: expect.stringContaining(CHANGED.message),
      });
      expect(current.isError).toBe(false);
      expect((await storedKael()).description).toBe(
        text("A sailor.", marker("heir"), "Fears fire."),
      );
    });
  });

  /*
   * A change saved between two steps of a read: the rows are written straight
   * to the database, so the API still has the grants from before it cached.
   */
  describe("a section rewritten as it is taken back", () => {
    beforeEach(async () => {
      await as(owner, "post", "/entities")
        .send({ type: "CHARACTER", name: "Vela" })
        .expect(201);
      const council = await as(owner, "post", "/timeline")
        .send({ name: "Council", date: "1150-01-01" })
        .expect(201);
      await as(owner, "patch", "/players-now")
        .send({ eventId: council.body.id })
        .expect(200);
      await saveHeir("Sworn to [[Vela]], the amberglass queen.");
      await as(owner, "patch", `/knowledge/section/${id("heir")}`)
        .send({
          set: [
            {
              audience: "MEMBER",
              member: { id: memberId },
              from: { date: "1100-01-01" },
            },
          ],
        })
        .expect(200);
    });

    const reads = async () => {
      const vela = await prisma.entity.findFirstOrThrow({
        where: { projectId, slug: "vela" },
      });
      const [page, search, backlinks] = [
        await as(player, "get", "/entities/kael").expect(200),
        await as(player, "get", "/search?q=amberglass").expect(200),
        await as(
          player,
          "get",
          `/references/backlinks?targetModel=Entity&targetId=${vela.id}`,
        ).expect(200),
      ];
      return {
        page: page.body.description,
        found: search.body.results.length,
        backlink: backlinks.text.includes("amberglass"),
      };
    };

    it.each<[string, () => PromiseLike<unknown>]>([
      ["its grant is deleted", () => prisma.knowledgeGrant.deleteMany()],
      [
        "its grant starts later",
        () =>
          prisma.knowledgeGrant.updateMany({
            data: { fromDate: "1200-01-01" },
          }),
      ],
      [
        "the players' present moves back",
        () => prisma.timelineEvent.updateMany({ data: { date: "1000-01-01" } }),
      ],
    ])("shows none of its new words when %s", async (_what, takeBack) => {
      const before = await reads();

      await takeBack();
      await prisma.textSection.update({
        where: { id: id("heir") },
        data: { body: "The amberglass throne is a lie." },
      });

      expect(before).toEqual({
        page: text(
          "A sailor.",
          "Sworn to [[Vela]], the amberglass queen.",
          "Fears storms.",
        ),
        found: 1,
        backlink: true,
      });
      expect(await reads()).toEqual({
        page: text("A sailor.", "Fears storms."),
        found: 0,
        backlink: false,
      });
    });
  });

  describe("links and search", () => {
    let velaId: string;

    beforeEach(async () => {
      const vela = await as(owner, "post", "/entities")
        .send({ type: "CHARACTER", name: "Vela" })
        .expect(201);
      velaId = vela.body.id;
      await saveHeir("Sworn to [[Vela]], the amberglass queen.");
    });

    it("indexes a link in a section with the section, and shows its backlink only to authors", async () => {
      const rows = await prisma.contentReference.findMany({
        where: { projectId, sectionId: { not: null } },
        select: { sectionId: true, sourceId: true },
      });
      const backlinks = async (session: Session) =>
        JSON.stringify(
          (
            await as(
              session,
              "get",
              `/references/backlinks?targetModel=Entity&targetId=${velaId}`,
            )
          ).body,
        );

      expect(rows).toEqual([{ sectionId: id("heir"), sourceId: kaelId }]);
      expect(await backlinks(owner)).toContain("amberglass");
      expect(await backlinks(player)).not.toMatch(/Kael|kael|amberglass/);
    });

    it("rewrites the link in a section when the record is renamed, and undo puts it back", async () => {
      await as(owner, "patch", "/entities/vela")
        .send({ name: "Queen Vela" })
        .expect(200);
      const renamed = await storedSections();
      await undoLatest(owner);

      expect(renamed[0]!.body).toBe(
        "Sworn to [[Queen Vela]], the amberglass queen.",
      );
      expect((await storedSections())[0]!.body).toBe(
        "Sworn to [[Vela]], the amberglass queen.",
      );
    });

    it("rewrites the link in the section of an event and a lore article, whose words can then be edited", async () => {
      const section = (name: string, field: string, body: string) => ({
        sections: [{ id: id(name), field, body }],
      });
      const event = await as(owner, "post", "/timeline")
        .send({
          name: "Harvest",
          date: "1100-01-01",
          description: marker("harvest"),
          ...section("harvest", "description", "[[Vela]] hides."),
        })
        .expect(201);
      await as(owner, "post", "/lore")
        .send({
          title: "Tides",
          content: marker("tides"),
          ...section("tides", "content", "[[Vela]] sings."),
        })
        .expect(201);

      await as(owner, "patch", "/entities/vela")
        .send({ name: "Queen Vela" })
        .expect(200);
      const renamed = await storedSections();
      const editedEvent = await as(owner, "patch", `/timeline/${event.body.id}`)
        .send(section("harvest", "description", "She hides."))
        .expect(200);
      const editedLore = await as(owner, "patch", "/lore/tides")
        .send(section("tides", "content", "She sings."))
        .expect(200);

      expect(
        renamed.map((row) => row.body).filter((body) => !/Sworn/.test(body)),
      ).toEqual(["[[Queen Vela]] hides.", "[[Queen Vela]] sings."]);
      expect([
        editedEvent.body.sections[0].body,
        editedLore.body.sections[0].body,
      ]).toEqual(["She hides.", "She sings."]);
    });

    it("finds a section's words for an author only, the text around it for a player too, and a marker for no one", async () => {
      const find = async (session: Session, q: string) =>
        (
          await as(session, "get", `/search?q=${encodeURIComponent(q)}`).expect(
            200,
          )
        ).body.results.map(
          (hit: { title?: string; name?: string }) => hit.name ?? hit.title,
        );

      expect({
        author: await find(owner, "amberglass"),
        player: await find(player, "amberglass"),
        authorOpenText: await find(owner, "storms"),
        playerOpenText: await find(player, "storms"),
        authorMarker: await find(owner, "loreum:section"),
        playerMarker: await find(player, "loreum:section"),
      }).toEqual({
        author: ["Kael"],
        player: [],
        authorOpenText: ["Kael"],
        playerOpenText: ["Kael"],
        authorMarker: [],
        playerMarker: [],
      });
    });
  });

  it("tells authors, and nobody else, whether they can create sections", async () => {
    const flagFor = async (
      session: Session,
      headers: Record<string, string> = {},
    ) =>
      (await as(session, "get", "").set(headers).expect(200)).body
        .secretSectionsEnabled;
    const patched = await as(owner, "patch", "")
      .send({ description: "Salt." })
      .expect(200);
    const seen = {
      author: await flagFor(owner),
      patched: patched.body.secretSectionsEnabled,
      player: await flagFor(player),
      viewingAsPlayer: await flagFor(owner, { "Loreum-View-As": memberId }),
    };
    delete process.env.SECRET_SECTIONS_ENABLED;

    expect({ ...seen, turnedOff: await flagFor(owner) }).toEqual({
      author: true,
      patched: true,
      player: undefined,
      viewingAsPlayer: undefined,
      turnedOff: false,
    });
  });

  it("writes and reads sections through an author's AI connection in the same shape", async () => {
    const call = await mcp(owner);
    const section = {
      id: id("tides"),
      field: "content",
      body: "The tide is alive.",
    };

    const written = await call("lore", {
      create_articles: [
        {
          title: "Tides",
          content: text("Salt.", marker("tides")),
          sections: [section],
        },
      ],
    });
    const read = await call("get_lore_article", { articleSlug: "tides" });
    const fetched = await call("fetch", { id: "lore:tides" });

    expect(written).toMatchObject({ isError: false });
    expect(JSON.parse(read.text)).toMatchObject({
      content: text("Salt.", marker("tides")),
      sections: [{ ...section, grantCount: 0 }],
    });
    expect(fetched.text).toContain("The tide is alive.");
    expect(fetched.text).not.toContain("loreum:section");
  });

  it("includes the sections in a project export", async () => {
    await saveHeir();

    const res = await as(owner, "get", "/export").expect(200);

    expect(JSON.stringify(res.body)).toContain("Kael is the lost heir.");
  });
});

function markersIn(value: string | null): string[] {
  return [...(value ?? "").matchAll(/loreum:section (\w+)/g)].map(
    (match) => match[1]!,
  );
}
