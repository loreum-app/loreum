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
import { ApiKeysService } from "../api-keys/api-keys.service";
import { PrismaService } from "../prisma/prisma.service";
import { TestMcpClient } from "../test/mcp-client";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";

/*
 * What a player may do in the workspace, and what an author viewing the
 * world as a player may do. What a player may read is the canary leak
 * test's (canary-leak.spec.ts).
 */

type Session = { cookie: string; csrfToken: string; userId: string };

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFElEQVR4nGM8ISfHAAZMEIqBgQEAEy4BCM4gtFgAAAAASUVORK5CYII=",
  "base64",
);

describe("Player view (integration)", () => {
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
    method: "get" | "post" | "patch" | "put" | "delete",
    path: string,
  ) {
    return request(app.getHttpServer())
      [method](`/v1/projects/${slug}${path}`)
      .set("Cookie", session.cookie)
      .set("x-csrf-token", session.csrfToken);
  }

  async function upload(session: Session): Promise<string> {
    const res = await as(session, "post", "/images")
      .attach("file", PNG, { filename: "p.png", contentType: "image/png" })
      .expect(201);
    return res.body.id as string;
  }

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
    const kael = await as(owner, "post", "/entities")
      .send({ type: "CHARACTER", name: "Kael", secrets: "Fears the sea." })
      .expect(201);
    kaelId = kael.body.id;
    await as(owner, "post", "/entities")
      .send({ type: "CHARACTER", name: "Orrin", secret: true })
      .expect(201);
    const member = await prisma.worldMember.create({
      data: { projectId, userId: player.userId, role: "PLAYER" },
    });
    memberId = member.id;
    await prisma.characterAssignment.create({
      data: { projectId, entityId: kaelId, memberId },
    });
  });

  afterEach(() => {
    delete process.env.COLLABORATION_ENABLED;
  });

  describe("editing their character", () => {
    it("changes the fields a player may edit on their own character", async () => {
      const res = await as(player, "patch", "/entities/kael")
        .send({ summary: "A sailor.", backstory: "Raised on the docks." })
        .expect(200);

      expect(res.body).toMatchObject({
        summary: "A sailor.",
        backstory: "Raised on the docks.",
        secrets: "Fears the sea.",
      });
    });

    it.each([
      ["status changes", { statuses: [] }],
      ["the secret flag", { secret: true }],
      ["tags", { tags: ["hero"] }],
      ["the gender", { character: { gender: "woman" } }],
    ])("refuses %s", async (_what, body) => {
      const res = await as(player, "patch", "/entities/kael")
        .send(body)
        .expect(403);

      expect(res.body.message).toMatch(/^Players can't change /);
    });

    it("refuses a character that isn't theirs", async () => {
      await as(owner, "post", "/entities")
        .send({ type: "CHARACTER", name: "Vela" })
        .expect(201);

      await as(player, "patch", "/entities/vela")
        .send({ summary: "Mine now." })
        .expect(403);
    });

    it("keeps the secret other names they can't see when they replace the list", async () => {
      await prisma.entityName.create({
        data: { entityId: kaelId, name: "The Heir", secret: true, position: 0 },
      });

      await as(player, "patch", "/entities/kael")
        .send({ names: [{ name: "Sailor Kael" }] })
        .expect(200);

      const names = await prisma.entityName.findMany({
        where: { entityId: kaelId },
        orderBy: { position: "asc" },
        select: { name: true, secret: true },
      });
      expect(names).toEqual([
        { name: "The Heir", secret: true },
        { name: "Sailor Kael", secret: false },
      ]);
    });

    it("adds a picture they uploaded to their character's gallery", async () => {
      const imageId = await upload(player);

      const res = await as(player, "post", "/entities/kael/images")
        .send({ imageId })
        .expect(201);

      expect(
        res.body.map((image: { imageId: string }) => image.imageId),
      ).toEqual([imageId]);
    });

    it("can't add a picture someone else uploaded, which would reveal it", async () => {
      const imageId = await upload(owner);
      await as(owner, "post", "/entities/orrin/images")
        .send({ imageId })
        .expect(201);

      await as(player, "post", "/entities/kael/images")
        .send({ imageId })
        .expect(404);
      expect(
        await prisma.entityImage.count({ where: { entityId: kaelId } }),
      ).toBe(0);
    });
  });

  describe("pictures in their character's text", () => {
    it("shows a picture they uploaded", async () => {
      const imageId = await upload(player);

      await as(player, "patch", "/entities/kael")
        .send({ backstory: `![The docks](image:${imageId})` })
        .expect(200);
    });

    it.each([
      [
        "a Markdown picture",
        (id: string) => ({ backstory: `![x](image:${id})` }),
      ],
      ["a glued prefix", (id: string) => ({ backstory: `xx${id}` })],
      ["a glued suffix", (id: string) => ({ summary: `${id}yy` })],
      [
        "a picture address",
        (id: string) => ({
          description: `See http://localhost:3021/v1/images/${id}?w=640`,
        }),
      ],
      ["another name", (id: string) => ({ names: [{ name: `Kael ${id}` }] })],
      [
        "a custom field",
        (id: string) => ({
          character: { customFields: { motto: `image:${id}` } },
        }),
      ],
    ])(
      "refuses a picture someone else uploaded named in %s, which would reveal it",
      async (_field, body) => {
        const imageId = await upload(owner);
        await as(owner, "post", "/entities/orrin/images")
          .send({ imageId })
          .expect(201);

        await as(player, "patch", "/entities/kael")
          .send(body(imageId))
          .expect(403);
        await request(app.getHttpServer())
          .get(`/v1/images/${imageId}`)
          .set("Cookie", player.cookie)
          .expect(404);
      },
    );
  });

  describe("undoing", () => {
    it("undoes their own edit of their character", async () => {
      await as(player, "patch", "/entities/kael")
        .send({ summary: "A sailor." })
        .expect(200);
      const history = await as(player, "get", "/history").expect(200);

      await as(
        player,
        "post",
        `/history/${history.body.entries[0].id}/undo`,
      ).expect(200);

      const kael = await prisma.entity.findUniqueOrThrow({
        where: { id: kaelId },
      });
      expect(kael.summary).toBeNull();
    });

    it("refuses to undo a change they made as a GM that a player can't make", async () => {
      await prisma.worldMember.update({
        where: { id: memberId },
        data: { role: "AUTHOR" },
      });
      await as(player, "patch", "/entities/kael")
        .send({ secret: true })
        .expect(200);
      await prisma.worldMember.update({
        where: { id: memberId },
        data: { role: "PLAYER" },
      });
      const entry = await prisma.ledgerEntry.findFirstOrThrow({
        where: { projectId, targetId: kaelId, actorUserId: player.userId },
        orderBy: { createdAt: "desc" },
      });

      await as(player, "post", `/history/${entry.id}/undo`).expect(403);
      const kael = await prisma.entity.findUniqueOrThrow({
        where: { id: kaelId },
      });
      expect(kael.secret).toBe(true);
    });

    it("lists only their own history entries", async () => {
      await as(player, "patch", "/entities/kael")
        .send({ summary: "A sailor." })
        .expect(200);

      const res = await as(player, "get", "/history").expect(200);

      expect(res.body.total).toBe(1);
      expect(res.body.entries[0].actorUserId).toBe(player.userId);
    });
  });

  describe("pictures", () => {
    it("opens a picture of their character and not one only a secret entity uses", async () => {
      const shown = await upload(owner);
      const hidden = await upload(owner);
      await as(owner, "post", "/entities/kael/images")
        .send({ imageId: shown })
        .expect(201);
      await as(owner, "post", "/entities/orrin/images")
        .send({ imageId: hidden })
        .expect(201);
      const open = (id: string) =>
        request(app.getHttpServer())
          .get(`/v1/images/${id}`)
          .set("Cookie", player.cookie);

      await open(shown).expect(200);
      await open(hidden).expect(404);
    });
  });

  describe("uploads outside a gallery", () => {
    /** The most a player keeps of the last day's uploads no gallery shows. */
    const CAP = 16 * 1024 * 1024;
    const REFUSAL =
      "Players can upload up to 16 MB a day of pictures that aren't in a gallery. Add your pictures to your character's gallery, or try again tomorrow.";

    /** An upload stored as if `by` had made it `hoursAgo` hours ago. */
    async function stored(by: Session, byteSize: number, hoursAgo = 0) {
      const image = await prisma.image.create({
        data: {
          projectId,
          storageKey: `test/${byteSize}-${hoursAgo}-${Math.random()}`,
          contentType: "image/png",
          byteSize,
          width: 3,
          height: 2,
          uploadedById: by.userId,
          createdAt: new Date(Date.now() - hoursAgo * 60 * 60 * 1000),
        },
      });
      return image.id;
    }

    it("refuses a player's upload, over REST and MCP, once the last day's uploads outside a gallery reach the cap", async () => {
      await stored(player, CAP);
      await prisma.worldMember.update({
        where: { id: memberId },
        data: { canConnectAi: true },
      });
      const { key } = await module
        .get(ApiKeysService)
        .create(projectId, player.userId, {
          name: "mira",
          permissions: "READ_WRITE",
        });

      const rest = await as(player, "post", "/images")
        .attach("file", PNG, { filename: "p.png", contentType: "image/png" })
        .expect(413);
      const mcp = await new TestMcpClient(app, `/v1/mcp/${slug}`, key).call(
        "upload_image",
        { data: PNG.toString("base64") },
      );

      expect(rest.body.message).toBe(REFUSAL);
      expect(mcp.ok).toBe(false);
      expect(mcp.text).toContain(REFUSAL);
    });

    it("accepts only the uploads that fit when a player sends several at once", async () => {
      await stored(player, CAP - 2 * PNG.byteLength);

      const answers = await Promise.all(
        Array.from({ length: 6 }, () =>
          as(player, "post", "/images").attach("file", PNG, {
            filename: "p.png",
            contentType: "image/png",
          }),
        ),
      );
      const { _sum } = await prisma.image.aggregate({
        where: { projectId, uploadedById: player.userId },
        _sum: { byteSize: true },
      });

      expect(answers.map((res) => res.status).sort()).toEqual([
        201, 201, 413, 413, 413, 413,
      ]);
      expect(_sum.byteSize).toBe(CAP);
    });

    it("doesn't count a player's gallery pictures or uploads older than a day", async () => {
      const inGallery = await stored(player, CAP);
      await prisma.entityImage.create({
        data: { projectId, entityId: kaelId, imageId: inGallery, position: 0 },
      });
      await stored(player, CAP, 25);

      await upload(player);
    });

    it("leaves the world's authors uncapped", async () => {
      await stored(owner, CAP);

      await upload(owner);
    });
  });

  describe("marking records secret", () => {
    it("is refused while collaboration is off", async () => {
      delete process.env.COLLABORATION_ENABLED;

      const res = await as(owner, "patch", "/entities/kael")
        .send({ secret: true })
        .expect(400);

      expect(res.body.message).toBe(
        "Records can't be marked secret on this server yet.",
      );
      const kael = await prisma.entity.findUniqueOrThrow({
        where: { id: kaelId },
      });
      expect(kael.secret).toBe(false);
    });
  });

  describe("viewing as a player", () => {
    const viewAs = (method: "get" | "patch", path: string) =>
      as(owner, method, path).set("Loreum-View-As", memberId);

    it("answers reads as the player sees them", async () => {
      const res = await viewAs("get", "/entities").expect(200);

      expect(res.body.map((e: { name: string }) => e.name)).toEqual(["Kael"]);
      expect(res.body[0]).not.toHaveProperty("secret");
    });

    it("refuses every write while it is set", async () => {
      const res = await viewAs("patch", "/entities/kael")
        .send({ summary: "Changed" })
        .expect(403);

      expect(res.body.message).toMatch(/viewing the world as a player/);
    });

    it.each([
      ["a note", "post", "/notes", { title: "Prep", body: "Wine." }],
      ["a comment", "post", "/comments", { targetModel: "Entity", body: "Hi" }],
    ] as const)(
      "refuses to write %s while it is set",
      async (_what, method, path, body) => {
        const res = await as(owner, method, path)
          .set("Loreum-View-As", memberId)
          .send({ ...body, targetId: kaelId })
          .expect(403);

        expect(res.body.message).toMatch(/viewing the world as a player/);
        expect(await prisma.memberNote.count()).toBe(0);
        expect(await prisma.comment.count()).toBe(0);
      },
    );

    it("describes the previewed player in their membership", async () => {
      const res = await viewAs("get", "/members/me").expect(200);

      expect(res.body).toMatchObject({
        role: "PLAYER",
        characters: [{ id: kaelId, name: "Kael" }],
        viewingAs: { memberId, name: "Test User" },
      });
    });

    it("is refused to a player", async () => {
      await as(player, "get", "/entities")
        .set("Loreum-View-As", memberId)
        .expect(403);
    });

    it("answers 404 for a member who isn't a player of this world", async () => {
      await viewAs("get", "/entities")
        .set("Loreum-View-As", "no-such-member")
        .expect(404);
    });
  });
});
