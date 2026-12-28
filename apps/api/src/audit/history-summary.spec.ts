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

type Method = "get" | "post" | "patch" | "put" | "delete";

describe("Change history summaries (integration)", () => {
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
      .send({ name: "Summary World" });
    projectSlug = res.body.slug;
  });

  function call(method: Method, path: string, body?: object) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${projectSlug}${path}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken);
    return body ? req.send(body) : req;
  }

  it("describes each entry with its record, a summary, and its changes", async () => {
    await call("put", "/entity-schemas/character", {
      fieldSchema: [{ key: "mentor", label: "Mentor", type: "entity_ref" }],
    }).expect(200);
    const vell = await call("post", "/entities", {
      type: "CHARACTER",
      name: "Mother Vell",
    }).expect(201);
    const ostin = await call("post", "/entities", {
      type: "CHARACTER",
      name: "Brother Ostin",
      character: { status: "alive" },
    }).expect(201);
    await call("patch", `/entities/${ostin.body.slug}`, {
      character: {
        status: "deceased",
        customFields: { mentor: vell.body.id },
      },
    }).expect(200);

    const res = await call(
      "get",
      `/history?targetModel=Entity&targetId=${ostin.body.id}`,
    ).expect(200);
    const entries = res.body.entries.map(
      (e: {
        operation: string;
        record: unknown;
        summary: string;
        changes: unknown;
      }) => ({
        operation: e.operation,
        record: e.record,
        summary: e.summary,
        changes: e.changes,
      }),
    );

    expect(entries).toEqual([
      {
        operation: "UPDATE",
        record: { kind: "character", name: "Brother Ostin" },
        summary: "Changed status and mentor",
        changes: [
          {
            kind: "value",
            field: "status",
            label: "Status",
            summary: "Changed status from Alive to Deceased",
            before: "Alive",
            after: "Deceased",
          },
          {
            kind: "value",
            field: "customFields.mentor",
            label: "Mentor",
            summary: "Set mentor to Mother Vell",
            before: null,
            after: "Mother Vell",
          },
        ],
      },
      {
        operation: "CREATE",
        record: { kind: "character", name: "Brother Ostin" },
        summary: "Created character Brother Ostin",
        changes: [],
      },
    ]);
  });

  it("says how many records one undo of an entry takes back", async () => {
    const ostin = await call("post", "/entities", {
      type: "CHARACTER",
      name: "Brother Ostin",
    }).expect(201);
    for (const name of ["Vell", "Tam"]) {
      await call("post", "/entities", {
        type: "CHARACTER",
        name,
        description: "Knows [[Brother Ostin]].",
      }).expect(201);
    }
    await call("patch", `/entities/${ostin.body.slug}`, {
      name: "Father Ostin",
    }).expect(200);

    const { body } = await call("get", "/history").expect(200);
    const undoesOf = (name: string, operation: string) =>
      body.entries
        .filter(
          (e: { operation: string; record: { name: string } }) =>
            e.record.name === name && e.operation === operation,
        )
        .map((e: { undoes: number }) => e.undoes);

    // The rename rewrote the link in two other records.
    expect(undoesOf("Father Ostin", "UPDATE")).toEqual([3]);
    expect(undoesOf("Vell", "UPDATE")).toEqual([1]);
    expect(undoesOf("Vell", "CREATE")).toEqual([1]);
    const opener = body.entries.find((e: { undoes: number }) => e.undoes === 3);
    const one = await call("get", `/history/${opener.id}`).expect(200);
    expect(one.body.undoes).toBe(3);
  });

  it("describes a single entry fetched by id", async () => {
    const ostin = await call("post", "/entities", {
      type: "CHARACTER",
      name: "Brother Ostin",
    }).expect(201);
    const list = await call(
      "get",
      `/history?targetModel=Entity&targetId=${ostin.body.id}`,
    ).expect(200);

    const res = await call("get", `/history/${list.body.entries[0].id}`).expect(
      200,
    );

    expect(res.body.summary).toBe("Created character Brother Ostin");
    expect(res.body.record).toEqual({
      kind: "character",
      name: "Brother Ostin",
    });
  });
});
