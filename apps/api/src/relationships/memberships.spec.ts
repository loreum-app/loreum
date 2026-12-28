import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import { relationshipInclude } from "./relationship-view";
import { periodPositions } from "../timeline/period-bounds";
import { prepareBounds } from "./relationship-writes";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";

type Method = "get" | "post" | "patch" | "delete";

describe("Memberships (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let authCookie: string;
  let csrfToken: string;
  let projectSlug: string;
  let projectId: string;
  let leia: { id: string };
  let alliance: { id: string };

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
      .send({ name: "Galaxy" })
      .expect(201);
    projectSlug = res.body.slug;
    projectId = res.body.id;

    leia = (
      await call("post", "/entities", {
        type: "CHARACTER",
        name: "Leia",
      }).expect(201)
    ).body;
    alliance = (
      await call("post", "/entities", {
        type: "ORGANIZATION",
        name: "Rebel Alliance",
      }).expect(201)
    ).body;
  });

  function call(method: Method, path: string, body?: object) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${projectSlug}${path}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken);
    return body ? req.send(body) : req;
  }

  async function createYavin() {
    const res = await call("post", "/timeline", {
      name: "Battle of Yavin",
      date: "0000-05-25",
      sortOrder: 0,
    }).expect(201);
    return res.body as { id: string };
  }

  function membership(fields: object = {}) {
    return call("post", "/relationships", {
      sourceEntitySlug: "leia",
      targetEntitySlug: "rebel-alliance",
      kind: "membership",
      label: "Member of",
      targetLabel: "Has member",
      ...fields,
    });
  }

  async function storedRelationshipIds() {
    const rows = await prisma.relationship.findMany({
      where: { projectId },
      select: { id: true },
      orderBy: { id: "asc" },
    });
    return rows.map((r) => r.id);
  }

  it("a membership runs from a character to an organization", async () => {
    const res = await call("post", "/relationships", {
      sourceEntitySlug: "rebel-alliance",
      targetEntitySlug: "leia",
      kind: "membership",
      label: "Has member",
    }).expect(400);

    expect(res.body.message).toBe(
      "A membership runs from a character to an organization.",
    );
    expect(await storedRelationshipIds()).toEqual([]);
  });

  it("lets a character leave and rejoin at the same event", async () => {
    const yavin = await createYavin();

    const left = await membership({ end: { eventId: yavin.id } }).expect(201);
    const rejoined = await membership({
      start: { eventId: yavin.id },
    }).expect(201);

    expect(await storedRelationshipIds()).toEqual(
      [left.body.id, rejoined.body.id].sort(),
    );
  });

  it("refuses two open memberships of the same pair", async () => {
    const first = await membership().expect(201);

    const res = await membership().expect(409);

    expect(res.body.message).toBe(
      `This membership of Leia in Rebel Alliance overlaps another one (relationship ${first.body.id}). Memberships of the same pair can't overlap; end one before the other starts.`,
    );
    expect(await storedRelationshipIds()).toEqual([first.body.id]);
  });

  it("stores one of several open memberships of the same pair that arrive together", async () => {
    // Several requests rather than two, so their checks reliably run while
    // another request's insert is not yet committed.
    const responses = await Promise.all(
      Array.from({ length: 10 }, () => membership()),
    );

    const statuses = responses.map((r) => r.status).sort();
    expect(statuses).toEqual([201, ...Array(9).fill(409)]);
    const stored = responses.find((r) => r.status === 201)!;
    const overlapMessage = `This membership of Leia in Rebel Alliance overlaps another one (relationship ${stored.body.id}). Memberships of the same pair can't overlap; end one before the other starts.`;
    expect(
      responses
        .filter((r) => r.status === 409)
        .map((r) => r.body.message as string),
    ).toEqual(Array(9).fill(overlapMessage));
    expect(await storedRelationshipIds()).toEqual([stored.body.id]);
  });

  it("refuses an update that makes two memberships overlap", async () => {
    const yavin = await createYavin();
    const left = await membership({ end: { eventId: yavin.id } }).expect(201);
    const rejoined = await membership({
      start: { eventId: yavin.id },
    }).expect(201);

    const res = await call("patch", `/relationships/${rejoined.body.id}`, {
      start: null,
    }).expect(409);

    expect(res.body.message).toBe(
      `This membership of Leia in Rebel Alliance overlaps another one (relationship ${left.body.id}). Memberships of the same pair can't overlap; end one before the other starts.`,
    );
    const stored = await call(
      "get",
      `/relationships/${rejoined.body.id}`,
    ).expect(200);
    expect(stored.body.start.eventId).toBe(yavin.id);
  });

  it("refuses turning a general relationship into a membership that overlaps another", async () => {
    const first = await membership().expect(201);
    const general = await membership({
      kind: "general",
      label: "Leader of",
      targetLabel: "Led by",
    }).expect(201);

    const res = await call("patch", `/relationships/${general.body.id}`, {
      kind: "membership",
    }).expect(409);

    expect(res.body.message).toBe(
      `This membership of Leia in Rebel Alliance overlaps another one (relationship ${first.body.id}). Memberships of the same pair can't overlap; end one before the other starts.`,
    );
  });

  it("allows overlapping general relationships of the same pair", async () => {
    const first = await membership({ kind: "general" }).expect(201);
    const second = await membership({ kind: "general" }).expect(201);

    expect(await storedRelationshipIds()).toEqual(
      [first.body.id, second.body.id].sort(),
    );
  });

  it("an organization's member route creates a membership labeled with the role as typed", async () => {
    const res = await call("post", "/entities/rebel-alliance/members", {
      characterSlug: "leia",
      role: "Leader",
    }).expect(201);

    expect(res.body).toEqual({
      id: expect.any(String),
      projectId,
      sourceEntityId: leia.id,
      targetEntityId: alliance.id,
      kind: "membership",
      label: "Leader",
      targetLabel: "Has member",
      meaning: null,
      family: null,
      bidirectional: false,
      secret: false,
      description: null,
      metadata: null,
      createdAt: expect.any(String),
      start: null,
      end: null,
      period: { start: null, end: null },
      sourceAge: null,
      targetAge: null,
      sourceEntity: {
        id: leia.id,
        name: "Leia",
        slug: "leia",
        type: "CHARACTER",
      },
      targetEntity: {
        id: alliance.id,
        name: "Rebel Alliance",
        slug: "rebel-alliance",
        type: "ORGANIZATION",
      },
    });
  });

  it("labels a member added without a role as a member", async () => {
    const res = await call("post", "/entities/rebel-alliance/members", {
      characterSlug: "leia",
      role: "  ",
    }).expect(201);

    expect([res.body.label, res.body.targetLabel]).toEqual([
      "Member of",
      "Has member",
    ]);
  });

  it("counts a member's role without its surrounding spaces and refuses one over 100 characters", async () => {
    const accepted = await call("post", "/entities/rebel-alliance/members", {
      characterSlug: "leia",
      role: `  ${"x".repeat(100)}  `,
    }).expect(201);
    expect(accepted.body.label).toBe("x".repeat(100));
    await call("delete", `/relationships/${accepted.body.id}`).expect(204);

    const refused = await call("post", "/entities/rebel-alliance/members", {
      characterSlug: "leia",
      role: "x".repeat(101),
    }).expect(400);

    expect(refused.body.message).toBe(
      "The role is longer than 100 characters.",
    );
  });

  it("removing a member with two memberships names both and deletes nothing", async () => {
    const yavin = await createYavin();
    const left = await call("post", "/entities/rebel-alliance/members", {
      characterSlug: "leia",
      end: { eventId: yavin.id },
    }).expect(201);
    const rejoined = await call("post", "/entities/rebel-alliance/members", {
      characterSlug: "leia",
      start: { eventId: yavin.id },
    }).expect(201);
    const [firstId, secondId] = [left.body.id, rejoined.body.id].sort();

    const res = await call(
      "delete",
      "/entities/rebel-alliance/members/leia",
    ).expect(400);

    expect(res.body.message).toBe(
      `Leia has 2 memberships in Rebel Alliance (relationships ${firstId}, ${secondId}). Delete one by its relationship id instead.`,
    );
    expect(await storedRelationshipIds()).toEqual([firstId, secondId]);
  });

  it("reports removing a character who is not a member", async () => {
    const res = await call(
      "delete",
      "/entities/rebel-alliance/members/leia",
    ).expect(404);

    expect(res.body.message).toBe("Leia is not a member of Rebel Alliance.");
  });

  it("records removing a member as a relationship delete that undo reverses", async () => {
    const added = await call("post", "/entities/rebel-alliance/members", {
      characterSlug: "leia",
      role: "Leader",
    }).expect(201);

    await call("delete", "/entities/rebel-alliance/members/leia").expect(204);

    expect(await storedRelationshipIds()).toEqual([]);
    const deletes = await prisma.ledgerEntry.findMany({
      where: { projectId, operation: "DELETE" },
      select: { id: true, targetModel: true, targetId: true },
    });
    expect(deletes).toEqual([
      {
        id: expect.any(String),
        targetModel: "Relationship",
        targetId: added.body.id,
      },
    ]);

    await call("post", `/history/${deletes[0]!.id}/undo`).expect(200);

    const restored = await call(
      "get",
      `/relationships/${added.body.id}`,
    ).expect(200);
    expect(restored.body).toEqual(added.body);
  });

  it("refuses to undo a membership delete when the pair has a membership that would overlap it", async () => {
    const removed = await membership().expect(201);
    await call("delete", `/relationships/${removed.body.id}`).expect(204);
    const rejoined = await membership().expect(201);
    const deleteEntry = await prisma.ledgerEntry.findFirstOrThrow({
      where: { projectId, operation: "DELETE", targetId: removed.body.id },
      select: { id: true },
    });

    const res = await call("post", `/history/${deleteEntry.id}/undo`).expect(
      409,
    );

    expect(res.body.message).toBe(
      `This change can't be undone: it would give Leia a membership in Rebel Alliance that overlaps another one (relationship ${rejoined.body.id}). End or delete that membership first.`,
    );
    expect(await storedRelationshipIds()).toEqual([rejoined.body.id]);
  });

  describe("the period columns a write stores", () => {
    async function storedWithStartEvent() {
      const yavin = await createYavin();
      const created = await membership({
        start: { eventId: yavin.id },
        end: { date: "0004-01-01" },
      }).expect(201);
      const stored = await prisma.relationship.findFirstOrThrow({
        where: { id: created.body.id },
        include: relationshipInclude,
      });
      return { yavin, stored, period: created.body.period as object };
    }

    it("leaves both period sides out when the request sends neither", async () => {
      const { stored } = await storedWithStartEvent();

      const bounds = await prepareBounds(
        prisma,
        projectId,
        "Member of",
        {},
        stored,
      );

      expect(bounds.columns).toEqual({});
    });

    it("writes only the side the request sends", async () => {
      const { stored } = await storedWithStartEvent();

      const bounds = await prepareBounds(
        prisma,
        projectId,
        "Member of",
        { end: null },
        stored,
      );

      expect(bounds.columns).toEqual({
        endEventId: null,
        endDate: null,
        endDateValue: null,
        endDateWritten: null,
        endDetachedEventId: null,
      });
    });

    it("keeps the stored period for the overlap check when the request sends no period", async () => {
      const { stored, period } = await storedWithStartEvent();

      const bounds = await prepareBounds(
        prisma,
        projectId,
        "Member of",
        {},
        stored,
      );

      expect(periodPositions(bounds.period)).toEqual(period);
    });
  });
});
