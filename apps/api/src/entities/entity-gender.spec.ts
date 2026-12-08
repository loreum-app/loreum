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

type Method = "get" | "post" | "put" | "patch";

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

  /** The character extension as the hub returns it, with unset fields null. */
  function hubShape(fields: Record<string, unknown> = {}) {
    return {
      entityId: expect.any(String),
      status: null,
      species: null,
      age: null,
      gender: null,
      pronouns: null,
      role: null,
      voiceNotes: null,
      customFields: {},
      ...fields,
    };
  }

  /** The character as the public wiki shows it. */
  function wikiShape(fields: Record<string, unknown> = {}) {
    return {
      species: null,
      age: null,
      gender: null,
      pronouns: null,
      role: null,
      customFields: {},
      ...fields,
    };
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

    expect(await hubCharacter(slug)).toEqual(
      hubShape({ gender: "Droid (masculine programming)" }),
    );
  });

  it("stores empty gender text as nothing", async () => {
    const { slug } = await createEntity("CHARACTER", "Rey", {
      character: { gender: "Female" },
    });
    await call("patch", `/entities/${slug}`, {
      character: { gender: "" },
    }).expect(200);

    expect(await hubCharacter(slug)).toEqual(hubShape());
  });

  it("refuses pronouns while the world doesn't use them", async () => {
    const { slug } = await createEntity("CHARACTER", "Rey");

    const res = await call("patch", `/entities/${slug}`, {
      character: { pronouns: "she/her", species: "Human" },
    }).expect(400);

    expect(res.body.message).toBe(PRONOUNS_OFF_MESSAGE);
    expect(await hubCharacter(slug)).toEqual(hubShape());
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
    expect(await hubCharacter(slug)).toEqual(hubShape(shownOn));

    await setUsePronouns(false).expect(200);
    expect(await hubCharacter(slug)).toEqual(hubShape({ gender: "Nonbinary" }));
    expect(await wikiCharacter(slug)).toEqual(
      wikiShape({ gender: "Nonbinary" }),
    );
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
    expect(await hubCharacter(slug)).toEqual(
      hubShape({ ...shownOn, species: "Human" }),
    );
    expect(await wikiCharacter(slug)).toEqual(
      wikiShape({ ...shownOn, species: "Human" }),
    );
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

  it("masks pronouns in the REST list and the create response while the setting is off", async () => {
    await setUsePronouns(true).expect(200);
    const { slug } = await createEntity("CHARACTER", "Xe Example", {
      character: { pronouns: "xe/xem" },
    });
    await setUsePronouns(false).expect(200);

    const listed = await call("get", "/entities").expect(200);
    expect(
      (listed.body as { slug: string; character: unknown }[]).find(
        (e) => e.slug === slug,
      )?.character,
    ).toEqual({
      entityId: expect.any(String),
      status: null,
      species: null,
      age: null,
      gender: null,
      pronouns: null,
      role: null,
      voiceNotes: null,
      customFields: {},
    });

    await setUsePronouns(true).expect(200);
    const again = await call("get", "/entities").expect(200);
    expect(
      (again.body as { slug: string; character: { pronouns: string } }[]).find(
        (e) => e.slug === slug,
      )?.character.pronouns,
    ).toBe("xe/xem");
  });

  it("returns a created character's pronouns as null when unset and as typed when set, while the setting is on", async () => {
    await setUsePronouns(true).expect(200);

    const unset = await call("post", "/entities", {
      type: "CHARACTER",
      name: "Rey",
    }).expect(201);
    const set = await call("post", "/entities", {
      type: "CHARACTER",
      name: "Xe Example",
      character: { pronouns: "xe/xem" },
    }).expect(201);

    expect(unset.body.character.pronouns).toBeNull();
    expect(set.body.character.pronouns).toBe("xe/xem");
  });

  it("leaves the pronouns key out of MCP list_entities and create_entity results while the setting is off", async () => {
    await setUsePronouns(true).expect(200);
    await createEntity("CHARACTER", "Xe Example", {
      character: { pronouns: "xe/xem", gender: "Nonbinary" },
    });
    await setUsePronouns(false).expect(200);

    const listed = await mcp.call<{ slug: string; character: object }[]>(
      "list_entities",
      { type: "CHARACTER" },
    );
    expect(listed.data.map((e) => e.character)).toEqual([
      { entityId: expect.any(String), gender: "Nonbinary", customFields: {} },
    ]);

    const created = await mcp.run<{ character: object }>("create_entity", {
      type: "CHARACTER",
      name: "Rey",
      character: { gender: "Female" },
    });
    expect(created.data.character).toEqual({
      entityId: expect.any(String),
      gender: "Female",
      customFields: {},
    });
  });

  it("refuses a block for another entity type when creating", async () => {
    const res = await call("post", "/entities", {
      type: "LOCATION",
      name: "Tatooine",
      character: { pronouns: "she/her" },
    }).expect(400);

    expect(res.body.message).toBe("A location can't have character fields.");
  });

  it("writes one history entry for a name and setting edit together, and undoing the rename leaves the setting", async () => {
    await request(app.getHttpServer())
      .patch(`/v1/projects/${projectSlug}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ name: "Far Galaxy", usePronouns: true })
      .expect(200);
    projectSlug = "far-galaxy";

    const listed = await call("get", "/history").expect(200);
    const entries = listed.body.entries as { id: string; operation: string }[];
    expect(entries.map((e) => e.operation)).toEqual(["UPDATE", "CREATE"]);

    await call("post", `/history/${entries[0]!.id}/undo`).expect(200);
    projectSlug = "galaxy";
    const after = await call("get", "").expect(200);
    expect(after.body).toMatchObject({ name: "Galaxy", usePronouns: true });
  });

  it("changes Use pronouns over MCP without a history entry", async () => {
    const res = await mcp.call<{
      historyEntryId: string | null;
      results: { project: { usePronouns: boolean } };
    }>("world", { project: { usePronouns: true } });

    expect(res.ok).toBe(true);
    // MCP output drops nulls, so a null historyEntryId arrives as no key.
    expect(res.data).not.toHaveProperty("historyEntryId");
    expect(res.data.results.project.usePronouns).toBe(true);
    const listed = await call("get", "/history").expect(200);
    expect(
      (listed.body.entries as { operation: string }[]).map((e) => e.operation),
    ).toEqual(["CREATE"]);
  });

  describe("history after pronouns are saved and the setting is turned off", () => {
    async function savePronounsThenTurnOff() {
      await setUsePronouns(true).expect(200);
      const { id, slug } = await createEntity("CHARACTER", "Xe Example", {
        character: { pronouns: "she/her" },
      });
      await call("patch", `/entities/${slug}`, {
        character: { pronouns: "xe/xem" },
      }).expect(200);
      return { id, slug };
    }

    const pronounChanges = (
      entries: { operation: string; changes: object[] }[],
    ) =>
      entries
        .filter((e) => e.operation === "UPDATE")
        .flatMap((e) => e.changes)
        .filter((c) => (c as { field?: string }).field === "pronouns");

    it("shows the old and new values while the setting is on", async () => {
      const { id } = await savePronounsThenTurnOff();

      const res = await call(
        "get",
        `/history?targetModel=Entity&targetId=${id}`,
      ).expect(200);

      expect(pronounChanges(res.body.entries)).toEqual([
        {
          kind: "value",
          field: "pronouns",
          label: "Pronouns",
          before: "she/her",
          after: "xe/xem",
          summary: "Changed Pronouns from she/her to xe/xem",
        },
      ]);
    });

    function keysOf(value: unknown): string[] {
      if (Array.isArray(value)) return value.flatMap(keysOf);
      if (value === null || typeof value !== "object") return [];
      return Object.entries(value).flatMap(([k, v]) => [k, ...keysOf(v)]);
    }

    it("returns no pronouns key anywhere in REST history responses while the setting is off", async () => {
      const { id } = await savePronounsThenTurnOff();
      await setUsePronouns(false).expect(200);

      const listed = await call(
        "get",
        `/history?targetModel=Entity&targetId=${id}`,
      ).expect(200);
      const entries = listed.body.entries as {
        id: string;
        operation: string;
      }[];
      const detail = await call("get", `/history/${entries[0]!.id}`).expect(
        200,
      );
      const undone = await call(
        "post",
        `/history/${entries[0]!.id}/undo`,
      ).expect(200);

      expect(keysOf(listed.body)).not.toContain("pronouns");
      expect(keysOf(detail.body)).not.toContain("pronouns");
      expect(keysOf(undone.body)).not.toContain("pronouns");
      // The stored history keeps them: undoing brought "she/her" back.
      await setUsePronouns(true).expect(200);
      expect(
        await hubCharacter(
          (await call("get", "/entities").expect(200)).body[0].slug,
        ),
      ).toEqual(hubShape({ pronouns: "she/her" }));
    });

    it("keeps a custom field called pronouns in REST history while only the built-in field is hidden", async () => {
      await call("put", "/entity-schemas/CHARACTER", {
        fieldSchema: [
          { key: "pronouns", label: "Pronouns note", type: "text" },
        ],
      }).expect(200);
      await setUsePronouns(true).expect(200);
      const { id, slug } = await createEntity("CHARACTER", "Xe Example");
      await call("patch", `/entities/${slug}`, {
        character: {
          pronouns: "xe/xem",
          customFields: { pronouns: "ask first" },
        },
      }).expect(200);
      await setUsePronouns(false).expect(200);

      const listed = await call(
        "get",
        `/history?targetModel=Entity&targetId=${id}`,
      ).expect(200);
      const update = (
        listed.body.entries as {
          operation: string;
          afterData: Record<string, unknown>;
        }[]
      ).find((e) => e.operation === "UPDATE")!;

      expect(update.afterData.customFields).toEqual({ pronouns: "ask first" });
      expect(update.afterData).not.toHaveProperty("pronouns");
    });

    it("still returns the pronouns snapshot while the setting is on", async () => {
      const { id } = await savePronounsThenTurnOff();

      const listed = await call(
        "get",
        `/history?targetModel=Entity&targetId=${id}`,
      ).expect(200);

      expect(keysOf(listed.body)).toContain("pronouns");
    });

    it("reports a pronoun change without values over REST and MCP while the setting is off", async () => {
      const { id } = await savePronounsThenTurnOff();
      await setUsePronouns(false).expect(200);

      const res = await call(
        "get",
        `/history?targetModel=Entity&targetId=${id}`,
      ).expect(200);
      const hidden = {
        kind: "other",
        field: "pronouns",
        label: "Pronouns",
        summary: "Changed Pronouns",
      };
      expect(pronounChanges(res.body.entries)).toEqual([hidden]);

      const viaMcp = await mcp.call<{
        entries: { operation: string; changes: object[] }[];
      }>("list_history", { targetModel: "Entity", targetId: id });
      expect(pronounChanges(viaMcp.data.entries)).toEqual([hidden]);
    });
  });
});
