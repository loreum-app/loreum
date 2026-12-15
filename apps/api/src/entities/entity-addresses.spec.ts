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
import { TestMcpClient } from "../test/mcp-client";
import { ApiKeysService } from "../api-keys/api-keys.service";

type Method = "get" | "post" | "patch" | "delete";

interface Found {
  id: string;
  name: string;
  slug: string;
}

/*
 * Addresses that lead to an entity besides its current slug: slugs it had
 * before a rename, and the slug form of an other name only it has.
 */
describe("Entity addresses (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let authCookie: string;
  let csrfToken: string;
  let projectSlug: string;
  let projectId: string;
  let userId: string;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    const auth = await createAuthenticatedUser(prisma, module);
    authCookie = auth.cookie;
    csrfToken = auth.csrfToken;
    userId = auth.user.id;
    const res = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ name: "Galaxy", visibility: "PUBLIC" })
      .expect(201);
    projectSlug = res.body.slug;
    projectId = res.body.id;
  });

  function call(method: Method, path: string, body?: object) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${projectSlug}${path}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken);
    return body ? req.send(body) : req;
  }

  function publicGet(path: string) {
    return request(app.getHttpServer()).get(`/v1/worlds/${projectSlug}${path}`);
  }

  async function createCharacter(name: string, extra: object = {}) {
    const res = await call("post", "/entities", {
      type: "CHARACTER",
      name,
      ...extra,
    }).expect(201);
    return res.body as Found;
  }

  async function rename(slug: string, name: string, extra: object = {}) {
    const res = await call("patch", `/entities/${slug}`, {
      name,
      ...extra,
    }).expect(200);
    return res.body as Found;
  }

  /** Undoes the entity's latest change still undoable, or its creation. */
  async function undoLatest(entityId: string, operation?: "CREATE") {
    const history = await call(
      "get",
      `/history?targetModel=Entity&targetId=${entityId}`,
    ).expect(200);
    const entries = history.body.entries as {
      id: string;
      operation: string;
      undoneByEntryId: string | null;
    }[];
    const entry = entries.find(
      (e) =>
        e.operation !== "UNDO" &&
        !e.undoneByEntryId &&
        (!operation || e.operation === operation),
    );
    if (!entry) throw new Error("No change to undo");
    await call("post", `/history/${entry.id}/undo`).expect(200);
  }

  function found(body: Found): Found {
    return { id: body.id, name: body.name, slug: body.slug };
  }

  describe("in the workspace API", () => {
    it("finds a renamed entity by its old slug and reports the current one", async () => {
      const vader = await createCharacter("Darth Vader");
      await rename("darth-vader", "Anakin Skywalker");

      const res = await call("get", "/entities/darth-vader").expect(200);

      expect(found(res.body)).toEqual({
        id: vader.id,
        name: "Anakin Skywalker",
        slug: "anakin-skywalker",
      });
    });

    it("keeps every slug of an entity renamed twice", async () => {
      const vader = await createCharacter("Darth Vader");
      await rename("darth-vader", "Lord Vader");
      await rename("lord-vader", "Anakin Skywalker");

      const first = await call("get", "/entities/darth-vader").expect(200);
      const second = await call("get", "/entities/lord-vader").expect(200);

      expect(found(first.body)).toEqual({
        id: vader.id,
        name: "Anakin Skywalker",
        slug: "anakin-skywalker",
      });
      expect(found(second.body)).toEqual(found(first.body));
    });

    it("opens the entity that has a slug now, not the one that had it before", async () => {
      await createCharacter("Darth Vader");
      await rename("darth-vader", "Anakin Skywalker");
      const newcomer = await createCharacter("Darth Vader");

      const res = await call("get", "/entities/darth-vader").expect(200);

      expect(found(res.body)).toEqual({
        id: newcomer.id,
        name: "Darth Vader",
        slug: "darth-vader",
      });
    });

    it("leads an old slug to the entity that most recently gave it up", async () => {
      await createCharacter("Darth Vader");
      await rename("darth-vader", "Anakin Skywalker");
      const newcomer = await createCharacter("Darth Vader");
      await rename("darth-vader", "Darth Maul");

      const res = await call("get", "/entities/darth-vader").expect(200);

      expect(found(res.body)).toEqual({
        id: newcomer.id,
        name: "Darth Maul",
        slug: "darth-maul",
      });
    });

    it("keeps the slug an undone rename gave up", async () => {
      const vader = await createCharacter("Darth Vader");
      await rename("darth-vader", "Anakin Skywalker");
      const history = await call(
        "get",
        `/history?targetModel=Entity&targetId=${vader.id}`,
      ).expect(200);
      await call("post", `/history/${history.body.entries[0].id}/undo`).expect(
        200,
      );

      const res = await call("get", "/entities/anakin-skywalker").expect(200);

      expect(found(res.body)).toEqual({
        id: vader.id,
        name: "Darth Vader",
        slug: "darth-vader",
      });
    });

    it("gives an old slug back to the entity that gave it up when the rename that took it is undone", async () => {
      const anakin = await createCharacter("Darth Vader");
      await rename("darth-vader", "Anakin Skywalker");
      const clone = await createCharacter("Vader Clone");
      await rename("vader-clone", "Darth Vader");

      await undoLatest(clone.id);

      const res = await call("get", "/entities/darth-vader").expect(200);
      expect(found(res.body)).toEqual({
        id: anakin.id,
        name: "Anakin Skywalker",
        slug: "anakin-skywalker",
      });
    });

    it("refuses to change an entity by an old slug and names the current one", async () => {
      await createCharacter("Darth Vader");
      await rename("darth-vader", "Anakin Skywalker");

      const res = await call("patch", "/entities/darth-vader", {
        summary: "Chosen One",
      }).expect(404);

      expect(res.body.message).toBe(
        'No entity has the slug "darth-vader" now; it leads to "anakin-skywalker". Use that slug to change it.',
      );
    });

    it("stores each other name's slug form for address lookups", async () => {
      const palpatine = await createCharacter("Emperor Palpatine", {
        names: [{ name: "Darth Sidious" }, { name: "Padmé's Senator" }],
      });

      const rows = await prisma.entityName.findMany({
        where: { entityId: palpatine.id },
        orderBy: { position: "asc" },
        select: { name: true, slug: true },
      });
      expect(rows).toEqual([
        { name: "Darth Sidious", slug: "darth-sidious" },
        { name: "Padmé's Senator", slug: "padmes-senator" },
      ]);
    });

    it("finds an entity by the slug form of an other name, secret ones included", async () => {
      const palpatine = await createCharacter("Emperor Palpatine", {
        names: [
          { name: "Darth Sidious" },
          { name: "The Phantom", secret: true },
        ],
      });

      const byName = await call("get", "/entities/darth-sidious").expect(200);
      const bySecretName = await call("get", "/entities/the-phantom").expect(
        200,
      );

      const expected = {
        id: palpatine.id,
        name: "Emperor Palpatine",
        slug: "emperor-palpatine",
      };
      expect(found(byName.body)).toEqual(expected);
      expect(found(bySecretName.body)).toEqual(expected);
    });

    it("returns 404 for an other name that two entities share", async () => {
      await createCharacter("Emperor Palpatine", {
        names: [{ name: "Darth Sidious" }],
      });
      await createCharacter("Sheev Impostor", {
        names: [{ name: "Darth Sidious" }],
      });

      const res = await call("get", "/entities/darth-sidious").expect(404);

      expect(res.body.message).toBe("Entity not found");
    });

    it("forgets an entity's old slugs when the entity is deleted", async () => {
      await createCharacter("Darth Vader");
      await rename("darth-vader", "Anakin Skywalker");
      await call("delete", "/entities/anakin-skywalker").expect(204);

      await call("get", "/entities/darth-vader").expect(404);
      expect(await prisma.entityFormerSlug.count()).toBe(0);
    });

    it("brings back a deleted entity's old slugs when the delete is undone", async () => {
      const vader = await createCharacter("Darth Vader");
      await rename("darth-vader", "Lord Vader");
      await rename("lord-vader", "Anakin Skywalker");
      await call("delete", "/entities/anakin-skywalker").expect(204);
      await undoLatest(vader.id);

      const first = await call("get", "/entities/darth-vader").expect(200);
      const second = await call("get", "/entities/lord-vader").expect(200);

      const expected = {
        id: vader.id,
        name: "Anakin Skywalker",
        slug: "anakin-skywalker",
      };
      expect(found(first.body)).toEqual(expected);
      expect(found(second.body)).toEqual(expected);
    });

    it("restores a deleted entity without the old slugs other entities took meanwhile", async () => {
      const vader = await createCharacter("Darth Vader");
      await rename("darth-vader", "Lord Vader");
      await rename("lord-vader", "Anakin Skywalker");
      await call("delete", "/entities/anakin-skywalker").expect(204);
      // One old slug becomes another entity's slug, the other its old slug.
      const maul = await createCharacter("Lord Vader");
      await rename("lord-vader", "Darth Maul");
      const newcomer = await createCharacter("Darth Vader");
      await undoLatest(vader.id);

      const byOld = await call("get", "/entities/lord-vader").expect(200);
      const byCurrent = await call("get", "/entities/darth-vader").expect(200);
      const restored = await call("get", "/entities/anakin-skywalker").expect(
        200,
      );

      expect(found(byOld.body)).toEqual({
        id: maul.id,
        name: "Darth Maul",
        slug: "darth-maul",
      });
      expect(found(byCurrent.body)).toEqual({
        id: newcomer.id,
        name: "Darth Vader",
        slug: "darth-vader",
      });
      expect(found(restored.body)).toEqual({
        id: vader.id,
        name: "Anakin Skywalker",
        slug: "anakin-skywalker",
      });
    });

    it("still undoes the creation of an entity that has old slugs", async () => {
      const vader = await createCharacter("Darth Vader");
      await rename("darth-vader", "Anakin Skywalker");
      await undoLatest(vader.id);
      await undoLatest(vader.id, "CREATE");

      await call("get", "/entities/darth-vader").expect(404);
      await call("get", "/entities/anakin-skywalker").expect(404);
    });
  });

  describe("other name addresses", () => {
    async function nameSlugs(entityId: string) {
      return (
        await prisma.entityName.findMany({
          where: { entityId },
          orderBy: { position: "asc" },
          select: { slug: true },
        })
      ).map((n) => n.slug);
    }

    it("gives an other name a counter when another entity's slug or old slug already has its address", async () => {
      await createCharacter("Old Ben");
      await createCharacter("Darth Vader");
      await rename("darth-vader", "Anakin Skywalker");
      const kenobi = await createCharacter("Obi-Wan Kenobi", {
        names: [{ name: "Old Ben" }, { name: "Darth Vader" }],
      });

      expect(await nameSlugs(kenobi.id)).toEqual([
        "old-ben-1",
        "darth-vader-1",
      ]);
      expect(found((await call("get", "/entities/old-ben-1")).body)).toEqual({
        id: kenobi.id,
        name: "Obi-Wan Kenobi",
        slug: "obi-wan-kenobi",
      });
    });

    it("keeps a name's address when the entity's names are saved again", async () => {
      await createCharacter("Old Ben");
      const kenobi = await createCharacter("Obi-Wan Kenobi", {
        names: [{ name: "Old Ben" }],
      });
      // The entity that had the address is renamed, freeing it.
      await rename("old-ben", "Ben Lars");

      await call("patch", "/entities/obi-wan-kenobi", {
        names: [{ name: "Old Ben" }, { name: "General Kenobi" }],
      }).expect(200);

      expect(await nameSlugs(kenobi.id)).toEqual([
        "old-ben-1",
        "general-kenobi",
      ]);
    });

    it("gives a new entity a counter when another entity's public other name has its address, but not for a secret one", async () => {
      await createCharacter("Obi-Wan Kenobi", {
        names: [{ name: "Old Ben" }, { name: "The Negotiator", secret: true }],
      });

      const ben = await createCharacter("Old Ben");
      const negotiator = await createCharacter("The Negotiator");

      expect([ben.slug, negotiator.slug]).toEqual([
        "old-ben-1",
        "the-negotiator",
      ]);
    });
  });

  describe("on the public wiki", () => {
    it("serves the article for an old slug with the current slug to redirect to", async () => {
      const vader = await createCharacter("Darth Vader");
      await rename("darth-vader", "Anakin Skywalker");

      const res = await publicGet("/entities/darth-vader").expect(200);

      expect(found(res.body)).toEqual({
        id: vader.id,
        name: "Anakin Skywalker",
        slug: "anakin-skywalker",
      });
    });

    it("finds an entity by a public other name only", async () => {
      const palpatine = await createCharacter("Emperor Palpatine", {
        names: [
          { name: "Darth Sidious" },
          { name: "The Phantom", secret: true },
        ],
      });

      const byName = await publicGet("/entities/darth-sidious").expect(200);
      await publicGet("/entities/the-phantom").expect(404);

      expect(found(byName.body)).toEqual({
        id: palpatine.id,
        name: "Emperor Palpatine",
        slug: "emperor-palpatine",
      });
    });

    it("ignores a secret name when deciding whether an other name is unique", async () => {
      const palpatine = await createCharacter("Emperor Palpatine", {
        names: [{ name: "Darth Sidious" }],
      });
      await createCharacter("Sheev Impostor", {
        names: [{ name: "Darth Sidious", secret: true }],
      });

      const res = await publicGet("/entities/darth-sidious").expect(200);

      expect(found(res.body)).toEqual({
        id: palpatine.id,
        name: "Emperor Palpatine",
        slug: "emperor-palpatine",
      });
    });

    it("does not follow an old slug that is now one of the entity's secret names", async () => {
      const killer = await createCharacter("Masked Killer");
      await rename("masked-killer", "John Smith", {
        names: [{ name: "Masked Killer", secret: true }],
      });

      await publicGet("/entities/masked-killer").expect(404);
      const owner = await call("get", "/entities/masked-killer").expect(200);
      expect(found(owner.body)).toEqual({
        id: killer.id,
        name: "John Smith",
        slug: "john-smith",
      });
    });

    it("does not follow an old slug whose name is now a secret other name, though the slug had a number added", async () => {
      await call("post", "/entities", {
        type: "LOCATION",
        name: "Masked Killer",
      }).expect(201);
      const killer = await createCharacter("Masked Killer");
      expect(killer.slug).toBe("masked-killer-1");
      await rename("masked-killer-1", "John Smith", {
        names: [{ name: "masked  killer", secret: true }],
      });

      await publicGet("/entities/masked-killer-1").expect(404);
      const owner = await call("get", "/entities/masked-killer-1").expect(200);
      expect(found(owner.body)).toEqual({
        id: killer.id,
        name: "John Smith",
        slug: "john-smith",
      });
    });

    it("stops following an old slug once its name is made a secret other name", async () => {
      await call("post", "/entities", {
        type: "LOCATION",
        name: "Masked Killer",
      }).expect(201);
      await createCharacter("Masked Killer");
      await rename("masked-killer-1", "John Smith");
      await publicGet("/entities/masked-killer-1").expect(200);

      await call("patch", "/entities/john-smith", {
        names: [{ name: "Masked Killer", secret: true }],
      }).expect(200);

      await publicGet("/entities/masked-killer-1").expect(404);
    });

    it("lists each entity's public other names in order", async () => {
      await createCharacter("Anakin Skywalker", {
        names: [
          { name: "Darth Vader" },
          { name: "Ani", secret: true },
          { name: "Lord Vader" },
        ],
      });
      await createCharacter("Leia Organa");

      const res = await publicGet("/entities").expect(200);

      expect(
        res.body.map((e: { name: string; names: unknown }) => ({
          name: e.name,
          names: e.names,
        })),
      ).toEqual([
        {
          name: "Anakin Skywalker",
          names: [{ name: "Darth Vader" }, { name: "Lord Vader" }],
        },
        { name: "Leia Organa", names: [] },
      ]);
    });
  });

  describe("old addresses, for the owner", () => {
    it("lists an old slug whose name differs from the entity's secret name as one the public wiki follows", async () => {
      const killer = await createCharacter("Masked Killer");
      await rename("masked-killer", "John Smith", {
        names: [{ name: "The Masked Killer", secret: true }],
      });

      const owner = await call("get", "/entities/john-smith").expect(200);

      expect(owner.body.formerSlugs).toEqual([
        { slug: "masked-killer", name: "Masked Killer", public: true },
      ]);
      const wiki = await publicGet("/entities/masked-killer").expect(200);
      expect(wiki.body.id).toBe(killer.id);
      expect(wiki.body).not.toHaveProperty("formerSlugs");
    });

    it("lists an old slug whose name is now a secret other name as one the public wiki does not follow", async () => {
      await createCharacter("Darth Vader");
      await rename("darth-vader", "Lord Vader");
      await rename("lord-vader", "Anakin Skywalker");

      const res = await call("patch", "/entities/anakin-skywalker", {
        names: [{ name: "Lord Vader", secret: true }],
      }).expect(200);

      expect(res.body.formerSlugs).toEqual([
        { slug: "darth-vader", name: "Darth Vader", public: true },
        { slug: "lord-vader", name: "Lord Vader", public: false },
      ]);
    });

    it("leaves out an old slug that another entity has now", async () => {
      await createCharacter("Masked Killer");
      await rename("masked-killer", "John Smith");
      await createCharacter("Masked Killer");

      const owner = await call("get", "/entities/john-smith").expect(200);

      expect(owner.body.formerSlugs).toEqual([]);
    });

    it("never appears in the public wiki's entity list", async () => {
      await createCharacter("Masked Killer");
      await rename("masked-killer", "John Smith");

      const res = await publicGet("/entities").expect(200);

      expect(res.body).toHaveLength(1);
      expect(res.body[0]).not.toHaveProperty("formerSlugs");
    });
  });

  describe("over MCP", () => {
    it("refuses to update or delete an entity by an old slug and names the current one", async () => {
      await createCharacter("Darth Vader");
      await rename("darth-vader", "Anakin Skywalker");
      const key = await module.get(ApiKeysService).create(projectId, userId, {
        name: "write",
        permissions: "READ_WRITE",
      });
      const mcp = new TestMcpClient(app, `/v1/mcp/${projectSlug}`, key.key);
      const message =
        'No entity has the slug "darth-vader" now; it leads to "anakin-skywalker". Use that slug to change it.';

      const update = await mcp.run("update_entity", {
        entitySlug: "darth-vader",
        summary: "Chosen One",
      });
      const remove = await mcp.run("delete_entity", {
        entitySlug: "darth-vader",
      });

      expect([update.ok, update.data]).toEqual([false, { error: message }]);
      expect([remove.ok, remove.data]).toEqual([false, { error: message }]);
      await call("get", "/entities/anakin-skywalker").expect(200);
    });

    it("reads an entity by its old slug and returns the current slug", async () => {
      const vader = await createCharacter("Darth Vader");
      await rename("darth-vader", "Anakin Skywalker");
      const key = await module.get(ApiKeysService).create(projectId, userId, {
        name: "read",
        permissions: "READ_ONLY",
      });
      const mcp = new TestMcpClient(app, `/v1/mcp/${projectSlug}`, key.key);

      const read = await mcp.call<Found>("get_entity", {
        entitySlug: "darth-vader",
      });

      expect(read.ok).toBe(true);
      expect(found(read.data)).toEqual({
        id: vader.id,
        name: "Anakin Skywalker",
        slug: "anakin-skywalker",
      });
    });
  });
});
