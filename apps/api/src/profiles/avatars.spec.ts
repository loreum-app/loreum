import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import { ApiKeysService } from "../api-keys/api-keys.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";
import { InMemoryImageStorage } from "../test/in-memory-image-storage";
import {
  ImageSweepService,
  SWEEP_GRACE_MS,
} from "../images/image-sweep.service";

const MB = 1024 ** 2;
const FREE_LIMIT = 250 * MB;
const API = "http://localhost:3021/v1";

// A 3 x 2 PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFElEQVR4nGM8ISfHAAZMEIqBgQEAEy4BCM4gtFgAAAAASUVORK5CYII=",
  "base64",
);

type Auth = Awaited<ReturnType<typeof createAuthenticatedUser>>;

const profileBody = (overrides: Record<string, unknown> = {}) => ({
  handle: "ada",
  displayName: "Ada Quill",
  bio: null,
  links: [],
  avatarStyle: "NONE",
  avatarImageId: null,
  published: true,
  ...overrides,
});

describe("Profile avatars (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let storage: InMemoryImageStorage;
  let owner: Auth;

  beforeAll(async () => {
    const created = await createTestApp();
    ({ app, prisma, module } = created);
    storage = created.imageStorage as InMemoryImageStorage;
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    storage.objects.clear();
    owner = await createAuthenticatedUser(prisma, module, {
      email: "ada@example.com",
    });
  });

  const server = () => app.getHttpServer();

  function uploadAvatar(as: Auth = owner) {
    return request(server())
      .post("/v1/me/images")
      .set("Cookie", as.cookie)
      .set("x-csrf-token", as.csrfToken)
      .attach("file", PNG, { filename: "me.png", contentType: "image/png" });
  }

  async function uploadedAvatar(as: Auth = owner): Promise<string> {
    return (await uploadAvatar(as).expect(201)).body.id as string;
  }

  function saveProfile(body: object, as: Auth = owner) {
    return request(server())
      .put("/v1/me/profile")
      .set("Cookie", as.cookie)
      .set("x-csrf-token", as.csrfToken)
      .send(body);
  }

  async function createWorld(name: string, credit = true): Promise<string> {
    const res = await request(server())
      .post("/v1/projects")
      .set("Cookie", owner.cookie)
      .set("x-csrf-token", owner.csrfToken)
      .send({ name, visibility: "PUBLIC" })
      .expect(201);
    if (credit) {
      await request(server())
        .put(`/v1/projects/${res.body.slug}/credit`)
        .set("Cookie", owner.cookie)
        .set("x-csrf-token", owner.csrfToken)
        .send({ kind: "PROFILE" })
        .expect(200);
    }
    return res.body.slug as string;
  }

  const anonymously = (imageId: string) =>
    request(server()).get(`/v1/images/${imageId}`);

  describe("uploading", () => {
    it("stores the image on the account, not on a project, and counts it toward the account's storage", async () => {
      const id = await uploadedAvatar();

      const row = await prisma.image.findUniqueOrThrow({
        where: { id },
        select: { projectId: true, accountOwnerId: true, storageKey: true },
      });
      expect(row.projectId).toBeNull();
      expect(row.accountOwnerId).toBe(owner.user.id);
      expect(row.storageKey).toMatch(
        new RegExp(`accounts/${owner.user.id}/images/`),
      );
      const billing = await request(server())
        .get("/v1/billing/me")
        .set("Cookie", owner.cookie)
        .expect(200);
      expect(billing.body.imageStorage.usedBytes).toBe(PNG.byteLength);
    });

    it("refuses an avatar upload that would pass the storage limit", async () => {
      const slug = await createWorld("Full World", false);
      const { id: projectId } = await prisma.project.findUniqueOrThrow({
        where: { slug },
        select: { id: true },
      });
      await prisma.image.create({
        data: {
          projectId,
          storageKey: "test/existing",
          contentType: "image/png",
          byteSize: FREE_LIMIT - 10,
          width: 1,
          height: 1,
        },
      });

      await uploadAvatar().expect(413);

      expect(storage.objects.size).toBe(0);
    });

    it("cannot be done with a project API key", async () => {
      const slug = await createWorld("Keyed World", false);
      const { id: projectId } = await prisma.project.findUniqueOrThrow({
        where: { slug },
        select: { id: true },
      });
      const { key } = await module
        .get(ApiKeysService)
        .create(projectId, owner.user.id, {
          name: "Test key",
          permissions: "READ_WRITE",
        });

      await request(server())
        .post("/v1/me/images")
        .set("Authorization", `Bearer ${key}`)
        .attach("file", PNG, { filename: "me.png", contentType: "image/png" })
        .expect(401);
    });
  });

  describe("choosing an avatar", () => {
    it("shows the image in your profile and only lets you choose your own account images", async () => {
      const id = await uploadedAvatar();

      const res = await saveProfile(
        profileBody({ avatarStyle: "IMAGE", avatarImageId: id }),
      ).expect(200);
      expect(res.body).toEqual({
        handle: "ada",
        displayName: "Ada Quill",
        bio: null,
        links: [],
        avatarStyle: "IMAGE",
        avatarImageId: id,
        avatarImageUrl: `${API}/images/${id}`,
        published: true,
      });

      const other = await createAuthenticatedUser(prisma, module, {
        email: "other@example.com",
      });
      const refused = await saveProfile(
        profileBody({
          handle: "other",
          avatarStyle: "IMAGE",
          avatarImageId: id,
        }),
        other,
      ).expect(400);
      expect(refused.body.message).toBe(
        "Upload an image to use it as your avatar",
      );
    });

    it("refuses a project image as an avatar", async () => {
      const slug = await createWorld("Gallery World", false);
      const projectImage = await request(server())
        .post(`/v1/projects/${slug}/images`)
        .set("Cookie", owner.cookie)
        .set("x-csrf-token", owner.csrfToken)
        .attach("file", PNG, { filename: "p.png", contentType: "image/png" })
        .expect(201);

      await saveProfile(
        profileBody({
          avatarStyle: "IMAGE",
          avatarImageId: projectImage.body.id,
        }),
      ).expect(400);
    });

    it("needs an image for the image style", async () => {
      await saveProfile(profileBody({ avatarStyle: "IMAGE" })).expect(400);
    });

    it("clears the image when another style is chosen", async () => {
      const id = await uploadedAvatar();
      await saveProfile(
        profileBody({ avatarStyle: "IMAGE", avatarImageId: id }),
      ).expect(200);

      const res = await saveProfile(
        profileBody({ avatarStyle: "INITIALS", avatarImageId: id }),
      ).expect(200);

      expect(res.body.avatarImageId).toBeNull();
      expect(res.body.avatarImageUrl).toBeNull();
    });
  });

  describe("reading the avatar", () => {
    it("is not readable by anyone but the owner while the profile is unpublished", async () => {
      const id = await uploadedAvatar();
      await saveProfile(
        profileBody({
          avatarStyle: "IMAGE",
          avatarImageId: id,
          published: false,
        }),
      ).expect(200);
      const other = await createAuthenticatedUser(prisma, module, {
        email: "other@example.com",
      });

      const slug = await createWorld("Keyed World", false);
      const { id: projectId } = await prisma.project.findUniqueOrThrow({
        where: { slug },
        select: { id: true },
      });
      const { key } = await module
        .get(ApiKeysService)
        .create(projectId, owner.user.id, {
          name: "Owner key",
          permissions: "READ_ONLY",
        });

      await anonymously(id).expect(404);
      await request(server())
        .get(`/v1/images/${id}`)
        .set("Cookie", other.cookie)
        .expect(404);
      await request(server())
        .get(`/v1/images/${id}`)
        .set("Authorization", `Bearer ${key}`)
        .expect(404);
      const own = await request(server())
        .get(`/v1/images/${id}`)
        .set("Cookie", owner.cookie)
        .expect(200);
      expect(own.headers["cache-control"]).toBe(
        "private, max-age=300, must-revalidate",
      );
    });

    it("is not public when uploaded but not chosen, even with a published profile", async () => {
      const id = await uploadedAvatar();
      await saveProfile(profileBody({ avatarStyle: "INITIALS" })).expect(200);

      await anonymously(id).expect(404);
    });

    it("is readable by anyone while it is the avatar of a published profile", async () => {
      const id = await uploadedAvatar();
      await saveProfile(
        profileBody({ avatarStyle: "IMAGE", avatarImageId: id }),
      ).expect(200);

      const res = await anonymously(id).expect(200);

      expect(res.headers["content-type"]).toBe("image/png");
      expect(res.headers["cache-control"]).toBe(
        "public, max-age=300, s-maxage=86400, must-revalidate",
      );
      expect(Buffer.compare(res.body as Buffer, PNG)).toBe(0);
    });

    it("stops being public when the profile is unpublished", async () => {
      const id = await uploadedAvatar();
      await saveProfile(
        profileBody({ avatarStyle: "IMAGE", avatarImageId: id }),
      ).expect(200);
      await saveProfile(
        profileBody({
          avatarStyle: "IMAGE",
          avatarImageId: id,
          published: false,
        }),
      ).expect(200);

      await anonymously(id).expect(404);
    });

    it("shows the image in the public profile, directory, and wiki responses", async () => {
      const id = await uploadedAvatar();
      await saveProfile(
        profileBody({ avatarStyle: "IMAGE", avatarImageId: id }),
      ).expect(200);
      const slug = await createWorld("Ashen Reach");
      const avatar = { kind: "image", url: `${API}/images/${id}` };

      const profile = await request(server())
        .get("/v1/creators/ada")
        .expect(200);
      const worlds = await request(server()).get("/v1/worlds").expect(200);
      const wiki = await request(server())
        .get(`/v1/worlds/${slug}`)
        .expect(200);

      expect(profile.body).toEqual({
        handle: "ada",
        displayName: "Ada Quill",
        bio: null,
        links: [],
        avatar,
        worlds: [{ name: "Ashen Reach", slug, description: null }],
      });
      expect(worlds.body).toEqual({
        worlds: [
          {
            id: expect.any(String),
            name: "Ashen Reach",
            slug,
            description: null,
            credit: {
              kind: "profile",
              handle: "ada",
              name: "Ada Quill",
              avatar,
            },
            recordCount: 0,
            updatedAt: expect.any(String),
          },
        ],
        nextOffset: null,
      });
      expect(wiki.body.credit).toEqual({
        kind: "profile",
        handle: "ada",
        name: "Ada Quill",
        avatar,
      });
    });
  });

  describe("image sweep", () => {
    const later = () => new Date(Date.now() + SWEEP_GRACE_MS + 60_000);

    it("keeps the current avatar and deletes account images nothing uses", async () => {
      const avatar = await uploadedAvatar();
      const unused = await uploadedAvatar();
      await saveProfile(
        profileBody({ avatarStyle: "IMAGE", avatarImageId: avatar }),
      ).expect(200);

      const deleted = await module.get(ImageSweepService).sweep(later());

      expect(deleted).toEqual([unused]);
      expect(
        (await prisma.image.findMany({ select: { id: true } })).map(
          (i) => i.id,
        ),
      ).toEqual([avatar]);
      expect(storage.objects.size).toBe(1);
    });

    it("deletes a replaced or removed avatar", async () => {
      const first = await uploadedAvatar();
      await saveProfile(
        profileBody({ avatarStyle: "IMAGE", avatarImageId: first }),
      ).expect(200);
      const second = await uploadedAvatar();
      await saveProfile(
        profileBody({ avatarStyle: "IMAGE", avatarImageId: second }),
      ).expect(200);

      expect(await module.get(ImageSweepService).sweep(later())).toEqual([
        first,
      ]);

      await saveProfile(profileBody({ avatarStyle: "NONE" })).expect(200);

      expect(await module.get(ImageSweepService).sweep(later())).toEqual([
        second,
      ]);
      expect(storage.objects.size).toBe(0);
    });
  });
});
