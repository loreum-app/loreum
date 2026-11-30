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

describe("Custom field schemas and values (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let authCookie: string;
  let csrfToken: string;
  let projectSlug: string;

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
      .send({ name: "Field World" });
    projectSlug = res.body.slug;
  });

  function call(
    method: "get" | "post" | "patch" | "put",
    path: string,
    body?: object,
  ) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${projectSlug}${path}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken);
    return body ? req.send(body) : req;
  }

  const characterSchema = [
    { key: "eye_color", label: "Eye color", type: "text" },
    { key: "height_cm", label: "Height", type: "number" },
    { key: "is_mage", label: "Mage", type: "boolean" },
    {
      key: "allegiance",
      label: "Allegiance",
      type: "select",
      options: ["Crown", "Rebels"],
    },
    {
      key: "languages",
      label: "Languages",
      type: "multi_select",
      options: ["Common", "Elvish", "Dwarvish"],
    },
  ];

  describe("schema validation", () => {
    it("rejects a schema with duplicate keys", async () => {
      const res = await call("put", "/entity-schemas/character", {
        fieldSchema: [
          { key: "rank", label: "Rank", type: "text" },
          { key: "rank", label: "Rank again", type: "text" },
        ],
      }).expect(400);

      expect(res.body.message).toEqual(["fieldSchema keys must be unique"]);
    });

    it("rejects a schema that is not a list", async () => {
      const res = await call("put", "/entity-schemas/character", {
        fieldSchema: "rank",
      }).expect(400);

      expect(res.body.message).toContain("fieldSchema must be an array");
    });

    it("rejects a select field without options", async () => {
      const res = await call("put", "/entity-schemas/character", {
        fieldSchema: [{ key: "rank", label: "Rank", type: "select" }],
      }).expect(400);

      expect(res.body.message).toContain(
        "fieldSchema.0.select fields need at least one option",
      );
    });

    it("stores nothing when a schema is rejected", async () => {
      await call("put", "/entity-schemas/character", {
        fieldSchema: [{ key: "Bad Key", label: "Bad", type: "text" }],
      }).expect(400);

      const res = await call("get", "/entity-schemas/character").expect(200);
      expect(res.body).toEqual([]);
    });
  });

  describe("values", () => {
    beforeEach(async () => {
      await call("put", "/entity-schemas/character", {
        fieldSchema: characterSchema,
      }).expect(200);
    });

    it("stores typed values that match the schema", async () => {
      const res = await call("post", "/entities", {
        type: "CHARACTER",
        name: "Mira",
        character: {
          customFields: {
            eye_color: "grey",
            height_cm: 172,
            is_mage: true,
            allegiance: "Rebels",
            languages: ["Common", "Elvish"],
          },
        },
      }).expect(201);

      expect(res.body.character.customFields).toEqual({
        eye_color: "grey",
        height_cm: 172,
        is_mage: true,
        allegiance: "Rebels",
        languages: ["Common", "Elvish"],
      });
    });

    it("rejects values of the wrong type and unknown keys, naming each problem", async () => {
      const res = await call("post", "/entities", {
        type: "CHARACTER",
        name: "Mira",
        character: {
          customFields: {
            height_cm: "tall",
            allegiance: "Pirates",
            languages: ["Orcish"],
            favourite_food: "bread",
          },
        },
      }).expect(400);

      expect(res.body.message).toBe(
        'Invalid custom fields: Height (height_cm) must be a number, got a string; Allegiance (allegiance) "Pirates" is not one of the options (Crown, Rebels); Languages (languages) "Orcish" is not among the options (Common, Elvish, Dwarvish); "favourite_food" is not a custom field for this entity type.',
      );
      expect(await prisma.entity.count()).toBe(0);
    });

    it("changes only the sent keys on update and removes keys sent as null", async () => {
      await call("post", "/entities", {
        type: "CHARACTER",
        name: "Mira",
        character: {
          customFields: { eye_color: "grey", height_cm: 172, is_mage: true },
        },
      }).expect(201);

      const res = await call("patch", "/entities/mira", {
        character: { customFields: { height_cm: 175, is_mage: null } },
      }).expect(200);

      expect(res.body.character.customFields).toEqual({
        eye_color: "grey",
        height_cm: 175,
      });
    });
  });
});
