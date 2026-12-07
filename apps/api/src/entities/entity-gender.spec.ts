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

type Method = "get" | "post" | "patch";

const PRONOUNS_OFF_MESSAGE =
  'Pronouns are turned off for this world. Turn on "Use pronouns" in world settings first.';

describe("Gender, pronouns, and the Use pronouns setting (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let authCookie: string;
  let csrfToken: string;
  let projectSlug: string;
  let mcp: TestMcpClient;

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
    const res = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ name: "Galaxy", visibility: "PUBLIC" })
      .expect(201);
    projectSlug = res.body.slug;
    const key = await module
      .get(ApiKeysService)
      .create(res.body.id, auth.user.id, {
        name: "rw",
        permissions: "READ_WRITE",
      });
    mcp = new TestMcpClient(app, `/v1/mcp/${projectSlug}`, key.key);
  });

  function call(method: Method, path: string, body?: object) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${projectSlug}${path}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken);
    return body ? req.send(body) : req;
  }

  function setUsePronouns(usePronouns: boolean) {
    return request(app.getHttpServer())
      .patch(`/v1/projects/${projectSlug}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ usePronouns });
  }

  async function createEntity(type: string, name: string, extra = {}) {
    const res = await call("post", "/entities", { type, name, ...extra });
    expect(res.status).toBe(201);
    return res.body as { id: string; slug: string };
  }

  async function hubCharacter(slug: string) {
    const res = await call("get", `/entities/${slug}`).expect(200);
    return res.body.character as Record<string, unknown>;
  }

  async function wikiCharacter(slug: string) {
    const res = await request(app.getHttpServer())
      .get(`/v1/worlds/${projectSlug}/entities/${slug}`)
      .expect(200);
    return res.body.character as Record<string, unknown>;
  }

  async function mcpCharacter(slug: string) {
    const res = await mcp.call<{ character: Record<string, unknown> }>(
      "get_entity",
      { entitySlug: slug },
    );
    expect(res.ok).toBe(true);
    return res.data.character;
  }

  it("stores a character's gender as typed and reads it back", async () => {
    const { slug } = await createEntity("CHARACTER", "C-3PO");
    await call("patch", `/entities/${slug}`, {
      character: { gender: "Droid (masculine programming)" },
    }).expect(200);

    expect(await hubCharacter(slug)).toMatchObject({
      gender: "Droid (masculine programming)",
    });
  });

  it("stores empty gender text as nothing", async () => {
    const { slug } = await createEntity("CHARACTER", "Rey", {
      character: { gender: "Female" },
    });
    await call("patch", `/entities/${slug}`, {
      character: { gender: "" },
    }).expect(200);

    expect(await hubCharacter(slug)).toMatchObject({ gender: null });
  });

  it("refuses pronouns while the world doesn't use them", async () => {
    const { slug } = await createEntity("CHARACTER", "Rey");

    const res = await call("patch", `/entities/${slug}`, {
      character: { pronouns: "she/her", species: "Human" },
    }).expect(400);

    expect(res.body.message).toBe(PRONOUNS_OFF_MESSAGE);
    expect(await hubCharacter(slug)).toMatchObject({
      species: null,
      pronouns: null,
    });
  });

  it("refuses pronouns on create while the world doesn't use them", async () => {
    const res = await call("post", "/entities", {
      type: "CHARACTER",
      name: "Rey",
      character: { pronouns: "she/her" },
    }).expect(400);

    expect(res.body.message).toBe(PRONOUNS_OFF_MESSAGE);
  });

  it("refuses pronouns over MCP while the world doesn't use them", async () => {
    const { slug } = await createEntity("CHARACTER", "Rey");

    const res = await mcp.run<{ error: string }>("update_entity", {
      entitySlug: slug,
      character: { pronouns: "she/her" },
    });

    expect(res.ok).toBe(false);
    expect(res.data.error).toBe(PRONOUNS_OFF_MESSAGE);
  });

  it("hides saved pronouns while the setting is off and shows them again when it's back on", async () => {
    await setUsePronouns(true).expect(200);
    const { slug } = await createEntity("CHARACTER", "Xe Example", {
      character: { gender: "Nonbinary" },
    });
    await call("patch", `/entities/${slug}`, {
      character: { pronouns: "xe/xem" },
    }).expect(200);

    const shownOn = { gender: "Nonbinary", pronouns: "xe/xem" };
    expect(await hubCharacter(slug)).toMatchObject(shownOn);

    await setUsePronouns(false).expect(200);
    expect(await hubCharacter(slug)).toMatchObject({ pronouns: null });
    expect(await wikiCharacter(slug)).toMatchObject({ pronouns: null });
    const offOverMcp = await mcpCharacter(slug);
    expect(offOverMcp).toEqual({
      entityId: expect.any(String),
      gender: "Nonbinary",
      customFields: {},
    });
    await call("patch", `/entities/${slug}`, {
      character: { species: "Human" },
    }).expect(200);

    await setUsePronouns(true).expect(200);
    expect(await hubCharacter(slug)).toMatchObject({
      ...shownOn,
      species: "Human",
    });
    expect(await wikiCharacter(slug)).toMatchObject(shownOn);
    expect(await mcpCharacter(slug)).toMatchObject(shownOn);
  });

  it("changing Use pronouns adds no history entry, and undoing an earlier world edit leaves it as it is", async () => {
    await request(app.getHttpServer())
      .patch(`/v1/projects/${projectSlug}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ name: "Far Galaxy" })
      .expect(200);
    projectSlug = "far-galaxy";
    await setUsePronouns(true).expect(200);

    const listed = await call("get", "/history").expect(200);
    // Newest first: the rename, then the world's creation.
    const entries = listed.body.entries as { id: string; operation: string }[];
    expect(entries.map((e) => e.operation)).toEqual(["UPDATE", "CREATE"]);
    const rename = entries[0]!;

    await call("post", `/history/${rename.id}/undo`).expect(200);
    projectSlug = "galaxy";
    const afterUndo = await call("get", "").expect(200);
    expect(afterUndo.body).toMatchObject({
      name: "Galaxy",
      usePronouns: true,
    });
    const after = await call("get", "/history").expect(200);
    expect(
      (after.body.entries as { operation: string }[]).map((e) => e.operation),
    ).toEqual(["UNDO", "UPDATE", "CREATE"]);
  });

  it("refuses gender for an entity type that has no character fields", async () => {
    const { slug } = await createEntity("LOCATION", "Tatooine");

    const res = await call("patch", `/entities/${slug}`, {
      character: { gender: "Male" },
    }).expect(400);

    expect(res.body.message).toBe("A location can't have character fields.");
  });

  it("lists the relationships to relabel when a gender change goes through MCP, and leaves their labels alone", async () => {
    const anakin = await createEntity("CHARACTER", "Anakin Skywalker", {
      character: { gender: "Male" },
    });
    const luke = await createEntity("CHARACTER", "Luke Skywalker", {
      character: { gender: "Male" },
    });
    const rel = await call("post", "/relationships", {
      sourceEntitySlug: anakin.slug,
      targetEntitySlug: luke.slug,
      label: "Father of",
      targetLabel: "Son of",
    }).expect(201);

    const res = await mcp.run<{
      relabelSuggestions?: unknown;
    }>("update_entity", {
      entitySlug: luke.slug,
      character: { gender: "Female" },
    });

    expect(res.ok).toBe(true);
    expect(res.data.relabelSuggestions).toEqual([
      {
        relationshipId: rel.body.id,
        side: "target",
        from: "Son of",
        to: "Daughter of",
        other: { name: "Anakin Skywalker", slug: "anakin-skywalker" },
      },
    ]);
    const stored = await prisma.relationship.findUniqueOrThrow({
      where: { id: rel.body.id },
    });
    expect({ label: stored.label, targetLabel: stored.targetLabel }).toEqual({
      label: "Father of",
      targetLabel: "Son of",
    });
  });

  it("leaves relabelSuggestions out when an MCP update doesn't change the gender column", async () => {
    const luke = await createEntity("CHARACTER", "Luke Skywalker", {
      character: { gender: "Male" },
    });

    const res = await mcp.run<Record<string, unknown>>("update_entity", {
      entitySlug: luke.slug,
      character: { species: "Human" },
    });

    expect(res.ok).toBe(true);
    expect(res.data).not.toHaveProperty("relabelSuggestions");
  });
});
