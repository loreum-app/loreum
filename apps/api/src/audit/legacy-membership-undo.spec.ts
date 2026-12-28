import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import pg from "pg";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import { assertTestDatabase } from "../test/db-guard";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";
import { allowIncompleteEntries } from "../test/history-coverage";

/*
 * History recorded before organization members became membership
 * relationships: each test stores entries as the old release wrote them,
 * rewrites them with the history migration as an upgrade does, and undoes
 * one through the history route.
 */

const HISTORY_MIGRATION = path.resolve(
  __dirname,
  "../../prisma/migrations/20261215000300_history_membership_snapshots/migration.sql",
);

// Membership ids: 'orgm_' || md5('<characterId>:<organizationId>').
const LEIA_ALLIANCE = "orgm_fee86198eab2d50691815786170b2554";
const HAN_ALLIANCE = "orgm_b8a43a41dbed2f4ac51c92626033cd64";
const VADER_EMPIRE = "orgm_2e1bdda811e795adbf44b433111614d9";

const ONE_HOUR = 60 * 60 * 1000;

type Method = "get" | "post" | "patch" | "delete";

describe("Undoing organization member changes recorded before memberships were relationships (integration)", () => {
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
      .send({ name: "Galaxy" })
      .expect(201);
    projectSlug = res.body.slug;
    projectId = res.body.id;

    const characters: [id: string, name: string, slug: string][] = [
      ["leia", "Leia Organa", "leia-organa"],
      ["han", "Han Solo", "han-solo"],
      ["vader", "Darth Vader", "darth-vader"],
    ];
    for (const [id, name, slug] of characters) {
      await prisma.entity.create({
        data: {
          id,
          projectId,
          type: "CHARACTER",
          name,
          slug,
          character: { create: {} },
        },
      });
    }
    await prisma.entity.create({
      data: {
        id: "alliance",
        projectId,
        type: "ORGANIZATION",
        name: "Rebel Alliance",
        slug: "rebel-alliance",
        organization: { create: {} },
      },
    });
  });

  function call(method: Method, urlPath: string, body?: object) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${projectSlug}${urlPath}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken);
    return body ? req.send(body) : req;
  }

  /** A membership as the members migration copies it from the old table. */
  async function migratedMembership(
    id: string,
    characterId: string,
    organizationId: string,
    label: string,
  ) {
    await prisma.relationship.create({
      data: {
        id,
        projectId,
        sourceEntityId: characterId,
        targetEntityId: organizationId,
        label,
        targetLabel: "Has member",
        kind: "membership",
      },
    });
  }

  /** Stores a ledger entry with restore data in the old release's shape. */
  async function legacyEntry(entry: {
    id: string;
    operation: "UPDATE" | "DELETE";
    targetId: string;
    beforeData: object;
    restoreData: object;
  }) {
    await prisma.ledgerEntry.create({
      data: {
        ...entry,
        projectId,
        createdAt: new Date(Date.now() - ONE_HOUR),
        targetModel: "Entity",
        afterData: {},
        reversible: true,
        actorType: "user",
        actorId: userId,
      },
    });
  }

  async function upgradeHistory() {
    const url = process.env.DATABASE_URL!;
    assertTestDatabase(url);
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      await client.query(readFileSync(HISTORY_MIGRATION, "utf8"));
    } finally {
      await client.end();
    }
  }

  function memberships(organizationId: string) {
    return prisma.relationship.findMany({
      where: { targetEntityId: organizationId, kind: "membership" },
      select: {
        id: true,
        sourceEntityId: true,
        label: true,
        targetLabel: true,
      },
      orderBy: { id: "asc" },
    });
  }

  /** The Alliance's update that added Leia, when it had no members. */
  async function legacyAddLeia() {
    await legacyEntry({
      id: "add-leia",
      operation: "UPDATE",
      targetId: "alliance",
      beforeData: { name: "Rebel Alliance", members: [] },
      restoreData: {
        model: "Entity",
        targetId: "alliance",
        rows: {
          entity: [{ id: "alliance", name: "Rebel Alliance" }],
          orgMember: [],
        },
        cascade: {},
        pointers: [],
        labels: {},
      },
    });
  }

  /** The Alliance's update that removed Han, when Leia and Han were members. */
  async function legacyRemoveHan() {
    await legacyEntry({
      id: "remove-han",
      operation: "UPDATE",
      targetId: "alliance",
      beforeData: {
        name: "Rebel Alliance",
        members: ["Han Solo", "Leia Organa (Leader)"],
      },
      restoreData: {
        model: "Entity",
        targetId: "alliance",
        rows: {
          entity: [{ id: "alliance", name: "Rebel Alliance" }],
          orgMember: [
            { characterId: "leia", organizationId: "alliance", role: "Leader" },
            { characterId: "han", organizationId: "alliance", role: null },
          ],
        },
        cascade: {},
        pointers: [],
        labels: { leia: "Leia Organa", han: "Han Solo" },
      },
    });
  }

  it("undoing a pre-upgrade added member removes that membership and keeps memberships added since", async () => {
    // The undo also changes memberships, which have a history of their own.
    allowIncompleteEntries();
    await migratedMembership(LEIA_ALLIANCE, "leia", "alliance", "Leader");
    await legacyAddLeia();
    await upgradeHistory();
    const han = await call("post", "/entities/rebel-alliance/members", {
      characterSlug: "han-solo",
      role: "Smuggler",
    }).expect(201);

    await call("post", "/history/add-leia/undo").expect(200);

    expect(await memberships("alliance")).toEqual([
      {
        id: han.body.id,
        sourceEntityId: "han",
        label: "Smuggler",
        targetLabel: "Has member",
      },
    ]);
  });

  it("undoing a pre-upgrade removed member brings the membership back", async () => {
    // The undo also changes memberships, which have a history of their own.
    allowIncompleteEntries();
    await migratedMembership(LEIA_ALLIANCE, "leia", "alliance", "Leader");
    await legacyRemoveHan();
    await upgradeHistory();

    await call("post", "/history/remove-han/undo").expect(200);

    expect(await memberships("alliance")).toEqual([
      {
        id: HAN_ALLIANCE,
        sourceEntityId: "han",
        label: "Member of",
        targetLabel: "Has member",
      },
      {
        id: LEIA_ALLIANCE,
        sourceEntityId: "leia",
        label: "Leader",
        targetLabel: "Has member",
      },
    ]);
  });

  it("undoing a pre-upgrade removed member of a secret organization shares it with nobody", async () => {
    // The undo also changes memberships, which have a history of their own.
    allowIncompleteEntries();
    await migratedMembership(LEIA_ALLIANCE, "leia", "alliance", "Leader");
    await legacyRemoveHan();
    await upgradeHistory();
    await prisma.entity.update({
      where: { id: "alliance" },
      data: { secret: true },
    });
    await prisma.knowledgeGrant.create({
      data: { projectId, entityId: "alliance", audience: "ALL_PLAYERS" },
    });

    const undone = await call("post", "/history/remove-han/undo").expect(200);

    expect(await prisma.knowledgeGrant.count()).toBe(0);
    expect(undone.body.notices).toEqual([
      'The entity "Rebel Alliance" got its earlier words back and is shared with nobody until you share it again.',
    ]);
  });

  it("refuses to undo a pre-upgrade member change after that membership was edited", async () => {
    await migratedMembership(LEIA_ALLIANCE, "leia", "alliance", "Leader");
    await legacyAddLeia();
    await upgradeHistory();
    await call("patch", `/relationships/${LEIA_ALLIANCE}`, {
      label: "General",
    }).expect(200);

    const res = await call("post", "/history/add-leia/undo").expect(409);

    expect(res.body.message).toBe(
      "This change can't be undone: a membership it changed was edited after it. Undo that change first.",
    );
    expect(await memberships("alliance")).toEqual([
      {
        id: LEIA_ALLIANCE,
        sourceEntityId: "leia",
        label: "General",
        targetLabel: "Has member",
      },
    ]);
  });

  it("refuses to undo a pre-upgrade member change after a membership it recorded was deleted", async () => {
    await migratedMembership(LEIA_ALLIANCE, "leia", "alliance", "Leader");
    await legacyRemoveHan();
    await upgradeHistory();
    await call("delete", `/relationships/${LEIA_ALLIANCE}`).expect(204);

    const res = await call("post", "/history/remove-han/undo").expect(409);

    expect(res.body.message).toBe(
      "This change can't be undone: a membership it changed was edited after it. Undo that change first.",
    );
    expect(await memberships("alliance")).toEqual([]);
  });

  it("refuses to undo a pre-upgrade removed member who has rejoined since", async () => {
    await migratedMembership(LEIA_ALLIANCE, "leia", "alliance", "Leader");
    await legacyRemoveHan();
    await upgradeHistory();
    const rejoined = await call("post", "/entities/rebel-alliance/members", {
      characterSlug: "han-solo",
    }).expect(201);

    const res = await call("post", "/history/remove-han/undo").expect(409);

    expect(res.body.message).toBe(
      `This change can't be undone: it would give Han Solo a membership in Rebel Alliance that overlaps another one (relationship ${rejoined.body.id}). End or delete that membership first.`,
    );
    // A generated id starts with "c", so it sorts before the "orgm_" ids.
    expect(await memberships("alliance")).toEqual([
      {
        id: rejoined.body.id,
        sourceEntityId: "han",
        label: "Member of",
        targetLabel: "Has member",
      },
      {
        id: LEIA_ALLIANCE,
        sourceEntityId: "leia",
        label: "Leader",
        targetLabel: "Has member",
      },
    ]);
  });

  it("undoing a pre-upgrade organization delete restores its members as memberships", async () => {
    await legacyEntry({
      id: "delete-empire",
      operation: "DELETE",
      targetId: "empire",
      beforeData: {
        name: "Galactic Empire",
        members: ["Darth Vader (Sith Lord)"],
      },
      restoreData: {
        model: "Entity",
        targetId: "empire",
        rows: {
          entity: [
            {
              id: "empire",
              projectId,
              type: "ORGANIZATION",
              name: "Galactic Empire",
              slug: "galactic-empire",
              summary: null,
              description: null,
              backstory: null,
              secrets: null,
              notes: null,
              imageUrl: null,
              createdAt: "2026-10-01T09:00:00.000Z",
              updatedAt: "2026-10-01T09:00:00.000Z",
            },
          ],
          organization: [
            {
              entityId: "empire",
              parentOrgId: null,
              ideology: null,
              territory: null,
              status: null,
              customFields: {},
            },
          ],
          entityTag: [],
          entityImage: [],
          entityName: [],
          entityStatus: [],
          orgMember: [
            {
              characterId: "vader",
              organizationId: "empire",
              role: "Sith Lord",
            },
          ],
        },
        cascade: { relationship: [] },
        pointers: [],
        labels: { vader: "Darth Vader" },
      },
    });
    await upgradeHistory();

    await call("post", "/history/delete-empire/undo").expect(200);

    await call("get", "/entities/galactic-empire").expect(200);
    expect(await memberships("empire")).toEqual([
      {
        id: VADER_EMPIRE,
        sourceEntityId: "vader",
        label: "Sith Lord",
        targetLabel: "Has member",
      },
    ]);
  });
});
