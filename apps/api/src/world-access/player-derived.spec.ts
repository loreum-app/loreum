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
import { INestApplication } from "@nestjs/common";
import { getQueueToken } from "@nestjs/bullmq";
import { EventEmitter2 } from "@nestjs/event-emitter";
import type { Queue } from "bullmq";
import { TestingModule } from "@nestjs/testing";
import request from "supertest";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { lockWorld } from "../audit/record-snapshot";
import { WORLD_READ_ONLY_MESSAGE } from "../billing/entitlements.service";
import { Visibility } from "./visibility";
import { VisibilityVersions } from "./visibility-versions";
import { PrismaClientKnownRequestError } from "../../generated/prisma/internal/prismaNamespace";
import { SharedRedis } from "../redis/shared-redis";
import { PURGE_IMAGE_CACHE_EVENT } from "../images/edge-cache-purger";
import { PrismaService } from "../prisma/prisma.service";
import { RedisThrottlerStorage } from "../throttle/redis-throttler-storage";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { allowIncompleteEntries } from "../test/history-coverage";
import { TestMcpClient } from "../test/mcp-client";

/*
 * Values the API derives from records, which a player must not be able to
 * use to learn about hidden ones: calculated sheet values, link checks,
 * former addresses, history, name checks, "not found" answers, counts,
 * periods, tags, and cached pictures. What a player reads directly is the
 * canary leak test's (canary-leak.spec.ts).
 */

type Session = { cookie: string; csrfToken: string; userId: string };

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFElEQVR4nGM8ISfHAAZMEIqBgQEAEy4BCM4gtFgAAAAASUVORK5CYII=",
  "base64",
);

