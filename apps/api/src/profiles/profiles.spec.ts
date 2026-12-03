import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";

// Account data that comes from Google. None of it may appear in a public
// response, whatever the profile and credit settings are.
const GOOGLE_NAME = "Grace Googlename";
const GOOGLE_EMAIL = "grace.private@example.com";
const GOOGLE_PICTURE = "https://lh3.googleusercontent.com/a/private-picture";

type Auth = Awaited<ReturnType<typeof createAuthenticatedUser>>;

const profileBody = (overrides: Record<string, unknown> = {}) => ({
  handle: "ada",
  displayName: "Ada Quill",
  bio: "Maps drowned kingdoms.",
  links: [{ label: "Newsletter", url: "https://ada.example.com" }],
  avatarStyle: "INITIALS",
  published: true,
  ...overrides,
});

describe("Public profiles and world credits (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let owner: Auth;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    owner = await createAuthenticatedUser(prisma, module, {
      email: GOOGLE_EMAIL,
      name: GOOGLE_NAME,
    });
    await prisma.user.update({
      where: { id: owner.user.id },
      data: { avatarUrl: GOOGLE_PICTURE },
    });
  });

  const server = () => app.getHttpServer();
  const get = (path: string) => request(server()).get(`/v1${path}`);
  const put = (auth: Auth, path: string, body: object) =>
    request(server())
      .put(`/v1${path}`)
      .set("Cookie", auth.cookie)
      .set("x-csrf-token", auth.csrfToken)
      .send(body);

  async function createWorld(
    name: string,
    visibility: "PUBLIC" | "UNLISTED" | "PRIVATE",
    auth: Auth = owner,
  ): Promise<string> {
    const res = await request(server())
      .post("/v1/projects")
      .set("Cookie", auth.cookie)
      .set("x-csrf-token", auth.csrfToken)
      .send({ name, visibility, description: `${name} lore` })
      .expect(201);
    return res.body.slug as string;
  }

  function expectNoAccountData(body: unknown) {
    const json = JSON.stringify(body);
    expect(json).not.toContain(GOOGLE_NAME);
    expect(json).not.toContain(GOOGLE_EMAIL);
    expect(json).not.toContain(GOOGLE_PICTURE);
    expect(json).not.toContain(owner.user.id);
  }

  describe("your profile", () => {
    it("starts empty and unpublished, without copying anything from Google", async () => {
      const res = await request(server())
        .get("/v1/me/profile")
        .set("Cookie", owner.cookie)
        .expect(200);

      expect(res.body).toEqual({
        handle: null,
        displayName: null,
        bio: null,
        links: [],
        avatarStyle: "NONE",
        avatarImageId: null,
        avatarImageUrl: null,
        published: false,
      });
    });

    it("stores the handle lowercase without its leading @", async () => {
      const res = await put(
        owner,
        "/me/profile",
        profileBody({ handle: " @Ada_Quill " }),
      ).expect(200);

      expect(res.body).toEqual({
        handle: "ada_quill",
        displayName: "Ada Quill",
        bio: "Maps drowned kingdoms.",
        links: [{ label: "Newsletter", url: "https://ada.example.com" }],
        avatarStyle: "INITIALS",
        avatarImageId: null,
        avatarImageUrl: null,
        published: true,
      });
    });

    it("rejects a handle another account holds in different case", async () => {
      await put(owner, "/me/profile", profileBody({ handle: "ada" })).expect(
        200,
      );
      const other = await createAuthenticatedUser(prisma, module, {
        email: "other@example.com",
      });

      const res = await put(
        other,
        "/me/profile",
        profileBody({ handle: "ADA" }),
      ).expect(409);

      expect(res.body.message).toBe("That handle is already taken");
    });

    it("lets you save your own handle again", async () => {
      await put(owner, "/me/profile", profileBody()).expect(200);
      await put(owner, "/me/profile", profileBody({ bio: "Edited." })).expect(
        200,
      );
    });

    it.each(["admin", "Worlds", "@loreum", "creators"])(
      "rejects the reserved handle %s",
      async (handle) => {
        const res = await put(
          owner,
          "/me/profile",
          profileBody({ handle }),
        ).expect(400);

        expect(res.body.message).toEqual(["That handle is reserved"]);
      },
    );

    it.each(["ab", "-ada", "ada-", "ada quill", "ada!", "a".repeat(31)])(
      "rejects the malformed handle %j",
      async (handle) => {
        await put(owner, "/me/profile", profileBody({ handle })).expect(400);
      },
    );

    it.each([
      "javascript:alert(1)",
      "ftp://files.example.com",
      "data:text/html,hi",
      "example.com",
    ])("rejects the non-web link %s", async (url) => {
      const res = await put(
        owner,
        "/me/profile",
        profileBody({ links: [{ label: "Site", url }] }),
      ).expect(400);

      expect(res.body.message).toEqual(["links.0.Use an http or https URL"]);
    });

    it("rejects more than five links", async () => {
      const links = Array.from({ length: 6 }, (_, i) => ({
        label: `Link ${i}`,
        url: `https://example.com/${i}`,
      }));
      await put(owner, "/me/profile", profileBody({ links })).expect(400);
    });

    it("refuses to publish without a handle and a display name", async () => {
      const res = await put(
        owner,
        "/me/profile",
        profileBody({ handle: null, published: true }),
      ).expect(400);
      expect(res.body.message).toBe(
        "Choose a handle and a display name before publishing your profile",
      );

      await put(
        owner,
        "/me/profile",
        profileBody({ displayName: "  ", published: true }),
      ).expect(400);
    });

    it("cannot be changed with a project API key", async () => {
      await request(server())
        .put("/v1/me/profile")
        .set("Authorization", "Bearer lk_not_a_session")
        .send(profileBody())
        .expect(401);
    });
  });

  describe("GET /creators/:handle", () => {
    it("serves only published profile fields and public worlds that credit the profile", async () => {
      await put(owner, "/me/profile", profileBody()).expect(200);
      const credited = await createWorld("Ashen Reach", "PUBLIC");
      const unlisted = await createWorld("Hidden Reach", "UNLISTED");
      const privateWorld = await createWorld("Secret Reach", "PRIVATE");
      await createWorld("Anonymous Reach", "PUBLIC");
      const penNamed = await createWorld("Pen Reach", "PUBLIC");
      for (const slug of [credited, unlisted, privateWorld]) {
        await put(owner, `/projects/${slug}/credit`, {
          kind: "PROFILE",
        }).expect(200);
      }
      await put(owner, `/projects/${penNamed}/credit`, {
        kind: "CUSTOM",
        name: "Gray Owl Studio",
      }).expect(200);

      const res = await get("/creators/ADA").expect(200);

      expect(res.body).toEqual({
        handle: "ada",
        displayName: "Ada Quill",
        bio: "Maps drowned kingdoms.",
        links: [{ label: "Newsletter", url: "https://ada.example.com" }],
        avatar: { kind: "initials", initials: "AQ" },
        worlds: [
          {
            name: "Ashen Reach",
            slug: "ashen-reach",
            description: "Ashen Reach lore",
          },
        ],
      });
      expectNoAccountData(res.body);
    });

    it("is not found while the profile is unpublished", async () => {
      await put(owner, "/me/profile", profileBody({ published: false })).expect(
        200,
      );

      await get("/creators/ada").expect(404);
    });

    it("is not found for an unknown handle", async () => {
      await get("/creators/nobody").expect(404);
    });
  });

  describe("world credit setting", () => {
    it("defaults to no credit for a new world", async () => {
      const slug = await createWorld("Ashen Reach", "PUBLIC");

      const res = await request(server())
        .get(`/v1/projects/${slug}/credit`)
        .set("Cookie", owner.cookie)
        .expect(200);

      expect(res.body).toEqual({ kind: "NONE", name: null, url: null });
    });

    it("keeps a custom name and URL only for custom credits", async () => {
      const slug = await createWorld("Ashen Reach", "PUBLIC");
      await put(owner, `/projects/${slug}/credit`, {
        kind: "CUSTOM",
        name: " Gray Owl Studio ",
        url: "https://grayowl.example.com",
      }).expect(200);

      const res = await put(owner, `/projects/${slug}/credit`, {
        kind: "PROFILE",
        name: "Gray Owl Studio",
        url: "https://grayowl.example.com",
      }).expect(200);

      expect(res.body).toEqual({ kind: "PROFILE", name: null, url: null });
    });

    it("requires a name for a custom credit and an http or https link", async () => {
      const slug = await createWorld("Ashen Reach", "PUBLIC");
      await put(owner, `/projects/${slug}/credit`, {
        kind: "CUSTOM",
        name: "  ",
      }).expect(400);
      await put(owner, `/projects/${slug}/credit`, {
        kind: "CUSTOM",
        name: "Gray Owl Studio",
        url: "javascript:alert(1)",
      }).expect(400);
    });

    it("cannot be changed by someone who does not own the world", async () => {
      const slug = await createWorld("Ashen Reach", "PUBLIC");
      const other = await createAuthenticatedUser(prisma, module, {
        email: "other@example.com",
      });

      await put(other, `/projects/${slug}/credit`, {
        kind: "CUSTOM",
        name: "Not the author",
      }).expect(403);
    });

    it("records the change in the world's history so it can be undone", async () => {
      const slug = await createWorld("Ashen Reach", "PUBLIC");
      await put(owner, `/projects/${slug}/credit`, {
        kind: "CUSTOM",
        name: "Gray Owl Studio",
      }).expect(200);
      const entry = await prisma.ledgerEntry.findFirstOrThrow({
        where: { project: { slug }, operation: "UPDATE" },
        select: { id: true, targetModel: true },
      });
      expect(entry.targetModel).toBe("Project");

      await request(server())
        .post(`/v1/projects/${slug}/history/${entry.id}/undo`)
        .set("Cookie", owner.cookie)
        .set("x-csrf-token", owner.csrfToken)
        .expect(200);

      const res = await request(server())
        .get(`/v1/projects/${slug}/credit`)
        .set("Cookie", owner.cookie)
        .expect(200);
      expect(res.body).toEqual({ kind: "NONE", name: null, url: null });
    });
  });

  describe("credits on public worlds", () => {
    it("shows each credit variant in the worlds directory", async () => {
      await put(owner, "/me/profile", profileBody()).expect(200);
      const studio = await createWorld("Bright Harbor", "PUBLIC");
      await createWorld("Anonymous Reach", "PUBLIC");
      const credited = await createWorld("Ashen Reach", "PUBLIC");
      await put(owner, `/projects/${credited}/credit`, {
        kind: "PROFILE",
      }).expect(200);
      await put(owner, `/projects/${studio}/credit`, {
        kind: "CUSTOM",
        name: "Gray Owl Studio",
        url: "https://grayowl.example.com",
      }).expect(200);

      const res = await get("/worlds").expect(200);

      expect(res.body).toEqual({
        worlds: [
          {
            id: expect.any(String),
            name: "Bright Harbor",
            slug: "bright-harbor",
            description: "Bright Harbor lore",
            credit: {
              kind: "custom",
              name: "Gray Owl Studio",
              url: "https://grayowl.example.com",
            },
            recordCount: 0,
            updatedAt: expect.any(String),
          },
          {
            id: expect.any(String),
            name: "Ashen Reach",
            slug: "ashen-reach",
            description: "Ashen Reach lore",
            credit: {
              kind: "profile",
              handle: "ada",
              name: "Ada Quill",
              avatar: { kind: "initials", initials: "AQ" },
            },
            recordCount: 0,
            updatedAt: expect.any(String),
          },
          {
            id: expect.any(String),
            name: "Anonymous Reach",
            slug: "anonymous-reach",
            description: "Anonymous Reach lore",
            credit: null,
            recordCount: 0,
            updatedAt: expect.any(String),
          },
        ],
        nextOffset: null,
      });
      expectNoAccountData(res.body);
    });

    it("shows no credit for a world crediting a profile that is not published", async () => {
      await put(owner, "/me/profile", profileBody({ published: false })).expect(
        200,
      );
      const slug = await createWorld("Ashen Reach", "PUBLIC");
      await put(owner, `/projects/${slug}/credit`, {
        kind: "PROFILE",
      }).expect(200);

      const list = await get("/worlds").expect(200);
      const overview = await get(`/worlds/${slug}`).expect(200);

      expect(list.body.worlds[0].credit).toBeNull();
      expect(overview.body.credit).toBeNull();
      expectNoAccountData(list.body);
      expectNoAccountData(overview.body);
    });

    it("shows the credit on the world's wiki overview, including unlisted worlds", async () => {
      await put(
        owner,
        "/me/profile",
        profileBody({ avatarStyle: "NONE" }),
      ).expect(200);
      const slug = await createWorld("Hidden Reach", "UNLISTED");
      await put(owner, `/projects/${slug}/credit`, {
        kind: "PROFILE",
      }).expect(200);

      const res = await get(`/worlds/${slug}`).expect(200);

      expect(res.body.credit).toEqual({
        kind: "profile",
        handle: "ada",
        name: "Ada Quill",
        avatar: { kind: "none" },
      });
      expectNoAccountData(res.body);
    });

    it("keeps worlds anonymous when no credit is chosen, even with a published profile", async () => {
      await put(owner, "/me/profile", profileBody()).expect(200);
      const slug = await createWorld("Ashen Reach", "PUBLIC");

      const res = await get(`/worlds/${slug}`).expect(200);

      expect(res.body.credit).toBeNull();
      expectNoAccountData(res.body);
    });
  });
});
