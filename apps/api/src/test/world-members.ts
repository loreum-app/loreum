import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import request from "supertest";
import { AppConfig } from "../config/app.config";
import type { PrismaService } from "../prisma/prisma.service";
import { createAuthenticatedUser } from "./helpers";

export type Session = { cookie: string; csrfToken: string; userId: string };
export type Member = Session & { memberId: string };
type Method = "get" | "post" | "patch" | "put" | "delete";

/**
 * Adds an Author/GM to a world directly, as members who joined before
 * Authors/GMs waited for the Team plan (TEAM_PLAN_AVAILABLE). Like joining
 * by invite, the member is grandfathered while billing is off.
 */
export async function addAuthor(
  prisma: PrismaService,
  module: TestingModule,
  member: {
    projectId: string;
    userId: string;
    invitedById: string;
    isAdmin?: boolean;
  },
) {
  return prisma.worldMember.create({
    data: {
      projectId: member.projectId,
      userId: member.userId,
      role: "AUTHOR",
      isAdmin: member.isAdmin ?? true,
      invitedById: member.invitedById,
      grandfathered: !module.get(AppConfig).billing.enabled,
    },
  });
}

/**
 * Signs people in and brings them into a world: players through invite
 * links, as the members routes do, and Authors/GMs directly (see
 * addAuthor). Collaboration must be on (COLLABORATION_ENABLED).
 */
export function worldMembersFixture(
  app: INestApplication,
  prisma: PrismaService,
  module: TestingModule,
) {
  let people = 0;

  async function signIn(name: string): Promise<Session> {
    people += 1;
    const auth = await createAuthenticatedUser(prisma, module, {
      email: `${name.toLowerCase()}-${people}@example.com`,
      name,
    });
    return {
      cookie: auth.cookie,
      csrfToken: auth.csrfToken,
      userId: auth.user.id,
    };
  }

  function as(session: Session, method: Method, path: string) {
    return request(app.getHttpServer())
      [method](path)
      .set("Cookie", session.cookie)
      .set("x-csrf-token", session.csrfToken);
  }

  /** Invites `name` as a player with the owner's link and accepts it, or adds an Author/GM. */
  async function join(
    owner: Session,
    slug: string,
    role: "AUTHOR" | "PLAYER",
    name: string,
  ): Promise<Member> {
    const person = await signIn(name);
    if (role === "AUTHOR") {
      const project = await prisma.project.findUniqueOrThrow({
        where: { slug },
        select: { id: true },
      });
      const row = await addAuthor(prisma, module, {
        projectId: project.id,
        userId: person.userId,
        invitedById: owner.userId,
      });
      return { ...person, memberId: row.id };
    }
    const link = await as(owner, "post", `/v1/projects/${slug}/members/invites`)
      .send({ role, expiresInDays: 7 })
      .expect(201);
    const token = new URL(link.body.url).pathname.split("/").pop()!;
    await as(person, "post", `/v1/invites/${token}/accept`).expect(201);
    const row = await prisma.worldMember.findFirstOrThrow({
      where: { userId: person.userId, project: { slug } },
    });
    return { ...person, memberId: row.id };
  }

  return { signIn, as, join };
}
