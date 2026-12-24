import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { PROSE_MAX } from "../common/prose-limits";

describe("REST request bodies (integration)", () => {
  let test: Awaited<ReturnType<typeof createTestApp>>;
  let auth: Awaited<ReturnType<typeof createAuthenticatedUser>>;
  let slug: string;

  const post = (path: string, body: object) =>
    request(test.app.getHttpServer())
      .post(`/v1/projects${path}`)
      .set("Cookie", auth.cookie)
      .set("x-csrf-token", auth.csrfToken)
      .send(body);

  beforeAll(async () => {
    test = await createTestApp();
    await cleanDatabase(test.prisma);
    auth = await createAuthenticatedUser(test.prisma, test.module);
    slug = (await post("", { name: "Long texts" }).expect(201)).body.slug;
  });

  afterAll(async () => {
    await cleanDatabase(test.prisma);
    await test.app.close();
  });

  it("saves an article of the longest length in letters of three bytes", async () => {
    const content = "語".repeat(PROSE_MAX);

    const saved = await post(`/${slug}/lore`, { title: "Annals", content });

    expect(saved.status).toBe(201);
    expect(saved.body.content).toBe(content);
  });

  it("refuses a body over the limit", async () => {
    const refused = await post(`/${slug}/lore`, {
      title: "Too long",
      content: "x".repeat(3 * 1024 * 1024),
    });

    expect(refused.status).toBe(413);
  });
});
