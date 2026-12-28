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

describe("Relationships (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let authCookie: string;
  let csrfToken: string;
  let projectSlug: string;
  let gandalf: { id: string };
  let frodo: { id: string };

  beforeAll(async () => {
    // Records can be marked secret only while collaboration is on.
    process.env.COLLABORATION_ENABLED = "true";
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

    const proj = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ name: "Rel World" });
    projectSlug = proj.body.slug;

    // Create two entities to relate
    gandalf = (
      await call("post", "/entities", { type: "CHARACTER", name: "Gandalf" })
    ).body;
    frodo = (
      await call("post", "/entities", { type: "CHARACTER", name: "Frodo" })
    ).body;
  });

  const base = () => `/v1/projects/${projectSlug}/relationships`;

  const call = (
    method: "get" | "post" | "patch" | "delete",
    path: string,
    body?: object,
  ) => {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${projectSlug}${path}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken);
    return body ? req.send(body) : req;
  };

  const gandalfRef = () => ({
    id: gandalf.id,
    name: "Gandalf",
    slug: "gandalf",
    type: "CHARACTER",
  });
  const frodoRef = () => ({
    id: frodo.id,
    name: "Frodo",
    slug: "frodo",
    type: "CHARACTER",
  });

  /**
   * A relationship stored before each side had a label: only the source's.
   * The API no longer creates these, so the row is written directly.
   */
  const oneLabelRelationship = async () => {
    const created = await prisma.relationship.create({
      data: {
        projectId: (await prisma.project.findFirstOrThrow()).id,
        sourceEntityId: gandalf.id,
        targetEntityId: frodo.id,
        label: "Mentor of",
      },
    });
    return created.id;
  };

  it("creates a relationship between entities", async () => {
    const res = await request(app.getHttpServer())
      .post(base())
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({
        sourceEntitySlug: "gandalf",
        targetEntitySlug: "frodo",
        label: "Mentor",
        targetLabel: "Mentored by",
        description: "Guides Frodo",
      })
      .expect(201);

    expect(res.body).toMatchObject({ label: "Mentor" });
    expect(res.body.id).toBeDefined();
  });

  it("keeps a relationship created secret secret through other edits, and clears the mark when asked", async () => {
    const created = await call("post", "/relationships", {
      sourceEntitySlug: "gandalf",
      targetEntitySlug: "frodo",
      label: "Mentor",
      targetLabel: "Mentored by",
      secret: true,
    }).expect(201);
    const edited = await call("patch", `/relationships/${created.body.id}`, {
      description: "Guides Frodo",
    }).expect(200);
    const cleared = await call("patch", `/relationships/${created.body.id}`, {
      secret: false,
    }).expect(200);
    const stored = await prisma.relationship.findUniqueOrThrow({
      where: { id: created.body.id },
      select: { secret: true },
    });

    expect([
      created.body.secret,
      edited.body.secret,
      cleared.body.secret,
      stored.secret,
    ]).toEqual([true, true, false, false]);
  });

  it("stores both labels and reads them back with a derived two-way flag", async () => {
    const res = await call("post", "/relationships", {
      sourceEntitySlug: "gandalf",
      targetEntitySlug: "frodo",
      label: "Mentor of",
      targetLabel: "Mentored by",
    }).expect(201);

    expect(res.body).toEqual({
      id: expect.any(String),
      projectId: expect.any(String),
      sourceEntityId: gandalf.id,
      targetEntityId: frodo.id,
      kind: "general",
      label: "Mentor of",
      targetLabel: "Mentored by",
      meaning: null,
      bidirectional: false,
      family: null,
      secret: false,
      description: null,
      metadata: null,
      createdAt: expect.any(String),
      start: null,
      end: null,
      period: { start: null, end: null },
      sourceAge: null,
      targetAge: null,
      sourceEntity: gandalfRef(),
      targetEntity: frodoRef(),
    });
  });

  it("treats an old two-way write as the same label on both sides", async () => {
    const res = await call("post", "/relationships", {
      sourceEntitySlug: "gandalf",
      targetEntitySlug: "frodo",
      label: "Friend of",
      bidirectional: true,
    }).expect(201);

    expect([res.body.targetLabel, res.body.bidirectional]).toEqual([
      "Friend of",
      true,
    ]);
  });

  it("refuses a new relationship without the other side's label", async () => {
    const missing = await call("post", "/relationships", {
      sourceEntitySlug: "gandalf",
      targetEntitySlug: "frodo",
      label: "Mentor of",
    }).expect(400);
    const blank = await call("post", "/relationships", {
      sourceEntitySlug: "gandalf",
      targetEntitySlug: "frodo",
      label: "Mentor of",
      targetLabel: "  ",
    }).expect(400);

    expect([missing.body.message, blank.body.message]).toEqual([
      "The other-side label can't be empty. When the relationship reads the same both ways, send the label again as the other-side label.",
      "The other-side label can't be empty.",
    ]);
    expect(await prisma.relationship.count()).toBe(0);
  });

  it("refuses a label change on an older relationship that has only the source's label", async () => {
    const id = await oneLabelRelationship();

    const res = await call("patch", `/relationships/${id}`, {
      label: "Guide of",
    }).expect(400);

    expect(res.body.message).toBe(
      "The other-side label can't be empty. When the relationship reads the same both ways, send the label again as the other-side label.",
    );
    const stored = await prisma.relationship.findUniqueOrThrow({
      where: { id },
    });
    expect([stored.label, stored.targetLabel]).toEqual(["Mentor of", null]);
  });

  it("refuses clearing the other side's label", async () => {
    const created = await call("post", "/relationships", {
      sourceEntitySlug: "gandalf",
      targetEntitySlug: "frodo",
      label: "Mentor of",
      targetLabel: "Mentored by",
    }).expect(201);

    const res = await call("patch", `/relationships/${created.body.id}`, {
      targetLabel: null,
    }).expect(400);

    expect(res.body.message).toBe(
      "The other-side label can't be empty. When the relationship reads the same both ways, send the label again as the other-side label.",
    );
  });

  it("saves a period on an older relationship that has only the source's label", async () => {
    const id = await oneLabelRelationship();

    const res = await call("patch", `/relationships/${id}`, {
      label: "Mentor of",
      targetLabel: null,
      start: { date: "3018-01-01" },
      description: "Guides him to Rivendell.",
    }).expect(200);

    expect([
      res.body.label,
      res.body.targetLabel,
      res.body.period,
      res.body.description,
    ]).toEqual([
      "Mentor of",
      null,
      { start: 3018, end: null },
      "Guides him to Rivendell.",
    ]);
  });

  it("completes an older relationship when the other side's label is added", async () => {
    const id = await oneLabelRelationship();

    const res = await call("patch", `/relationships/${id}`, {
      targetLabel: "Mentored by",
    }).expect(200);

    expect([res.body.label, res.body.targetLabel]).toEqual([
      "Mentor of",
      "Mentored by",
    ]);
  });

  it("refuses a label longer than 100 characters", async () => {
    const res = await call("post", "/relationships", {
      sourceEntitySlug: "gandalf",
      targetEntitySlug: "frodo",
      label: "x".repeat(101),
    }).expect(400);

    expect(res.body.message).toBe("The label is longer than 100 characters.");
  });

  it("accepts an unchanged stored label longer than 100 characters when another field is edited", async () => {
    const created = await call("post", "/relationships", {
      sourceEntitySlug: "gandalf",
      targetEntitySlug: "frodo",
      label: "Mentor of",
      targetLabel: "Mentored by",
    }).expect(201);
    const longLabel = "Guide ".repeat(20).trim();
    const longTargetLabel = "Guided ".repeat(20).trim();
    await prisma.relationship.update({
      where: { id: created.body.id },
      data: { label: longLabel, targetLabel: longTargetLabel },
    });

    const res = await call("patch", `/relationships/${created.body.id}`, {
      label: longLabel,
      targetLabel: longTargetLabel,
      description: "Guides him to Rivendell.",
    }).expect(200);

    expect([
      res.body.label,
      res.body.targetLabel,
      res.body.description,
    ]).toEqual([longLabel, longTargetLabel, "Guides him to Rivendell."]);
  });

  it("refuses changing a label to one longer than 100 characters", async () => {
    const created = await call("post", "/relationships", {
      sourceEntitySlug: "gandalf",
      targetEntitySlug: "frodo",
      label: "Mentor of",
      targetLabel: "Mentored by",
    }).expect(201);

    const res = await call("patch", `/relationships/${created.body.id}`, {
      label: "x".repeat(101),
    }).expect(400);

    expect(res.body.message).toBe("The label is longer than 100 characters.");
  });

  it("refuses turning a relationship into a membership unless it runs from a character to an organization", async () => {
    const created = await call("post", "/relationships", {
      sourceEntitySlug: "gandalf",
      targetEntitySlug: "frodo",
      label: "Mentor of",
      targetLabel: "Mentored by",
    }).expect(201);

    const res = await call("patch", `/relationships/${created.body.id}`, {
      kind: "membership",
    }).expect(400);

    expect(res.body.message).toBe(
      "A membership runs from a character to an organization.",
    );
  });

  it("lists relationships with both labels, newest first", async () => {
    const first = await call("post", "/relationships", {
      sourceEntitySlug: "gandalf",
      targetEntitySlug: "frodo",
      label: "Mentor of",
      targetLabel: "Mentored by",
    }).expect(201);
    const second = await call("post", "/relationships", {
      sourceEntitySlug: "frodo",
      targetEntitySlug: "gandalf",
      label: "Friend of",
      bidirectional: true,
    }).expect(201);

    const res = await call("get", "/relationships").expect(200);

    expect(res.body).toEqual([second.body, first.body]);
    expect(
      res.body.map((r: { label: string; targetLabel: string }) => [
        r.label,
        r.targetLabel,
      ]),
    ).toEqual([
      ["Friend of", "Friend of"],
      ["Mentor of", "Mentored by"],
    ]);
  });

  it("keeps the other-side label when an old client patches bidirectional false", async () => {
    const created = await call("post", "/relationships", {
      sourceEntitySlug: "gandalf",
      targetEntitySlug: "frodo",
      label: "Mentor of",
      targetLabel: "Mentored by",
    }).expect(201);

    const res = await call("patch", `/relationships/${created.body.id}`, {
      bidirectional: false,
    }).expect(200);

    expect([
      res.body.label,
      res.body.targetLabel,
      res.body.bidirectional,
    ]).toEqual(["Mentor of", "Mentored by", false]);
  });

  it("keeps the other-side label of a two-way relationship when only the label is patched", async () => {
    const created = await call("post", "/relationships", {
      sourceEntitySlug: "gandalf",
      targetEntitySlug: "frodo",
      label: "Friend of",
      bidirectional: true,
    }).expect(201);

    const res = await call("patch", `/relationships/${created.body.id}`, {
      label: "Ally of",
    }).expect(200);

    expect([
      res.body.label,
      res.body.targetLabel,
      res.body.bidirectional,
    ]).toEqual(["Ally of", "Friend of", false]);
  });

  it("gives both sides the label when an old client patches bidirectional true", async () => {
    const created = await call("post", "/relationships", {
      sourceEntitySlug: "gandalf",
      targetEntitySlug: "frodo",
      label: "Friend of",
      targetLabel: "Ally of",
    }).expect(201);

    const res = await call("patch", `/relationships/${created.body.id}`, {
      bidirectional: true,
    }).expect(200);

    expect([
      res.body.label,
      res.body.targetLabel,
      res.body.bidirectional,
    ]).toEqual(["Friend of", "Friend of", true]);
  });

  it("records a change of the other-side label in history and restores it on undo", async () => {
    const created = { body: { id: await oneLabelRelationship() } };
    await call("patch", `/relationships/${created.body.id}`, {
      targetLabel: "Mentored by",
    }).expect(200);

    const history = await call(
      "get",
      `/history?targetModel=Relationship&targetId=${created.body.id}`,
    ).expect(200);
    const entry = await call(
      "get",
      `/history/${history.body.entries[0].id}`,
    ).expect(200);
    expect(entry.body.changes).toEqual([
      {
        kind: "value",
        field: "targetLabel",
        label: "Label (other side)",
        summary: "Set label (other side) to Mentored by",
        before: null,
        after: "Mentored by",
      },
    ]);

    await call("post", `/history/${entry.body.id}/undo`).expect(200);
    const restored = await call(
      "get",
      `/relationships/${created.body.id}`,
    ).expect(200);
    expect(restored.body.targetLabel).toBeNull();
  });

  it("stores a period from dates and reads back where it falls on the timeline", async () => {
    const res = await call("post", "/relationships", {
      sourceEntitySlug: "gandalf",
      targetEntitySlug: "frodo",
      label: "Mentor of",
      targetLabel: "Mentored by",
      start: { date: "3018-01-01" },
      end: { date: "3019-01-01" },
    }).expect(201);

    expect([res.body.start, res.body.end, res.body.period]).toEqual([
      {
        eventId: null,
        eventName: null,
        eventDate: null,
        eventDateWritten: null,
        date: "3018-01-01",
        dateValue: null,
        dateWritten: null,
        needsEvent: false,
      },
      {
        eventId: null,
        eventName: null,
        eventDate: null,
        eventDateWritten: null,
        date: "3019-01-01",
        dateValue: null,
        dateWritten: null,
        needsEvent: false,
      },
      { start: 3018, end: 3019 },
    ]);
  });

  it("refuses a period that ends before it starts", async () => {
    const res = await call("post", "/relationships", {
      sourceEntitySlug: "gandalf",
      targetEntitySlug: "frodo",
      label: "Mentor of",
      targetLabel: "Mentored by",
      start: { date: "3019-01-01" },
      end: { date: "3018-01-01" },
    }).expect(400);

    expect(res.body.message).toBe(
      'The period of the relationship "Mentor of" ends before it starts.',
    );
  });

  it("deletes a relationship", async () => {
    const created = await request(app.getHttpServer())
      .post(base())
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({
        sourceEntitySlug: "gandalf",
        targetEntitySlug: "frodo",
        label: "Mentor",
        targetLabel: "Mentored by",
      });

    await request(app.getHttpServer())
      .delete(`${base()}/${created.body.id}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .expect(204);
  });
});
