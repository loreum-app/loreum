import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaService } from "../prisma/prisma.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";

describe("The type filter of the entity lists (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let cookie: string;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
    await cleanDatabase(prisma);
    const auth = await createAuthenticatedUser(prisma, module);
    cookie = auth.cookie;
    await prisma.project.create({
      data: {
        name: "Saltmere",
        slug: "saltmere",
        ownerId: auth.user.id,
        visibility: "PUBLIC",
        entities: {
          create: [
            { type: "CHARACTER", name: "Kael", slug: "kael" },
            { type: "LOCATION", name: "Quay", slug: "quay" },
          ],
        },
      },
    });
  });

  afterAll(async () => {
    await app.close();
  });

  describe.each([
    "/v1/projects/saltmere/entities",
    "/v1/worlds/saltmere/entities",
  ])("%s", (path) => {
    const list = (query: string) =>
      request(app.getHttpServer()).get(`${path}${query}`).set("Cookie", cookie);

    it.each(["?type=x", "?type=character", "?type=CHARACTER&type=LOCATION"])(
      "answers 400 to %s",
      async (query) => {
        await list(query).expect(400);
      },
    );

    it("lists one type, and every type without a filter or with an empty one", async () => {
      const slugs = async (query: string) => {
        const res = await list(query).expect(200);
        return (res.body as { slug: string }[]).map(({ slug }) => slug).sort();
      };

      expect(await slugs("?type=LOCATION")).toEqual(["quay"]);
      expect(await slugs("")).toEqual(["kael", "quay"]);
      expect(await slugs("?type=")).toEqual(["kael", "quay"]);
    });
  });
});
