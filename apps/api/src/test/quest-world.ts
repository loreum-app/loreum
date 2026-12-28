import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import sharp from "sharp";
import request from "supertest";
import { expect } from "vitest";
import type { StoryCondition, StoryOutcome, WorldKind } from "@loreum/types";
import type { PrismaService } from "../prisma/prisma.service";
import { createAuthenticatedUser } from "./helpers";
import { worldMembersFixture, type Session } from "./world-members";

type Method = "get" | "post" | "patch" | "put" | "delete";

/**
 * A client id made from a readable name, such as "cardarrive00000000000",
 * so a failed assertion says which row it is about.
 */
export function clientId(name: string): string {
  return name.toLowerCase().padEnd(20, "0");
}

/** What the API returns for the words `name`, about a yes/no fact. */
const yesNo = (name: string) => ({
  fact: {
    id: expect.any(String) as string,
    name,
    type: "BOOLEAN" as const,
    startValue: false,
  },
  value: true,
});
export const holds = (name: string): StoryCondition => ({
  ...yesNo(name),
  operator: "EQUALS",
});
export const makes = (name: string): StoryOutcome => ({
  ...yesNo(name),
  operator: "SET",
});

/**
 * A world with quests, its owner, and requests as anyone in it. The app needs
 * QUESTS_ENABLED and COLLABORATION_ENABLED.
 */
export async function questWorld(
  app: INestApplication,
  prisma: PrismaService,
  module: TestingModule,
  kind: WorldKind = "TABLETOP",
) {
  const auth = await createAuthenticatedUser(prisma, module, {
    email: "gm@example.com",
  });
  const owner: Session = {
    cookie: auth.cookie,
    csrfToken: auth.csrfToken,
    userId: auth.user.id,
    email: "gm@example.com",
  };
  const created = await request(app.getHttpServer())
    .post("/v1/projects")
    .set("Cookie", owner.cookie)
    .set("x-csrf-token", owner.csrfToken)
    .send({ name: "Saltmere", kind })
    .expect(201);
  const slug = created.body.slug as string;
  const projectId = created.body.id as string;

  function as(
    session: Pick<Session, "cookie" | "csrfToken">,
    method: Method,
    path: string,
    body?: object,
  ) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${slug}${path}`)
      .set("Cookie", session.cookie)
      .set("x-csrf-token", session.csrfToken);
    return body ? req.send(body) : req;
  }
  const call = (method: Method, path: string, body?: object) =>
    as(owner, method, path, body);

  return {
    owner,
    slug,
    projectId,
    as,
    /** A request by the owner. */
    call,
    join: (role: "AUTHOR" | "PLAYER", name: string) =>
      worldMembersFixture(app, prisma, module).join(owner, slug, role, name),
    entity: async (type: string, name: string, extra: object = {}) => {
      const res = await call("post", "/entities", {
        type,
        name,
        ...extra,
      }).expect(201);
      return res.body as { id: string; slug: string };
    },
    /** Uploads a small picture and returns its id. */
    picture: async () => {
      const png = await sharp({
        create: { width: 8, height: 8, channels: 3, background: "#336699" },
      })
        .png()
        .toBuffer();
      const res = await call("post", "/images")
        .attach("file", png, { filename: "map.png", contentType: "image/png" })
        .expect(201);
      return res.body.id as string;
    },
    /** Undoes the change a response's history header names. */
    undo: (res: { headers: Record<string, string> }) =>
      call("post", `/history/${res.headers["loreum-history-entry"]}/undo`),
  };
}

export type QuestWorld = Awaited<ReturnType<typeof questWorld>>;
