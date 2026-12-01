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

describe("Built-in type colors (integration)", () => {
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
      .send({ name: "Color World" });
    projectSlug = res.body.slug;
  });

  function call(method: "get" | "put" | "post" | "patch", path: string) {
    return request(app.getHttpServer())
      [method](`/v1/projects/${projectSlug}${path}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken);
  }

  const setColor = (entityType: string, body: object) =>
    call("put", `/built-in-types/${entityType}`).send(body);

  const listColors = async () =>
    (await call("get", "/built-in-types").expect(200)).body;

  async function historyFor(entityType: string) {
    const res = await call(
      "get",
      `/history?targetModel=BuiltInTypeAppearance&targetId=${entityType}`,
    ).expect(200);
    return res.body.entries as Array<{
      id: string;
      operation: string;
      summary: string;
      record: { kind: string; name: string | null };
    }>;
  }

  it("lists the three built-in types with the default look before any color is chosen", async () => {
    expect(await listColors()).toEqual([
      { entityType: "CHARACTER", color: null },
      { entityType: "LOCATION", color: null },
      { entityType: "ORGANIZATION", color: null },
    ]);
  });

  it("sets one type's color, leaving the others at the default look", async () => {
    const res = await setColor("character", { color: "#ef4444" }).expect(200);

    expect(res.body).toEqual({ entityType: "CHARACTER", color: "#ef4444" });
    expect(await listColors()).toEqual([
      { entityType: "CHARACTER", color: "#ef4444" },
      { entityType: "LOCATION", color: null },
      { entityType: "ORGANIZATION", color: null },
    ]);
  });

  it("restores the default look when the color is cleared with null", async () => {
    await setColor("LOCATION", { color: "#22c55e" }).expect(200);

    const res = await setColor("LOCATION", { color: null }).expect(200);

    expect(res.body).toEqual({ entityType: "LOCATION", color: null });
    expect((await listColors())[1]).toEqual({
      entityType: "LOCATION",
      color: null,
    });
  });

  it("rejects a color that is not a six-digit hex color, keeping the stored one", async () => {
    await setColor("CHARACTER", { color: "#ef4444" }).expect(200);

    const res = await setColor("CHARACTER", { color: "red" }).expect(400);

    expect(res.body.message).toEqual([
      "color must be a hex color such as #3b82f6",
    ]);
    expect((await listColors())[0]).toEqual({
      entityType: "CHARACTER",
      color: "#ef4444",
    });
  });

  it("rejects a request without a color property", async () => {
    const res = await setColor("CHARACTER", {}).expect(400);

    expect(res.body.message).toEqual([
      "color must be a hex color such as #3b82f6",
    ]);
  });

  it("rejects ITEM, which takes its custom type's look", async () => {
    await setColor("ITEM", { color: "#ef4444" }).expect(400);
  });

  it("refuses requests without a session", async () => {
    await request(app.getHttpServer())
      .get(`/v1/projects/${projectSlug}/built-in-types`)
      .expect(401);
    await request(app.getHttpServer())
      .put(`/v1/projects/${projectSlug}/built-in-types/CHARACTER`)
      .send({ color: "#ef4444" })
      .expect(401);
  });

  it("refuses another user's changes to the project without changing it", async () => {
    const other = await createAuthenticatedUser(prisma, module, {
      email: "other@example.com",
    });

    await request(app.getHttpServer())
      .put(`/v1/projects/${projectSlug}/built-in-types/CHARACTER`)
      .set("Cookie", other.cookie)
      .set("x-csrf-token", other.csrfToken)
      .send({ color: "#ef4444" })
      .expect(403);
    await request(app.getHttpServer())
      .get(`/v1/projects/${projectSlug}/built-in-types`)
      .set("Cookie", other.cookie)
      .expect(403);
    expect((await listColors())[0]).toEqual({
      entityType: "CHARACTER",
      color: null,
    });
  });

  it("records each change in the history in plain language", async () => {
    await setColor("CHARACTER", { color: "#3b82f6" }).expect(200);
    await setColor("CHARACTER", { color: "#ef4444" }).expect(200);
    await setColor("CHARACTER", { color: null }).expect(200);

    const entries = await historyFor("CHARACTER");

    expect(
      entries.map(({ operation, summary, record }) => ({
        operation,
        summary,
        record,
      })),
    ).toEqual([
      {
        operation: "UPDATE",
        summary: "Reset the Characters color to the default",
        record: { kind: "entity type color", name: "Characters" },
      },
      {
        operation: "UPDATE",
        summary: "Changed the Characters color to red (#ef4444)",
        record: { kind: "entity type color", name: "Characters" },
      },
      {
        operation: "CREATE",
        summary: "Set the Characters color to blue (#3b82f6)",
        record: { kind: "entity type color", name: "Characters" },
      },
    ]);
  });

  it("records nothing when the color sent is the one already stored", async () => {
    await setColor("ORGANIZATION", { color: null }).expect(200);
    await setColor("ORGANIZATION", { color: "#a855f7" }).expect(200);
    await setColor("ORGANIZATION", { color: "#a855f7" }).expect(200);

    expect((await historyFor("ORGANIZATION")).map((e) => e.summary)).toEqual([
      "Set the Organizations color to purple (#a855f7)",
    ]);
  });

  it("undoes a color change back to the previous color", async () => {
    await setColor("CHARACTER", { color: "#3b82f6" }).expect(200);
    await setColor("CHARACTER", { color: "#ef4444" }).expect(200);
    const [change] = await historyFor("CHARACTER");

    await call("post", `/history/${change!.id}/undo`).expect(200);

    expect((await listColors())[0]).toEqual({
      entityType: "CHARACTER",
      color: "#3b82f6",
    });
    const [undoEntry] = await historyFor("CHARACTER");
    expect(undoEntry).toMatchObject({
      operation: "UNDO",
      summary: "Undid a change to the Characters color",
    });
  });

  it("undoes the first color choice back to the default look", async () => {
    await setColor("LOCATION", { color: "#22c55e" }).expect(200);
    const [created] = await historyFor("LOCATION");

    await call("post", `/history/${created!.id}/undo`).expect(200);

    expect((await listColors())[1]).toEqual({
      entityType: "LOCATION",
      color: null,
    });
  });

  it("shows the chosen colors in the public wiki's type list", async () => {
    await call("patch", "").send({ visibility: "PUBLIC" }).expect(200);
    await setColor("CHARACTER", { color: "#ef4444" }).expect(200);

    const res = await request(app.getHttpServer())
      .get(`/v1/worlds/${projectSlug}`)
      .expect(200);

    expect(
      res.body.types.map((t: { type: string; color: string | null }) => ({
        type: t.type,
        color: t.color,
      })),
    ).toEqual([
      { type: "CHARACTER", color: "#ef4444" },
      { type: "LOCATION", color: null },
      { type: "ORGANIZATION", color: null },
    ]);
  });
});