describe("What players can derive (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let owner: Session;
  let player: Session;
  let slug: string;
  let projectId: string;
  let memberId: string;
  let kaelId: string;
  let weaponsId: string;

  const as = (
    session: Session | null,
    method: "get" | "post" | "patch" | "put" | "delete",
    path: string,
  ) => {
    const req = request(app.getHttpServer())[method](path);
    return session
      ? req.set("Cookie", session.cookie).set("x-csrf-token", session.csrfToken)
      : req;
  };
  const world = (path: string) => `/v1/projects/${slug}${path}`;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  afterEach(() => {
    delete process.env.COLLABORATION_ENABLED;
  });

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
    const created = await as(owner, "post", "/v1/projects")
      .send({ name: "Saltmere" })
      .expect(201);
    slug = created.body.slug;
    projectId = created.body.id;
    const weapons = await as(owner, "post", world("/entity-types"))
      .send({
        name: "Weapons",
        fieldSchema: [{ key: "damage", label: "Damage", type: "number" }],
      })
      .expect(201);
    weaponsId = weapons.body.id;
    await as(owner, "put", world("/entity-schemas/CHARACTER"))
      .send({
        fieldSchema: [
          {
            key: "weapon",
            label: "Weapon",
            type: "entity_ref",
            entityTypeId: weaponsId,
          },
          {
            key: "weapon_damage",
            label: "Weapon damage",
            type: "calculated",
            formula: "weapon.damage",
          },
        ],
      })
      .expect(200);
    await as(owner, "post", world("/entities"))
      .send({
        type: "ITEM",
        name: "Hidden Blade",
        secret: true,
        item: { itemTypeId: weaponsId, fields: { damage: 7_340_129_655 } },
      })
      .expect(201);
    const kael = await as(owner, "post", world("/entities"))
      .send({
        type: "CHARACTER",
        name: "Kael",
        character: { customFields: { weapon: "hidden-blade" } },
      })
      .expect(201);
    kaelId = kael.body.id;
    await as(owner, "post", world("/entities"))
      .send({ type: "CHARACTER", name: "Orrin", secret: true })
      .expect(201);
    await prisma.project.update({
      where: { id: projectId },
      data: { publicUntilDate: "1500-01-01", visibility: "PUBLIC" },
    });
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

  async function mcp(session: Session) {
    const { key } = await module
      .get(ApiKeysService)
      .create(projectId, session.userId, {
        name: "mcp",
        permissions: "READ_WRITE",
      });
    const client = new TestMcpClient(app, `/v1/mcp/${slug}`, key);
    await client.initialize();
    return client;
  }

  describe("calculated values", () => {
    it("read a secret linked record as empty for the player", async () => {
      const res = await as(player, "get", world("/entities/kael")).expect(200);

      expect(res.body.calculated).toEqual({
        weapon_damage: { value: null, display: "" },
      });
    });

    it("read a secret linked record as empty through MCP get_entity", async () => {
      const client = await mcp(player);

      const { message } = await client.rpc("tools/call", {
        name: "get_entity",
        arguments: { entitySlug: "kael" },
      });
      const text = JSON.stringify(message);

      expect(message?.result?.isError).toBeFalsy();
      expect(text).not.toContain("7340129655");
    });
  });

  describe("link values a player writes", () => {
    it("answer a secret record exactly as a missing one", async () => {
      const send = (weapon: string) =>
        as(player, "patch", world("/entities/kael")).send({
          character: { customFields: { weapon } },
        });

      const hidden = await send("orrin");
      const missing = await send("nobody-at-all");

      expect([hidden.status, missing.status]).toEqual([400, 400]);
      expect(hidden.body.message.replace("orrin", "X")).toBe(
        missing.body.message.replace("nobody-at-all", "X"),
      );
    });

    it("name a record by the address the player knows, and answer its later one as a missing one", async () => {
      await as(owner, "put", world("/entity-schemas/CHARACTER"))
        .send({
          fieldSchema: [{ key: "mentor", label: "Mentor", type: "entity_ref" }],
        })
        .expect(200);
      const mentorId = await laterRenamed();
      const send = (mentor: string) =>
        as(player, "patch", world("/entities/kael")).send({
          character: { customFields: { mentor } },
        });

      const later = await send("darth-vader");
      const missing = await send("nobody-at-all");
      const known = await send("anakin");

      expect(later.status).toBe(400);
      expect(later.body.message.replace("darth-vader", "X")).toBe(
        missing.body.message.replace("nobody-at-all", "X"),
      );
      expect(known.status).toBe(200);
      expect(known.body.character.customFields).toEqual({
        mentor: mentorId,
        weapon: null,
      });
    });
  });

  /** A character that readers know as Anakin and that is later Darth Vader. */
  async function laterRenamed() {
    const entity = await as(owner, "post", world("/entities"))
      .send({
        type: "CHARACTER",
        name: "Darth Vader",
        names: [
          {
            name: "Anakin",
            start: { date: "1000-01-01" },
            end: { date: "1800-01-01" },
          },
        ],
      })
      .expect(201);
    return entity.body.id as string;
  }

  describe("addresses", () => {
    it("answer a write to a record's later address as one to a missing record", async () => {
      await laterRenamed();
      const answers = async (address: string) => {
        const writes = [
          await as(player, "patch", world(`/entities/${address}`)).send({
            summary: "Mine.",
          }),
          await as(player, "post", world(`/entities/${address}/images`)).send({
            imageId: "cm0000000000000000000000",
          }),
        ];
        return writes.map(({ status, body }) => [status, body.message]);
      };

      const missing = await answers("nobody-at-all");

      expect(missing.map(([status]) => status)).toEqual([404, 404]);
      expect(await answers("darth-vader")).toEqual(missing);
      expect((await answers("anakin")).map(([status]) => status)).toEqual([
        403, 403,
      ]);
    });

    it("answer a comment on a record's later address as one on a missing record", async () => {
      await laterRenamed();
      const client = await mcp(player);
      const comments = async (record: string) => {
        const { ok, text } = await client.call("list_comments", {
          kind: "entity",
          record,
        });
        return { ok, text };
      };

      const missing = await comments("nobody-at-all");

      expect(missing.ok).toBe(false);
      expect(await comments("darth-vader")).toEqual(missing);
      expect((await comments("anakin")).ok).toBe(true);
    });

    it("leave a secret former name out of the player's entity", async () => {
      await as(owner, "post", world("/entities"))
        .send({ type: "CHARACTER", name: "Shadow" })
        .expect(201);
      await as(owner, "patch", world("/entities/shadow"))
        .send({ name: "Ben" })
        .expect(200);
      await as(owner, "patch", world("/entities/ben"))
        .send({ namesPatch: { add: [{ name: "Shadow", secret: true }] } })
        .expect(200);

      const res = await as(player, "get", world("/entities/ben")).expect(200);

      expect(res.body.formerSlugs).toEqual([]);
      await as(player, "get", world("/entities/shadow")).expect(404);
    });

    it("don't follow an other name that starts after the cutoff, for players, the public, and MCP", async () => {
      const anakin = await as(owner, "post", world("/entities"))
        .send({ type: "CHARACTER", name: "Anakin" })
        .expect(201);
      await prisma.entityName.create({
        data: {
          entityId: anakin.body.id,
          name: "Darth Vader",
          slug: "darth-vader",
          position: 0,
          startDate: "1800-01-01",
        },
      });
      const client = await mcp(player);

      await as(player, "get", world("/entities/darth-vader")).expect(404);
      await as(null, "get", `/v1/worlds/${slug}/entities/darth-vader`).expect(
        404,
      );
      const { message } = await client.rpc("tools/call", {
        name: "get_entity",
        arguments: { entitySlug: "darth-vader" },
      });
      const text = JSON.stringify(message);
      expect(message?.result?.isError).toBe(true);
      expect(text).toContain("Not found");
      expect(text).not.toContain("Anakin");
    });
  });

  describe("names that start at a secret event", () => {
    let coupId: string;

    /** The names and addresses a reader is given, in reads that list them. */
    const namesRead = async (session: Session | null) => {
      const root = session ? world("") : `/v1/worlds/${slug}`;
      const paths = ["/entities", ...(session ? [] : ["/search-index"])];
      const bodies = [];
      for (const path of paths) {
        bodies.push((await as(session, "get", root + path).expect(200)).body);
      }
      const text = JSON.stringify(bodies);
      return [
        "Ser Oren",
        "ser-oren",
        "Usurper Oren",
        "usurper-oren",
        "Prince Aldric",
        "prince-aldric",
        "Exile Aldric",
        "exile-aldric",
        "King Aldric",
        "king-aldric",
      ].filter((name) => text.includes(`"${name}"`));
    };
    const statusAt = async (session: Session | null, address: string) => {
      const root = session ? world("") : `/v1/worlds/${slug}`;
      return (await as(session, "get", `${root}/entities/${address}`)).status;
    };

    // The story is shown up to 1500, and the secret coup is in 1300.
    beforeEach(async () => {
      const event = async (name: string, date: string, secret = false) =>
        (
          await as(owner, "post", world("/timeline"))
            .send({ name, date, sortOrder: 1, secret })
            .expect(201)
        ).body.id as string;
      coupId = await event("Coup", "1300-01-01", true);
      const returnId = await event("Return", "1800-01-01");
      for (const [name, names] of [
        ["Ser Oren", [{ name: "Usurper Oren", start: { eventId: coupId } }]],
        // Called King only from the return on, after the shown story.
        [
          "King Aldric",
          [
            { name: "Prince Aldric", end: { eventId: coupId } },
            {
              name: "Exile Aldric",
              start: { eventId: coupId },
              end: { eventId: returnId },
            },
          ],
        ],
      ] as const) {
        await as(owner, "post", world("/entities"))
          .send({ type: "CHARACTER", name, names })
          .expect(201);
      }
    });

    it.each([
      ["a signed-out reader", () => null],
      ["a player", () => player],
    ])(
      "aren't shown to %s, who sees the last name from before the event",
      async (_who, session) => {
        expect(await namesRead(session())).toEqual([
          "Ser Oren",
          "ser-oren",
          "Prince Aldric",
          "prince-aldric",
        ]);
        for (const [address, status] of [
          ["ser-oren", 200],
          ["usurper-oren", 404],
          ["prince-aldric", 200],
          ["exile-aldric", 404],
          ["king-aldric", 404],
        ] as const) {
          expect(await statusAt(session(), address), address).toBe(status);
        }
      },
    );

    it("are shown to a player who was told of the event", async () => {
      await prisma.knowledgeGrant.create({
        data: {
          projectId,
          timelineEventId: coupId,
          audience: "MEMBER",
          memberId,
        },
      });
      await module.get(VisibilityVersions).changed(projectId);

      expect(await namesRead(player)).toEqual([
        "Usurper Oren",
        "usurper-oren",
        // An earlier name of the character called Exile Aldric.
        "Prince Aldric",
        "Exile Aldric",
        "exile-aldric",
      ]);
    });
  });

  describe("history", () => {
    it("doesn't show another character's secrets after the player's rename rewrote a link in them", async () => {
      await as(owner, "post", world("/entities"))
        .send({
          type: "CHARACTER",
          name: "Vela",
          secrets: "Vela plans to betray [[Kael]] at dawn.",
        })
        .expect(201);

      await as(player, "patch", world("/entities/kael"))
        .send({ name: "Kael Storm" })
        .expect(200);
      const res = await as(player, "get", world("/history")).expect(200);

      expect(JSON.stringify(res.body)).not.toContain("betray");
      // Nor how many records the rename changed.
      expect(
        res.body.entries.map((entry: { undoes: unknown }) => entry.undoes),
      ).toEqual([null]);
    });

    it("lets the player undo their own rename and the links it rewrote", async () => {
      await as(owner, "post", world("/entities"))
        .send({
          type: "CHARACTER",
          name: "Vela",
          description: "Vela trusts [[Kael]].",
        })
        .expect(201);
      await as(player, "patch", world("/entities/kael"))
        .send({ name: "Kael Storm" })
        .expect(200);
      const entries = await prisma.ledgerEntry.findMany({
        where: { projectId, actorUserId: player.userId },
        select: { id: true, operationId: true },
      });
      const opener = entries.find((e) => e.id === e.operationId) ?? entries[0]!;

      await as(player, "post", world(`/history/${opener.id}/undo`)).expect(200);

      const kael = await prisma.entity.findUniqueOrThrow({
        where: { id: kaelId },
      });
      expect(kael.name).toBe("Kael");
    });
  });

  describe("undoing a rename", () => {
    it("is allowed when the new name has a colon that isn't after a kind of record", async () => {
      await as(owner, "post", world("/lore"))
        .send({ title: "Harbor", content: "Ask [[Kael]]." })
        .expect(201);
      await as(player, "patch", world("/entities/kael"))
        .send({ name: "Unit 7: Sable" })
        .expect(200);
      const rename = await prisma.ledgerEntry.findFirstOrThrow({
        where: { projectId, targetId: kaelId, operation: "UPDATE" },
        orderBy: { sequence: "desc" },
      });

      await as(player, "post", world(`/history/${rename.id}/undo`)).expect(200);

      const harbor = await prisma.loreArticle.findFirstOrThrow({
        where: { title: "Harbor" },
      });
      expect(harbor.content).toBe("Ask [[Kael]].");
    });

    /** The player's rename of Kael, which rewrites the link in Vela. */
    async function renameKael() {
      await as(owner, "post", world("/entities"))
        .send({
          type: "CHARACTER",
          name: "Vela",
          description: "Vela trusts [[Kael]].",
        })
        .expect(201);
      await as(player, "patch", world("/entities/kael"))
        .send({ name: "Kael Storm" })
        .expect(200);
      const entries = await prisma.ledgerEntry.findMany({
        where: { projectId, actorUserId: player.userId },
        select: {
          id: true,
          operationId: true,
          targetModel: true,
          targetId: true,
          afterData: true,
        },
      });
      const opener = entries.find((e) => e.id === e.operationId)!;
      const rewrite = entries.find((e) => e.targetId !== kaelId)!;
      return { opener, rewrite };
    }

    it("is refused for one of the rename's link rewrites alone", async () => {
      const { rewrite } = await renameKael();

      await as(player, "post", world(`/history/${rewrite.id}/undo`)).expect(
        403,
      );
    });

    it("answers the player with the undo entry as their history shows it", async () => {
      const { opener } = await renameKael();

      const undo = await as(
        player,
        "post",
        world(`/history/${opener.id}/undo`),
      ).expect(200);
      const listed = await as(
        player,
        "get",
        world(`/history/${undo.body.id}`),
      ).expect(200);

      expect(undo.body).toEqual({ ...listed.body, notices: [] });
      expect(undo.body.targetId).toBe(kaelId);
      expect(JSON.stringify(undo.body)).not.toContain("trusts");
    });

    it("is refused when a link rewrite in it also changed another field", async () => {
      const { opener, rewrite } = await renameKael();
      await prisma.ledgerEntry.update({
        where: { id: rewrite.id },
        data: {
          afterData: {
            ...(rewrite.afterData as Record<string, unknown>),
            summary: "Changed along with the link.",
          },
        },
      });

      await as(player, "post", world(`/history/${opener.id}/undo`)).expect(403);
    });

    it("is refused when the operation also changed the world", async () => {
      const { opener } = await renameKael();
      await prisma.ledgerEntry.create({
        data: {
          projectId,
          operationId: opener.id,
          operation: "UPDATE",
          targetModel: "Project",
          targetId: projectId,
          beforeData: { name: "Saltmere", visibility: "PUBLIC" },
          afterData: { name: "Saltmere", visibility: "PRIVATE" },
          actorType: "user",
          actorId: player.userId,
          actorUserId: player.userId,
        },
      });

      await as(player, "post", world(`/history/${opener.id}/undo`)).expect(403);
    });
  });

  describe("names", () => {
    it("refuse a name a secret record has with the same answer as a visible one's, and leave links alone", async () => {
      await as(owner, "post", world("/entities"))
        .send({ type: "CHARACTER", name: "Vela" })
        .expect(201);
      await as(owner, "post", world("/lore"))
        .send({ title: "Harbor Tales", content: "Ask [[Kael]]." })
        .expect(201);
      const rename = async (body: object) => {
        const res = await as(player, "patch", world("/entities/kael")).send(
          body,
        );
        return [res.status, res.body.message];
      };

      const answers = [
        await rename({ name: "Orrin" }),
        await rename({ name: "orrin" }),
        await rename({ name: "Vela" }),
        await rename({ name: "Harbor Tales" }),
        await rename({ names: [{ name: "Orrin" }] }),
      ];
      const lore = await prisma.loreArticle.findFirstOrThrow({
        where: { projectId, slug: "harbor-tales" },
      });

      expect(answers).toEqual(Array(5).fill([400, "Choose a different name."]));
      expect(lore.content).toBe("Ask [[Kael]].");
    });

    it("accept a name only records that links can't reach have", async () => {
      await as(owner, "post", world("/timeline/eras"))
        .send({ name: "Age of Storms", startDate: 0, endDate: 100 })
        .expect(201);

      const res = await as(player, "patch", world("/entities/kael"))
        .send({ name: "Age of Storms" })
        .expect(200);

      expect(res.body.name).toBe("Age of Storms");
    });

    it("tell the world's authors, and not the player, about a refused name", async () => {
      const playerUser = await prisma.user.findUniqueOrThrow({
        where: { id: player.userId },
        select: { name: true, username: true },
      });

      await as(player, "patch", world("/entities/kael"))
        .send({ name: "Orrin" })
        .expect(400);
      const notes = await prisma.memberNote.findMany({
        where: { projectId },
        select: { audience: true, authorUserId: true, title: true, body: true },
      });
      const playerNotes = await as(player, "get", world("/notes")).expect(200);

      expect(notes).toEqual([
        {
          audience: "GM",
          authorUserId: null,
          title: "Refused character name",
          body: `${playerUser.name || playerUser.username} tried to name Kael “Orrin”. Another record can be linked by that name, so Loreum refused it.`,
        },
      ]);
      expect(JSON.stringify(playerNotes.body)).not.toContain("Orrin");
    });

    it("refuse a taken name in a read-only world as read-only, without a note or a count", async () => {
      const client = await mcp(player);
      await prisma.project.update({
        where: { id: projectId },
        data: { readOnlySince: new Date("2026-12-01T00:00:00Z") },
      });
      process.env.BILLING_ENABLED = "true";
      try {
        for (const name of ["Orrin", "Free Name"]) {
          const rest = await as(player, "patch", world("/entities/kael"))
            .send({ name })
            .expect(403);
          expect(rest.body.message).toBe(WORLD_READ_ONLY_MESSAGE);
        }
        const viaMcp = await client.call("entities", {
          update: [{ entitySlug: "kael", name: "Orrin" }],
        });
        expect(viaMcp.ok).toBe(false);
        expect(viaMcp.text).toContain(WORLD_READ_ONLY_MESSAGE);
      } finally {
        process.env.BILLING_ENABLED = "false";
      }
      expect(await prisma.memberNote.count({ where: { projectId } })).toBe(0);

      // The refused names left all 30 of the hour's tests.
      await prisma.project.update({
        where: { id: projectId },
        data: { readOnlySince: null },
      });
      await as(player, "patch", world("/entities/kael"))
        .send({
          namesPatch: {
            add: Array.from({ length: 30 }, (_, i) => ({ name: `Alias ${i}` })),
          },
        })
        .expect(200);
    });

    it("refuse every rename once 30 names have been tested in an hour", async () => {
      const rename = async (name: string) =>
        (await as(player, "patch", world("/entities/kael")).send({ name }))
          .status;

      const tested = [];
      for (let attempt = 0; attempt < 30; attempt++) {
        tested.push(
          await rename(attempt % 2 ? "Orrin" : `Free Name ${attempt}`),
        );
      }
      const next = await as(player, "patch", world("/entities/kael")).send({
        name: "Kael Storm",
      });
      const kael = await prisma.entity.findUniqueOrThrow({
        where: { id: kaelId },
      });

      expect(tested).toEqual(
        Array.from({ length: 30 }, (_, attempt) => (attempt % 2 ? 400 : 200)),
      );
      expect([next.status, next.body.message]).toEqual([
        400,
        "Choose a different name.",
      ]);
      expect(kael.name).toBe("Free Name 28");
    });

    it("count each name one request adds toward the limit", async () => {
      const many = await as(player, "patch", world("/entities/kael")).send({
        namesPatch: {
          add: Array.from({ length: 30 }, (_, i) => ({ name: `Alias ${i}` })),
        },
      });
      const next = await as(player, "patch", world("/entities/kael")).send({
        name: "Kael Storm",
      });

      expect(many.status).toBe(200);
      expect([next.status, next.body.message]).toEqual([
        400,
        "Choose a different name.",
      ]);
    });

    it("refuse a character the player doesn't play before counting any of its names", async () => {
      await as(owner, "post", world("/entities"))
        .send({ type: "CHARACTER", name: "Vela" })
        .expect(201);
      const aliases = Array.from({ length: 30 }, (_, i) => ({
        name: `Alias ${i}`,
      }));

      await as(player, "patch", world("/entities/vela"))
        .send({ namesPatch: { add: aliases } })
        .expect(403);
      const own = await as(player, "patch", world("/entities/kael")).send({
        name: "Kael Storm",
      });

      expect(own.status).toBe(200);
    });

    it("count a name the character secretly has like any other", async () => {
      await prisma.entityName.create({
        data: { entityId: kaelId, name: "Shade", secret: true, position: 0 },
      });

      await as(player, "patch", world("/entities/kael")).send({
        namesPatch: {
          add: [
            { name: "Shade" },
            ...Array.from({ length: 29 }, (_, i) => ({ name: `Alias ${i}` })),
          ],
        },
      });
      const next = await as(player, "patch", world("/entities/kael")).send({
        name: "Kael Storm",
      });

      expect([next.status, next.body.message]).toEqual([
        400,
        "Choose a different name.",
      ]);
    });

    it("test no more names than the limit allows when renames run in parallel", async () => {
      await prisma.entity.createMany({
        data: Array.from({ length: 40 }, (_, i) => ({
          projectId,
          type: "CHARACTER" as const,
          name: `Taken ${i}`,
          slug: `taken-${i}`,
          secret: true,
        })),
      });

      const answers = await Promise.all(
        Array.from({ length: 40 }, async (_, i) => {
          const res = await as(player, "patch", world("/entities/kael")).send({
            name: `Taken ${i}`,
          });
          return [res.status, res.body.message];
        }),
      );
      const checked = await prisma.memberNote.count({ where: { projectId } });

      expect(answers).toEqual(
        Array(40).fill([400, "Choose a different name."]),
      );
      expect(checked).toBe(30);
    });

    describe("given over MCP", () => {
      /** How many names each reservation counted against the player's limit. */
      function reservations() {
        const reserve = vi.spyOn(module.get(RedisThrottlerStorage), "reserve");
        return () =>
          reserve.mock.calls
            .filter(([key]) => key === `${projectId}:${player.userId}`)
            .map(([, names]) => names);
      }

      /** Holds the world, as a large change does, while `work` runs. */
      async function whileWorldIsHeld(work: () => Promise<void>) {
        await prisma.$transaction(
          async (tx) => {
            await lockWorld(tx, projectId);
            await work();
          },
          { timeout: 30_000 },
        );
      }

      const fiveNames = {
        update: [
          {
            entitySlug: "kael",
            namesPatch: {
              add: Array.from({ length: 5 }, (_, i) => ({
                name: `Alias ${i}`,
              })),
            },
          },
        ],
      };

      afterEach(() => {
        vi.restoreAllMocks();
      });

      it("are counted once when the change runs again until a busy world is free", async () => {
        const client = await mcp(player);
        const counted = reservations();
        const attempts = vi.spyOn(prisma, "runInSharedTransaction");

        let change!: ReturnType<TestMcpClient["call"]>;
        await whileWorldIsHeld(async () => {
          change = client.call("entities", fiveNames);
          await vi.waitFor(
            () => expect(attempts.mock.calls.length).toBeGreaterThan(2),
            { timeout: 9_000 },
          );
        });
        const saved = await change;
        const names = await prisma.entityName.findMany({
          where: { entityId: kaelId },
          select: { name: true },
          orderBy: { name: "asc" },
        });

        expect(saved.ok, saved.text).toBe(true);
        expect(names.map(({ name }) => name)).toEqual([
          "Alias 0",
          "Alias 1",
          "Alias 2",
          "Alias 3",
          "Alias 4",
        ]);
        expect(counted()).toEqual([5]);
      });

      it("are counted once, and the player is told to try again, when the world stays busy", async () => {
        const client = await mcp(player);
        const counted = reservations();
        const ledger = module.get(AuditLedgerService);
        const { worldWaitMs } = ledger;
        ledger.worldWaitMs = 500;

        let refused!: Awaited<ReturnType<TestMcpClient["call"]>>;
        try {
          await whileWorldIsHeld(async () => {
            refused = await client.call("entities", fiveNames);
          });
        } finally {
          ledger.worldWaitMs = worldWaitMs;
        }

        expect(refused.ok).toBe(false);
        expect(refused.text).toContain(
          "Another change to this world is in progress. Try again in a moment.",
        );
        expect(counted()).toEqual([5]);
      });

      it("are counted once when two changes in one call give the same name", async () => {
        const client = await mcp(player);
        const counted = reservations();

        const saved = await client.call("entities", {
          update: [
            { entitySlug: "kael", names: [{ name: "Ash" }] },
            {
              entitySlug: "kael",
              names: [{ name: "Ash" }, { name: "Ember" }],
            },
          ],
        });

        expect(saved.ok, saved.text).toBe(true);
        expect(counted()).toEqual([1, 1]);
      });

      it("refuse the item that passes the limit, and save nothing", async () => {
        const client = await mcp(player);
        const add = (count: number, word: string) =>
          Array.from({ length: count }, (_, i) => ({ name: `${word} ${i}` }));

        const refused = await client.call("entities", {
          update: [
            { entitySlug: "kael", namesPatch: { add: add(20, "Alias") } },
            { entitySlug: "kael", namesPatch: { add: add(11, "Title") } },
          ],
        });

        expect(refused.ok).toBe(false);
        expect(JSON.parse(refused.text)).toEqual({
          error:
            "update[1] failed, so nothing was saved: Choose a different name.",
          failed: { list: "update", index: 1 },
        });
        expect(
          await prisma.entityName.count({ where: { entityId: kaelId } }),
        ).toBe(0);
        expect(await prisma.memberNote.count({ where: { projectId } })).toBe(0);
      });

      it("leave the authors one note about a refused name, though the call saves nothing", async () => {
        const client = await mcp(player);
        const playerUser = await prisma.user.findUniqueOrThrow({
          where: { id: player.userId },
          select: { name: true, username: true },
        });

        const refused = await client.call("entities", {
          update: [
            { entitySlug: "kael", summary: "A sailor." },
            { entitySlug: "kael", name: "Orrin" },
          ],
        });
        const notes = await prisma.memberNote.findMany({
          where: { projectId },
          select: {
            audience: true,
            authorUserId: true,
            title: true,
            body: true,
          },
        });
        const kael = await prisma.entity.findUniqueOrThrow({
          where: { id: kaelId },
        });

        expect(refused.ok).toBe(false);
        expect(JSON.parse(refused.text)).toEqual({
          error:
            "update[1] failed, so nothing was saved: Choose a different name.",
          failed: { list: "update", index: 1 },
        });
        expect(notes).toEqual([
          {
            audience: "GM",
            authorUserId: null,
            title: "Refused character name",
            body: `${playerUser.name || playerUser.username} tried to name Kael “Orrin”. Another record can be linked by that name, so Loreum refused it.`,
          },
        ]);
        expect(kael.summary).toBeNull();
      });
    });

    it("keep the character's address when the player renames it", async () => {
      const res = await as(player, "patch", world("/entities/kael"))
        .send({ name: "Kael Storm" })
        .expect(200);

      expect([res.body.name, res.body.slug]).toEqual(["Kael Storm", "kael"]);
    });
  });

  describe("not found", () => {
    it.each([
      ["lore article", "/lore/secret-pact", "/lore/nothing-here"],
      ["entity", "/entities/orrin", "/entities/nobody"],
    ])(
      "is the same for a secret %s and a missing one",
      async (_kind, secretPath, missingPath) => {
        await as(owner, "post", world("/lore"))
          .send({ title: "Secret Pact", content: "x", secret: true })
          .expect(201);

        const hidden = await as(player, "get", world(secretPath));
        const missing = await as(player, "get", world(missingPath));

        expect(hidden.status).toBe(404);
        expect(hidden.body).toEqual(missing.body);
      },
    );

    it("is the same for a secret lore article and a missing one on the public wiki", async () => {
      await as(owner, "post", world("/lore"))
        .send({ title: "Secret Pact", content: "x", secret: true })
        .expect(201);

      const hidden = await as(
        null,
        "get",
        `/v1/worlds/${slug}/lore/secret-pact`,
      );
      const missing = await as(
        null,
        "get",
        `/v1/worlds/${slug}/lore/nothing-here`,
      );

      expect(hidden.status).toBe(404);
      expect(hidden.body).toEqual(missing.body);
    });
  });

  describe("counts", () => {
    it("count only the items the player may see in each type", async () => {
      const res = await as(player, "get", world("/entity-types")).expect(200);

      expect(
        res.body.map((t: { name: string; _count: { items: number } }) => [
          t.name,
          t._count.items,
        ]),
      ).toEqual([["Weapons", 0]]);
    });

    it("keep a type's deletion impact from players", async () => {
      await as(
        player,
        "get",
        world("/entity-types/weapons/deletion-impact"),
      ).expect(403);
    });
  });

  describe("periods", () => {
    it("hide a relationship that starts at a secret event, whose date it would give away", async () => {
      const feast = await prisma.timelineEvent.create({
        data: {
          projectId,
          name: "The Feast",
          date: "1300-01-01",
          sortOrder: 0,
          secret: true,
        },
      });
      await as(owner, "post", world("/entities"))
        .send({ type: "CHARACTER", name: "Vela" })
        .expect(201);
      await as(owner, "post", world("/relationships"))
        .send({
          sourceEntitySlug: "kael",
          targetEntitySlug: "vela",
          label: "Sworn to",
          targetLabel: "Sworn by",
          start: { eventId: feast.id },
        })
        .expect(201);

      const res = await as(player, "get", world("/relationships")).expect(200);

      expect(res.body).toEqual([]);
    });
  });

  describe("tags", () => {
    it("leave out a tag only secret records use", async () => {
      await as(owner, "post", world("/entities"))
        .send({
          type: "CHARACTER",
          name: "Spy",
          secret: true,
          tags: ["poisoner"],
        })
        .expect(201);
      await as(owner, "post", world("/entities"))
        .send({ type: "CHARACTER", name: "Baker", tags: ["townsfolk"] })
        .expect(201);

      const res = await as(player, "get", world("/tags")).expect(200);

      expect(res.body.map((t: { name: string }) => t.name)).toEqual([
        "townsfolk",
      ]);
    });
  });

  describe("pictures", () => {
    it("are purged from the edge cache when the record that showed them is made secret", async () => {
      const image = await as(owner, "post", world("/images"))
        .attach("file", PNG, { filename: "p.png", contentType: "image/png" })
        .expect(201);
      await as(owner, "post", world("/entities"))
        .send({ type: "CHARACTER", name: "Vela" })
        .expect(201);
      await as(owner, "post", world("/entities/vela/images"))
        .send({ imageId: image.body.id })
        .expect(201);
      const purged: string[][] = [];
      const events = module.get(EventEmitter2);
      const listener = (payload: { imageIds: string[] }) =>
        purged.push(payload.imageIds);
      events.on(PURGE_IMAGE_CACHE_EVENT, listener);

      await as(owner, "patch", world("/entities/vela"))
        .send({ secret: true })
        .expect(200);
      events.off(PURGE_IMAGE_CACHE_EVENT, listener);

      expect(purged).toEqual([[image.body.id]]);
    });

    /** Uploads a picture and collects what the edge cache is told to purge. */
    async function watchPurges() {
      const image = await as(owner, "post", world("/images"))
        .attach("file", PNG, { filename: "p.png", contentType: "image/png" })
        .expect(201);
      const purged: string[][] = [];
      const events = module.get(EventEmitter2);
      const listener = (payload: { imageIds: string[] }) =>
        purged.push(payload.imageIds);
      events.on(PURGE_IMAGE_CACHE_EVENT, listener);
      return {
        imageId: image.body.id as string,
        purged,
        stop: () => events.off(PURGE_IMAGE_CACHE_EVENT, listener),
      };
    }

    it("are purged when a story cutoff change hides the event that showed them", async () => {
      const watch = await watchPurges();
      await as(owner, "post", world("/timeline"))
        .send({
          name: "The Storm",
          date: "1400-01-01",
          description: `![The storm](image:${watch.imageId})`,
        })
        .expect(201);
      watch.purged.length = 0;

      await as(owner, "put", `/v1/projects/${slug}/timeline-config`)
        .send({ publicUntil: { date: "1300-01-01" } })
        .expect(200);
      watch.stop();

      expect(watch.purged).toEqual([[watch.imageId]]);
    });

    it("are purged when an event moves past the cutoff, hiding the lore article tied to it", async () => {
      const watch = await watchPurges();
      const event = await as(owner, "post", world("/timeline"))
        .send({ name: "The Storm", date: "1400-01-01" })
        .expect(201);
      await as(owner, "post", world("/lore"))
        .send({
          title: "Storm Tales",
          content: `![The storm](image:${watch.imageId})`,
          timelineEventId: event.body.id,
        })
        .expect(201);
      watch.purged.length = 0;

      await as(owner, "patch", world(`/timeline/${event.body.id}`))
        .send({ date: "1600-01-01" })
        .expect(200);
      watch.stop();

      expect(watch.purged).toEqual([[watch.imageId]]);
    });

    it("are purged when an undo brings back a cutoff that hides the event showing them", async () => {
      const watch = await watchPurges();
      await as(owner, "post", world("/timeline"))
        .send({
          name: "The Storm",
          date: "1400-01-01",
          description: `![The storm](image:${watch.imageId})`,
        })
        .expect(201);
      const cutoff = (date: string) =>
        as(owner, "put", `/v1/projects/${slug}/timeline-config`)
          .send({ publicUntil: { date } })
          .expect(200);
      await cutoff("1300-01-01");
      await cutoff("1450-01-01");
      const shown = await prisma.ledgerEntry.findFirstOrThrow({
        where: { projectId, targetModel: "Project" },
        orderBy: { sequence: "desc" },
      });
      watch.purged.length = 0;

      await as(owner, "post", world(`/history/${shown.id}/undo`)).expect(200);
      watch.stop();

      expect(watch.purged).toEqual([[watch.imageId]]);
    });

    it("are all purged when what a change hid can't be worked out", async () => {
      const watch = await watchPurges();
      const other = await as(owner, "post", world("/images"))
        .attach("file", PNG, { filename: "q.png", contentType: "image/png" })
        .expect(201);
      const ledger = module.get(AuditLedgerService);
      const failing = vi
        .spyOn(
          ledger as unknown as { loadPublicHidden: () => Promise<never> },
          "loadPublicHidden",
        )
        .mockRejectedValue(new Error("database unavailable"));
      watch.purged.length = 0;

      await as(owner, "patch", world("/entities/kael"))
        // A change to what is hidden, so the comparison runs.
        .send({ secret: true })
        .expect(200);
      failing.mockRestore();
      watch.stop();

      expect(watch.purged.map((ids) => [...ids].sort())).toEqual([
        [watch.imageId, other.body.id].sort(),
      ]);
    });

    it("are purged when the only scene that showed them moves past the cutoff", async () => {
      const watch = await watchPurges();
      const event = await as(owner, "post", world("/timeline"))
        .send({ name: "The Storm", date: "1400-01-01" })
        .expect(201);
      const work = await prisma.work.create({
        data: {
          projectId,
          title: "Saga",
          slug: "saga",
          chronologicalOrder: 0,
          releaseOrder: 0,
        },
      });
      const chapter = await prisma.chapter.create({
        data: { projectId, workId: work.id, title: "One", sequenceNumber: 1 },
      });
      await prisma.scene.create({
        data: {
          projectId,
          chapterId: chapter.id,
          sequenceNumber: 1,
          timelineEventId: event.body.id,
          description: `![The storm](image:${watch.imageId})`,
        },
      });
      watch.purged.length = 0;

      await as(owner, "patch", world(`/timeline/${event.body.id}`))
        .send({ date: "1600-01-01" })
        .expect(200);
      watch.stop();

      expect(watch.purged).toEqual([[watch.imageId]]);
    });

    it("are purged only after every process drops its cached visibility", async () => {
      const watch = await watchPurges();
      await as(owner, "post", world("/entities"))
        .send({ type: "CHARACTER", name: "Vela" })
        .expect(201);
      await as(owner, "post", world("/entities/vela/images"))
        .send({ imageId: watch.imageId })
        .expect(201);
      const order: string[] = [];
      const versions = module.get(VisibilityVersions);
      const bump = vi
        .spyOn(versions, "changed")
        .mockImplementation(async () => {
          order.push("visibility version moved");
          return true;
        });
      const events = module.get(EventEmitter2);
      const listener = () => order.push("pictures purged");
      events.on(PURGE_IMAGE_CACHE_EVENT, listener);

      await as(owner, "patch", world("/entities/vela"))
        .send({ secret: true })
        .expect(200);
      events.off(PURGE_IMAGE_CACHE_EVENT, listener);
      bump.mockRestore();
      watch.stop();

      expect(order).toEqual(["visibility version moved", "pictures purged"]);
    });

    it("are purged when their map comes to show a place the public may not see", async () => {
      const watch = await watchPurges();
      const place = (name: string, secret: boolean) =>
        prisma.entity.create({
          data: {
            projectId,
            type: "LOCATION",
            name,
            slug: name.toLowerCase(),
            secret,
          },
        });
      await place("Bay", false);
      await place("Hideout", true);
      await as(owner, "post", world("/maps"))
        .send({ name: "Coast", imageId: watch.imageId, locationSlug: "bay" })
        .expect(201);
      watch.purged.length = 0;

      await as(owner, "patch", world("/maps/coast"))
        .send({ locationSlug: "hideout" })
        .expect(200);
      watch.stop();

      expect(watch.purged).toEqual([[watch.imageId]]);
    });

    it("are purged when the manuscript that shows them is unpublished", async () => {
      const watch = await watchPurges();
      const work = await prisma.work.create({
        data: {
          projectId,
          title: "Book",
          slug: "book",
          chronologicalOrder: 1,
          releaseOrder: 1,
          publishManuscript: true,
        },
      });
      const chapter = await prisma.chapter.create({
        data: { projectId, workId: work.id, title: "One", sequenceNumber: 1 },
      });
      await prisma.scene.create({
        data: {
          projectId,
          chapterId: chapter.id,
          sequenceNumber: 1,
          content: `![The storm](image:${watch.imageId})`,
        },
      });

      await as(owner, "patch", world("/storyboard/works/book"))
        .send({ publishManuscript: false })
        .expect(200);
      watch.stop();

      expect(watch.purged).toEqual([[watch.imageId]]);
    });

    it("are kept while something else the public sees still uses them", async () => {
      const watch = await watchPurges();
      await as(owner, "post", world("/entities"))
        .send({ type: "CHARACTER", name: "Vela" })
        .expect(201);
      await as(owner, "post", world("/entities/vela/images"))
        .send({ imageId: watch.imageId })
        .expect(201);
      await as(owner, "post", world("/lore"))
        .send({
          title: "Harbor Tales",
          content: `![Vela](image:${watch.imageId})`,
        })
        .expect(201);
      watch.purged.length = 0;

      await as(owner, "patch", world("/lore/harbor-tales"))
        .send({ content: "No picture now." })
        .expect(200);
      watch.stop();

      expect(watch.purged).toEqual([]);
    });

    it("are purged again once cached visibility has aged out when the version can't move", async () => {
      const watch = await watchPurges();
      await as(owner, "post", world("/entities"))
        .send({ type: "CHARACTER", name: "Vela" })
        .expect(201);
      await as(owner, "post", world("/entities/vela/images"))
        .send({ imageId: watch.imageId })
        .expect(201);
      const purges: unknown[] = [];
      const events = module.get(EventEmitter2);
      const listener = (payload: unknown) => purges.push(payload);
      events.on(PURGE_IMAGE_CACHE_EVENT, listener);
      const lost = vi
        .spyOn(module.get(SharedRedis), "incr")
        .mockRejectedValue(new Error("Connection is closed."));

      await as(owner, "patch", world("/entities/vela"))
        .send({ secret: true })
        .expect(200);
      lost.mockRestore();
      events.off(PURGE_IMAGE_CACHE_EVENT, listener);
      watch.stop();
      // The delayed purge is a real queued job; other test files wait for
      // the queue's purges to finish.
      const queue = app.get<Queue>(getQueueToken("maintenance"));
      await vi.waitFor(async () => {
        const delayed = (await queue.getJobs(["delayed"])).filter(
          (job) => job.name === "purge-image-cache",
        );
        expect(delayed).toHaveLength(1);
        await delayed[0]!.remove();
      });

      expect(purges).toEqual([
        { imageIds: [watch.imageId] },
        { imageIds: [watch.imageId], delayMs: 65_000 },
      ]);
    });

    it("never return a world to a visibility version it had before Redis lost its data", async () => {
      const versions = module.get(VisibilityVersions);
      const redis = module.get(SharedRedis);
      const lose = () => redis.del(`visibility:version:${projectId}`);
      await lose();
      const seen = [await versions.current(projectId)];
      await versions.changed(projectId);
      seen.push(await versions.current(projectId));

      await lose();
      await versions.changed(projectId);
      const afterLoss = await versions.current(projectId);

      expect(afterLoss).not.toBeNull();
      expect(seen).not.toContain(afterLoss);
    });

    it("are purged when a write changed rows before its first history call", async () => {
      allowIncompleteEntries();
      const watch = await watchPurges();
      const vela = await as(owner, "post", world("/entities"))
        .send({ type: "CHARACTER", name: "Vela" })
        .expect(201);
      await as(owner, "post", world("/entities/vela/images"))
        .send({ imageId: watch.imageId })
        .expect(201);
      watch.purged.length = 0;

      // A write path that changes the row first and only then snapshots it.
      await module
        .get(AuditLedgerService)
        .transact({ type: "user", id: owner.userId }, async (tx, ledger) => {
          await tx.entity.update({
            where: { id: vela.body.id },
            data: { secret: true },
          });
          const before = await ledger.capture(
            projectId,
            "Entity",
            vela.body.id,
            "update",
          );
          await ledger.record({
            projectId,
            operation: "UPDATE",
            model: "Entity",
            targetId: vela.body.id,
            before,
          });
        });
      watch.stop();

      expect(watch.purged).toEqual([[watch.imageId]]);
    });

    it("compare what is hidden only when a change can alter it", async () => {
      await watchPurges();
      const ledger = module.get(AuditLedgerService);
      const compared = vi.spyOn(
        ledger as unknown as { loadPublicHidden: () => Promise<unknown> },
        "loadPublicHidden",
      );

      await as(owner, "patch", world("/entities/kael"))
        .send({ summary: "A sailor.", description: "Of the docks." })
        .expect(200);
      const afterText = compared.mock.calls.length;
      await as(owner, "patch", world("/entities/kael"))
        .send({ secret: true })
        .expect(200);
      const afterSecret = compared.mock.calls.length;
      compared.mockRestore();

      expect([afterText, afterSecret]).toEqual([0, 2]);
    });

    it("are purged when an era that showed them is made secret", async () => {
      const watch = await watchPurges();
      await as(owner, "post", world("/timeline/eras"))
        .send({
          name: "The Old Age",
          startDate: 100,
          endDate: 200,
          description: `![The old age](image:${watch.imageId})`,
        })
        .expect(201);
      watch.purged.length = 0;

      await as(owner, "patch", world("/timeline/eras/the-old-age"))
        .send({ secret: true })
        .expect(200);
      watch.stop();

      expect(watch.purged).toEqual([[watch.imageId]]);
    });

    it("are purged when removed from a gallery", async () => {
      const watch = await watchPurges();
      await as(owner, "post", world("/entities"))
        .send({ type: "CHARACTER", name: "Vela" })
        .expect(201);
      await as(owner, "post", world("/entities/vela/images"))
        .send({ imageId: watch.imageId })
        .expect(201);
      watch.purged.length = 0;

      await as(
        owner,
        "delete",
        world(`/entities/vela/images/${watch.imageId}`),
      ).expect(200);
      watch.stop();

      expect(watch.purged.flat()).toContain(watch.imageId);
    });

    it("show an author viewing as a player only the pictures the player may open", async () => {
      const image = await as(owner, "post", world("/images"))
        .attach("file", PNG, { filename: "p.png", contentType: "image/png" })
        .expect(201);
      await as(owner, "post", world("/entities/orrin/images"))
        .send({ imageId: image.body.id })
        .expect(201);
      await prisma.project.update({
        where: { id: projectId },
        data: { visibility: "PRIVATE" },
      });
      const started = await as(
        owner,
        "put",
        world(`/members/${memberId}/preview`),
      ).expect(204);
      const previewCookie = (
        started.headers["set-cookie"] as unknown as string[]
      )
        .map((c) => c.split(";")[0])
        .join("; ");

      await request(app.getHttpServer())
        .get(`/v1/images/${image.body.id}`)
        .set("Cookie", `${owner.cookie}; ${previewCookie}`)
        .expect(404);
      await as(owner, "get", `/v1/images/${image.body.id}`).expect(200);
    });
  });
  describe("maps", () => {
    it("list the map of a place the player sees in a world that hides nothing", async () => {
      await prisma.entity.deleteMany({ where: { projectId, secret: true } });
      const place = await prisma.entity.create({
        data: { projectId, type: "LOCATION", name: "Bay", slug: "bay" },
      });
      const image = await as(owner, "post", world("/images"))
        .attach("file", PNG, { filename: "m.png", contentType: "image/png" })
        .expect(201);
      await prisma.map.create({
        data: {
          projectId,
          name: "Bay Map",
          slug: "bay-map",
          imageId: image.body.id,
          locationId: place.id,
          width: 3,
          height: 2,
        },
      });

      const res = await as(player, "get", world("/maps")).expect(200);

      expect(res.body.map((map: { slug: string }) => map.slug)).toEqual([
        "bay-map",
      ]);
    });
  });

  describe("dates past the story cutoff", () => {
    beforeEach(async () => {
      await prisma.project.update({
        where: { id: projectId },
        data: {
          publicUntilDate: "1500-01-01",
          timelineStart: 1000,
          timelineEnd: 1800,
          mapRangeStart: 1200,
          mapRangeEnd: 1700,
        },
      });
    });

    it("show a player a calendar that stops at the cutoff, and authors the whole one", async () => {
      const calendarFor = async (session: Session) => {
        const [project, config] = await Promise.all([
          as(session, "get", world("")).expect(200),
          as(session, "get", world("/timeline-config")).expect(200),
        ]);
        return [project.body, config.body].map((body) => [
          body.timelineEnd,
          body.mapRangeStart,
          body.mapRangeEnd,
        ]);
      };

      expect(await calendarFor(player)).toEqual([
        [1500, 1200, 1500],
        [1500, 1200, 1500],
      ]);
      expect(await calendarFor(owner)).toEqual([
        [1800, 1200, 1700],
        [1800, 1200, 1700],
      ]);
    });

    it.each([
      ["full list", (name: object) => ({ names: [name] })],
      ["patch", (name: object) => ({ namesPatch: { update: [name] } })],
    ])(
      "are kept when a player saves their character's names as they read them in a %s",
      async (_form, change) => {
        const { id } = await prisma.entityName.create({
          data: {
            entityId: kaelId,
            name: "Captain",
            slug: "captain",
            position: 0,
            startDate: "1400-01-01",
            endDate: "1650-01-01",
          },
        });
        const read = await as(player, "get", world("/entities/kael")).expect(
          200,
        );
        const [name] = read.body.names;

        await as(player, "patch", world("/entities/kael"))
          .send(change({ ...name, name: "Harbor Captain" }))
          .expect(200);

        const stored = await prisma.entityName.findUniqueOrThrow({
          where: { id },
        });
        expect(name.end).toBeNull();
        expect([stored.name, stored.startDate, stored.endDate]).toEqual([
          "Harbor Captain",
          "1400-01-01",
          "1650-01-01",
        ]);
      },
    );

    /** Kael's other name Captain, from 1400 to 1650, which is past the cutoff. */
    const captain = () =>
      prisma.entityName.create({
        data: {
          entityId: kaelId,
          name: "Captain",
          slug: "captain",
          position: 0,
          startDate: "1400-01-01",
          endDate: "1650-01-01",
        },
      });

    it("are kept when a player sends the end they read as open as an empty bound", async () => {
      const { id } = await captain();

      await as(player, "patch", world("/entities/kael"))
        .send({ namesPatch: { update: [{ id, end: {} }] } })
        .expect(200);

      const stored = await prisma.entityName.findUniqueOrThrow({
        where: { id },
      });
      expect(stored.endDate).toBe("1650-01-01");
    });

    it("answer a player's start for a name the same on either side of its hidden end", async () => {
      const { id } = await captain();
      const startAt = async (date: string) => {
        const res = await as(player, "patch", world("/entities/kael")).send({
          namesPatch: { update: [{ id, start: { date } }] },
        });
        return [res.status, res.body.message];
      };

      const refused = [
        400,
        "A name's period can't start or end after the date this world's story is shown up to. Choose an earlier date.",
      ];
      expect(await startAt("1600-01-01")).toEqual(refused);
      expect(await startAt("1700-01-01")).toEqual(refused);
      expect(await startAt("1450-01-01")).toEqual([200, undefined]);
      const stored = await prisma.entityName.findUniqueOrThrow({
        where: { id },
      });
      expect([stored.startDate, stored.endDate]).toEqual([
        "1450-01-01",
        "1650-01-01",
      ]);
    });

    const notesForAuthors = () =>
      prisma.memberNote.findMany({
        where: { projectId },
        orderBy: { createdAt: "asc" },
        select: { audience: true, authorUserId: true, title: true, body: true },
      });
    const playerName = async () => {
      const user = await prisma.user.findUniqueOrThrow({
        where: { id: player.userId },
        select: { name: true, username: true },
      });
      return user.name || user.username;
    };

    it("answer a start at an event past the cutoff as one at an event that doesn't exist, and tell the authors why", async () => {
      const { id } = await captain();
      const hidden = await prisma.timelineEvent.create({
        data: {
          projectId,
          name: "Mutiny",
          date: "1600-01-01",
          sortOrder: 1,
        },
      });
      const startAt = async (eventId: string) => {
        const res = await as(player, "patch", world("/entities/kael")).send({
          namesPatch: { update: [{ id, start: { eventId } }] },
        });
        return [res.status, res.body.message];
      };

      const refused = [
        400,
        "That start or end can't be used for the name's period. Choose another date or event.",
      ];
      expect(await startAt(hidden.id)).toEqual(refused);
      expect(await startAt("no-such-event")).toEqual(refused);
      const stored = await prisma.entityName.findUniqueOrThrow({
        where: { id },
      });
      expect([stored.startEventId, stored.startDate]).toEqual([
        null,
        "1400-01-01",
      ]);
      const note = {
        audience: "GM",
        authorUserId: null,
        title: "Refused name period",
        body: `${await playerName()} tried to change when an other name of Kael starts or ends. The date or event can't be used for that period, so Loreum refused it.`,
      };
      expect(await notesForAuthors()).toEqual([note, note]);
    });

    it("treat an end at an event that runs past the cutoff as one at an event without an end", async () => {
      const [siege, feast] = await Promise.all([
        prisma.timelineEvent.create({
          data: {
            projectId,
            name: "Siege",
            date: "1450-01-01",
            endDate: "1650-01-01",
            sortOrder: 1,
          },
        }),
        prisma.timelineEvent.create({
          data: { projectId, name: "Feast", date: "1450-01-01", sortOrder: 2 },
        }),
      ]);
      const add = async (name: string, start: string, eventId: string) => {
        const res = await as(player, "patch", world("/entities/kael")).send({
          namesPatch: {
            add: [{ name, start: { date: start }, end: { eventId } }],
          },
        });
        return [res.status, res.body.message];
      };

      const refused = [
        400,
        "That start or end can't be used for the name's period. Choose another date or event.",
      ];
      expect(await add("Warden", "1470-01-01", siege.id)).toEqual(refused);
      expect(await add("Warden", "1470-01-01", feast.id)).toEqual(refused);
      expect(await add("Warden", "1400-01-01", siege.id)).toEqual([
        200,
        undefined,
      ]);
      expect(await add("Marshal", "1400-01-01", feast.id)).toEqual([
        200,
        undefined,
      ]);
      const kael = await as(player, "get", world("/entities/kael")).expect(200);
      const endsOn1450 = {
        eventId: null,
        eventName: null,
        eventDate: null,
        eventDateWritten: null,
        date: "1450-01-01",
        dateValue: null,
        dateWritten: null,
      };
      expect(
        kael.body.names.map((name: { name: string; end: unknown }) => [
          name.name,
          name.end,
        ]),
      ).toEqual([
        ["Warden", endsOn1450],
        ["Marshal", endsOn1450],
      ]);
    });

    it("keep a name linked to the event it ends at when a player sends the name back", async () => {
      const feast = await prisma.timelineEvent.create({
        data: { projectId, name: "Feast", date: "1450-01-01", sortOrder: 1 },
      });
      const { id } = await prisma.entityName.create({
        data: {
          entityId: kaelId,
          name: "Steward",
          slug: "steward",
          position: 0,
          endEventId: feast.id,
        },
      });

      await as(player, "patch", world("/entities/kael"))
        .send({ names: [{ id, name: "Steward", end: { eventId: feast.id } }] })
        .expect(200);

      const stored = await prisma.entityName.findUniqueOrThrow({
        where: { id },
      });
      expect([stored.endEventId, stored.endDate]).toEqual([feast.id, null]);
    });

    it("tell the world's authors when a player's end for a name replaces one past the cutoff", async () => {
      const { id } = await captain();

      await as(player, "patch", world("/entities/kael"))
        .send({ namesPatch: { update: [{ id, end: { date: "1450-06-01" } }] } })
        .expect(200);

      const stored = await prisma.entityName.findUniqueOrThrow({
        where: { id },
      });
      expect(stored.endDate).toBe("1450-06-01");
      expect(await notesForAuthors()).toEqual([
        {
          audience: "GM",
          authorUserId: null,
          title: "Name end lost",
          body: `${await playerName()} saved the other names of Kael, and the save took away these ends after the story cutoff, which players can't see: “Captain” ended 1650-01-01 (end replaced). Set each again if it should stand.`,
        },
      ]);
    });

    it("tell the world's authors when a player removes a name that ends past the cutoff", async () => {
      const { id } = await captain();

      await as(player, "patch", world("/entities/kael"))
        .send({ namesPatch: { remove: [id] } })
        .expect(200);

      expect(await notesForAuthors()).toEqual([
        {
          audience: "GM",
          authorUserId: null,
          title: "Name end lost",
          body: `${await playerName()} saved the other names of Kael, and the save took away these ends after the story cutoff, which players can't see: “Captain” ended 1650-01-01 (name removed). Set each again if it should stand.`,
        },
      ]);
    });

    it("tell the world's authors when a player's list of names without ids drops an end past the cutoff", async () => {
      await captain();

      await as(player, "patch", world("/entities/kael"))
        .send({
          names: [{ name: "Captain", start: { date: "1400-01-01" } }],
        })
        .expect(200);

      const stored = await prisma.entityName.findMany({
        where: { entityId: kaelId },
        select: { name: true, startDate: true, endDate: true },
      });
      expect(stored).toEqual([
        { name: "Captain", startDate: "1400-01-01", endDate: null },
      ]);
      expect(await notesForAuthors()).toEqual([
        {
          audience: "GM",
          authorUserId: null,
          title: "Name end lost",
          body: `${await playerName()} saved the other names of Kael, and the save took away these ends after the story cutoff, which players can't see: “Captain” ended 1650-01-01 (end removed). Set each again if it should stand.`,
        },
      ]);
    });

    it("don't save a player's new end for a name when the note about the end it replaces can't be written", async () => {
      const { id } = await captain();
      await prisma.$executeRawUnsafe(
        `CREATE FUNCTION refuse_member_note() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'notes are refused'; END $$ LANGUAGE plpgsql`,
      );
      await prisma.$executeRawUnsafe(
        `CREATE TRIGGER refuse_member_note BEFORE INSERT ON member_notes FOR EACH ROW EXECUTE FUNCTION refuse_member_note()`,
      );

      try {
        await as(player, "patch", world("/entities/kael"))
          .send({
            namesPatch: { update: [{ id, end: { date: "1450-06-01" } }] },
          })
          .expect(500);
      } finally {
        await prisma.$executeRawUnsafe(
          `DROP TRIGGER refuse_member_note ON member_notes`,
        );
        await prisma.$executeRawUnsafe(`DROP FUNCTION refuse_member_note()`);
      }

      const stored = await prisma.entityName.findUniqueOrThrow({
        where: { id },
      });
      expect(stored.endDate).toBe("1650-01-01");
    });

    describe.each([
      {
        calendar: "standard",
        world: { publicUntilDate: "1500-01-01" },
        start: { startDate: "1400-01-01" },
        hiddenEnd: { endDate: "1650-01-01" },
        end: { date: "1450-01-01" },
        saved: "1450-01-01",
      },
      {
        calendar: "custom",
        world: {
          timelineMode: "custom",
          publicUntilDate: null,
          publicUntilValue: 1500,
        },
        start: { startDate: "1400", startDateValue: 1400 },
        hiddenEnd: { endDate: "1650", endDateValue: 1650 },
        end: { dateValue: 1450 },
        saved: 1450,
      },
    ])(
      "the answer to a player's save, in a $calendar calendar",
      ({ calendar, world: settings, start, hiddenEnd, end, saved }) => {
        type Named = {
          name: string;
          end: { date: string; dateValue: number | null } | null;
        };
        /** Each name with where it ends, as the reader is told. */
        const ends = (names: Named[]) =>
          names.map((name) => [
            name.name,
            name.end &&
              (calendar === "custom" ? name.end.dateValue : name.end.date),
          ]);
        /** Hid, whose end the cutoff hides, and Open, which has no end. */
        const hidAndOpen = async () => {
          await prisma.project.update({
            where: { id: projectId },
            data: settings,
          });
          const name = (name: string, position: number, more: object) =>
            prisma.entityName.create({
              data: {
                entityId: kaelId,
                name,
                slug: name.toLowerCase(),
                position,
                ...start,
                ...more,
              },
            });
          const hid = await name("Hid", 0, hiddenEnd);
          const open = await name("Open", 1, {});
          return {
            update: [
              { id: hid.id, end },
              { id: open.id, end },
            ],
          };
        };
        const bothEnded = [
          ["Hid", saved],
          ["Open", saved],
        ];

        it("shows the end they set on a name whose end was hidden as on one without an end", async () => {
          const namesPatch = await hidAndOpen();

          const answer = await as(player, "patch", world("/entities/kael"))
            .send({ namesPatch })
            .expect(200);
          const read = await as(player, "get", world("/entities/kael")).expect(
            200,
          );

          expect(ends(answer.body.names)).toEqual(bothEnded);
          expect(ends(read.body.names)).toEqual(bothEnded);
        });

        it("shows the same through MCP", async () => {
          const namesPatch = await hidAndOpen();
          const client = await mcp(player);

          const answer = await client.run<{ names: Named[] }>("update_entity", {
            entitySlug: "kael",
            namesPatch,
          });
          const read = await client.run<{ names: Named[] }>("get_entity", {
            entitySlug: "kael",
          });

          expect(ends(answer.data.names)).toEqual(bothEnded);
          expect(ends(read.data.names)).toEqual(bothEnded);
        });

        it("takes the end away again in a second change of one MCP call, as on a name without a hidden end", async () => {
          const namesPatch = await hidAndOpen();
          const reopened = {
            update: namesPatch.update.map(({ id }) => ({ id, end: null })),
          };
          const client = await mcp(player);

          const saved = await client.call("entities", {
            update: [
              { entitySlug: "kael", namesPatch },
              { entitySlug: "kael", namesPatch: reopened },
            ],
          });
          const read = await client.run<{ names: Named[] }>("get_entity", {
            entitySlug: "kael",
          });

          expect(saved.ok, saved.text).toBe(true);
          expect(ends(read.data.names)).toEqual([
            ["Hid", undefined],
            ["Open", undefined],
          ]);
        });
      },
    );

    it("tell the authors of a replaced end when a player's MCP call is run again after a write conflict", async () => {
      const { id } = await captain();
      const client = await mcp(player);
      const refreshed = Visibility.prototype.refreshed;
      const conflicting = vi
        .spyOn(Visibility.prototype, "refreshed")
        .mockImplementationOnce(async function (this: Visibility, tx) {
          await refreshed.call(this, tx);
          throw new PrismaClientKnownRequestError("Write conflict", {
            code: "P2034",
            clientVersion: "test",
          });
        });

      try {
        const saved = await client.call("entities", {
          update: [
            {
              entitySlug: "kael",
              namesPatch: { update: [{ id, end: { date: "1450-06-01" } }] },
            },
          ],
        });
        expect(saved.ok, saved.text).toBe(true);
        expect(conflicting).toHaveBeenCalledTimes(2);
      } finally {
        conflicting.mockRestore();
      }

      expect(await notesForAuthors()).toEqual([
        {
          audience: "GM",
          authorUserId: null,
          title: "Name end lost",
          body: `${await playerName()} saved the other names of Kael, and the save took away these ends after the story cutoff, which players can't see: “Captain” ended 1650-01-01 (end replaced). Set each again if it should stand.`,
        },
      ]);
    });

    it("don't save a player's name change when what they see can't be loaded again for the answer", async () => {
      const { id } = await captain();
      const namesPatch = { update: [{ id, end: { date: "1450-06-01" } }] };
      const client = await mcp(player);
      const failing = vi
        .spyOn(Visibility.prototype, "refreshed")
        .mockRejectedValue(new Error("database unavailable"));

      try {
        await as(player, "patch", world("/entities/kael"))
          .send({ namesPatch })
          .expect(500);
        const viaMcp = await client.call("entities", {
          update: [{ entitySlug: "kael", namesPatch }],
        });
        expect(viaMcp.ok).toBe(false);
      } finally {
        failing.mockRestore();
      }

      const stored = await prisma.entityName.findUniqueOrThrow({
        where: { id },
      });
      expect(stored.endDate).toBe("1650-01-01");
      expect(await notesForAuthors()).toEqual([]);
    });

    it("show a player whole years where the cutoff falls inside a year", async () => {
      await prisma.project.update({
        where: { id: projectId },
        data: { publicUntilDate: "1500-06-15" },
      });

      const [config, summary] = await Promise.all([
        as(player, "get", world("/timeline-config")).expect(200),
        as(player, "get", world("/summary")).expect(200),
      ]);

      expect([
        config.body.timelineEnd,
        summary.body.timeline.end,
        summary.body.timeline.dateGuide,
      ]).toEqual([
        1501,
        1501,
        'Standard (real-world) calendar. Timeline events: set date (and endDate for spans) to an ISO date, YYYY-MM-DD; leave dateValue and endDateValue unset. When only the month or the year is known, set dateWritten (and endDateWritten) instead, e.g. "2071-03" or "2071"; never make up a day. Eras: startDate and endDate are calendar years, e.g. 2071. Configured year range: 1000–1501.',
      ]);
    });

    it("end an era that runs past the cutoff at the cutoff for a player, and where it ends for authors", async () => {
      await prisma.era.create({
        data: {
          projectId,
          name: "Long Reign",
          slug: "long-reign",
          startDate: 1400,
          endDate: 1700,
        },
      });
      const eraEnds = async (session: Session) => {
        const res = await as(session, "get", world("/timeline/eras")).expect(
          200,
        );
        return res.body.map((era: { endDate: unknown; ongoing?: unknown }) => [
          era.endDate,
          era.ongoing,
        ]);
      };

      expect(await eraEnds(player)).toEqual([[1500, true]]);
      expect(await eraEnds(owner)).toEqual([[1700, undefined]]);
    });
  });

  describe("the world's settings", () => {
    it("reach a player as the listed fields only, without the count of hidden records", async () => {
      const [asPlayer, asOwner] = await Promise.all([
        as(player, "get", world("")).expect(200),
        as(owner, "get", world("")).expect(200),
      ]);

      expect(Object.keys(asPlayer.body).sort()).toEqual([
        "createdAt",
        "creditKind",
        "creditName",
        "creditUrl",
        "description",
        "grandfathered",
        "id",
        "kind",
        "mapRangeEnd",
        "mapRangeStart",
        "name",
        "ownerId",
        "playersSeeNpcSheets",
        "playersSeePartySheets",
        "playersSeeStoryboard",
        "publicUntilDate",
        "publicUntilValue",
        "publicUntilWritten",
        "readOnlySince",
        "slug",
        "theme",
        "timelineBeforeZeroPrefix",
        "timelineBeforeZeroSuffix",
        "timelineCalendar",
        "timelineEnd",
        "timelineLabelPrefix",
        "timelineLabelSuffix",
        "timelineMode",
        "timelineStart",
        "timelineZeroSide",
        "updatedAt",
        "usePronouns",
        "visibility",
      ]);
      expect(asOwner.body).toHaveProperty("hiddenRecordCount");
    });

    it("keep the same last-changed time when an author adds a secret record", async () => {
      const read = () =>
        prisma.project.findUniqueOrThrow({
          where: { id: projectId },
          select: { updatedAt: true, hiddenRecordCount: true },
        });
      const before = await read();

      await as(owner, "post", world("/entities"))
        .send({ type: "CHARACTER", name: "Vessa", secret: true })
        .expect(201);

      const asPlayer = await as(player, "get", world("")).expect(200);
      expect(await read()).toEqual({
        updatedAt: before.updatedAt,
        hiddenRecordCount: before.hiddenRecordCount + 1,
      });
      expect(asPlayer.body.updatedAt).toBe(before.updatedAt.toISOString());
    });
  });

  describe("order", () => {
    it("numbers events, eras, and lore categories without a gap where the player's list leaves one out", async () => {
      const event = (name: string, sortOrder: number, secret: boolean) =>
        prisma.timelineEvent.create({
          data: { projectId, name, date: "1000-01-01", sortOrder, secret },
        });
      await event("First", 1, false);
      await event("Plot", 4, true);
      await event("Last", 7, false);
      const era = (name: string, sortOrder: number, secret: boolean) =>
        prisma.era.create({
          data: {
            projectId,
            name,
            slug: name.toLowerCase(),
            startDate: 900,
            endDate: 1100,
            sortOrder,
            secret,
          },
        });
      await era("Dawn", 1, false);
      await era("Shadow", 2, true);
      await era("Dusk", 3, false);
      const category = (name: string, sortOrder: number, secret: boolean) =>
        prisma.loreCategory.create({
          data: {
            projectId,
            name,
            sortOrder,
            articles: {
              create: {
                projectId,
                title: `${name} article`,
                slug: `${name.toLowerCase()}-article`,
                content: "",
                secret,
              },
            },
          },
        });
      await category("Customs", 2, false);
      await category("Traitors", 5, true);
      await category("Trade", 6, false);
      await module.get(VisibilityVersions).changed(projectId);
      const numbers = async (root: string, session: Session | null) =>
        Promise.all(
          [
            "/timeline",
            root.includes("worlds") ? "/eras" : "/timeline/eras",
          ].map(async (path) => {
            const res = await as(session, "get", root + path).expect(200);
            return (res.body as { name: string; sortOrder: number }[]).map(
              ({ name, sortOrder }) => [name, sortOrder],
            );
          }),
        );
      const shown = [
        [
          ["First", 0],
          ["Last", 1],
        ],
        [
          ["Dawn", 0],
          ["Dusk", 1],
        ],
      ];

      expect(await numbers(`/v1/projects/${slug}`, player)).toEqual(shown);
      expect(await numbers(`/v1/worlds/${slug}`, null)).toEqual(shown);
      const categories = await as(player, "get", world("/lore-categories"));
      expect(
        categories.body.map((row: { name: string; sortOrder: number }) => [
          row.name,
          row.sortOrder,
        ]),
      ).toEqual([
        ["Customs", 0],
        ["Trade", 1],
      ]);
      expect((await numbers(`/v1/projects/${slug}`, owner))[0]).toEqual([
        ["First", 1],
        ["Plot", 4],
        ["Last", 7],
      ]);
    });

    /**
     * Two places, Bay and Zed Harbor; until 2000 Zed Harbor goes by Ashore,
     * which is the name a reader sees with the story cut off at 1500. A third
     * place, Cove, is joined to both by roads on one map.
     */
    async function placesWithAnEarlierName() {
      const place = (name: string) =>
        prisma.entity.create({
          data: {
            projectId,
            type: "LOCATION",
            name,
            slug: name.toLowerCase().replace(" ", "-"),
          },
        });
      const bay = await place("Bay");
      const harbor = await place("Zed Harbor");
      const cove = await place("Cove");
      await prisma.entityName.create({
        data: {
          entityId: harbor.id,
          name: "Ashore",
          slug: "ashore",
          position: 0,
          startDate: "1000-01-01",
          endDate: "2000-01-01",
        },
      });
      const image = await as(owner, "post", world("/images"))
        .attach("file", PNG, { filename: "m.png", contentType: "image/png" })
        .expect(201);
      const map = await prisma.map.create({
        data: {
          projectId,
          name: "Coast",
          slug: "coast",
          imageId: image.body.id,
          width: 3,
          height: 2,
        },
      });
      for (const [entity, x] of [
        [bay, 0.1],
        [harbor, 0.5],
        [cove, 0.9],
      ] as const) {
        await prisma.mapPlacement.create({
          data: { projectId, mapId: map.id, entityId: entity.id, x, y: 0.5 },
        });
      }
      for (const from of [bay, harbor]) {
        await prisma.mapRoute.create({
          data: {
            mapId: map.id,
            fromEntityId: from.id,
            toEntityId: cove.id,
            waypoints: [],
          },
        });
      }
      await prisma.project.update({
        where: { id: projectId },
        data: { publicUntilDate: "1500-01-01" },
      });
      return { bay, harbor, cove };
    }

    it("lists places by the names the player sees", async () => {
      await placesWithAnEarlierName();

      const res = await as(
        player,
        "get",
        world("/entities?type=LOCATION"),
      ).expect(200);

      expect(res.body.map((e: { name: string }) => e.name)).toEqual([
        "Ashore",
        "Bay",
        "Cove",
      ]);
    });

    it("orders a map's pins, places, and roads by the names the player sees", async () => {
      const { bay, harbor } = await placesWithAnEarlierName();

      const res = await as(player, "get", world("/maps/coast")).expect(200);

      expect({
        pins: res.body.pins.map((pin: { name: string }) => pin.name),
        locations: res.body.locations.map(
          (place: { name: string }) => place.name,
        ),
        routesFrom: res.body.routes.map(
          (route: { fromEntityId: string }) => route.fromEntityId,
        ),
      }).toEqual({
        pins: ["Ashore", "Bay", "Cove"],
        locations: ["Ashore", "Bay", "Cove"],
        routesFrom: [harbor.id, bay.id],
      });
    });
  });
});
