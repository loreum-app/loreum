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

type Method = "get" | "post" | "patch" | "delete";

interface HistoryEntry {
  id: string;
  targetModel: string;
  targetId: string;
  operation: string;
  operationId: string | null;
  batch: boolean;
}

describe("Saving a gender change together with its relabels (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let authCookie: string;
  let csrfToken: string;
  let projectSlug: string;

  // Anakin "Father of" / "Son of" Luke; Luke "Brother of" / "Sister of" Leia.
  let lukeId: string;
  let fatherId: string;
  let siblingId: string;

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
      .send({ name: "Galaxy", visibility: "PUBLIC" })
      .expect(201);
    projectSlug = res.body.slug;

    await createEntity("Anakin Skywalker", "Male");
    lukeId = await createEntity("Luke Skywalker", "Male");
    await createEntity("Leia Organa", "Female");
    fatherId = await createRelationship(
      "anakin-skywalker",
      "luke-skywalker",
      "Father of",
      "Son of",
    );
    siblingId = await createRelationship(
      "luke-skywalker",
      "leia-organa",
      "Brother of",
      "Sister of",
    );
  });

  function call(method: Method, path: string, body?: object) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${projectSlug}${path}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken);
    return body ? req.send(body) : req;
  }

  async function createEntity(name: string, gender: string) {
    const res = await call("post", "/entities", {
      type: "CHARACTER",
      name,
      character: { gender },
    }).expect(201);
    return res.body.id as string;
  }

  async function createRelationship(
    sourceEntitySlug: string,
    targetEntitySlug: string,
    label: string,
    targetLabel: string,
  ) {
    const res = await call("post", "/relationships", {
      sourceEntitySlug,
      targetEntitySlug,
      label,
      targetLabel,
    }).expect(201);
    return res.body.id as string;
  }

  function becomeFemale() {
    return call("patch", "/entities/luke-skywalker", {
      character: { gender: "Female" },
      relabels: [
        {
          relationshipId: fatherId,
          side: "target",
          from: "Son of",
          to: "Daughter of",
        },
        {
          relationshipId: siblingId,
          side: "source",
          from: "Brother of",
          to: "Sister of",
        },
      ],
    });
  }

  async function lukeGender() {
    const row = await prisma.character.findUniqueOrThrow({
      where: { entityId: lukeId },
    });
    return row.gender;
  }

  async function labels(id: string) {
    const row = await prisma.relationship.findUnique({ where: { id } });
    return row && { label: row.label, targetLabel: row.targetLabel };
  }

  async function history() {
    const res = await call("get", "/history").expect(200);
    return (res.body.entries as HistoryEntry[]).map((e) => ({
      id: e.id,
      targetModel: e.targetModel,
      targetId: e.targetId,
      operation: e.operation,
      operationId: e.operationId,
      batch: e.batch,
    }));
  }

  it("saves a gender change and the confirmed relabels as one history entry", async () => {
    const earlier = await history();

    const res = await becomeFemale().expect(200);

    expect(res.body.character.gender).toBe("Female");
    expect(await labels(fatherId)).toEqual({
      label: "Father of",
      targetLabel: "Daughter of",
    });
    expect(await labels(siblingId)).toEqual({
      label: "Sister of",
      targetLabel: "Sister of",
    });
    const added = (await history()).slice(0, -earlier.length);
    const opener = added[added.length - 1]!;
    // Newest first: the relabels in relationship id order, then the
    // character's update, which opens the batch.
    const relabeled = [fatherId, siblingId].sort().reverse();
    expect(added).toEqual([
      {
        id: expect.any(String),
        targetModel: "Relationship",
        targetId: relabeled[0],
        operation: "UPDATE",
        operationId: opener.id,
        batch: false,
      },
      {
        id: expect.any(String),
        targetModel: "Relationship",
        targetId: relabeled[1],
        operation: "UPDATE",
        operationId: opener.id,
        batch: false,
      },
      {
        id: opener.id,
        targetModel: "Entity",
        targetId: lukeId,
        operation: "UPDATE",
        operationId: opener.id,
        batch: true,
      },
    ]);
  });

  it("undoing the combined entry restores the gender and every label", async () => {
    await becomeFemale().expect(200);
    const [, , opener] = await history();

    await call("post", `/history/${opener!.id}/undo`).expect(200);

    expect(await lukeGender()).toBe("Male");
    expect(await labels(fatherId)).toEqual({
      label: "Father of",
      targetLabel: "Son of",
    });
    expect(await labels(siblingId)).toEqual({
      label: "Brother of",
      targetLabel: "Sister of",
    });
  });

  it("refuses the whole save when a listed relationship was deleted after the list was loaded", async () => {
    await call("delete", `/relationships/${siblingId}`).expect(204);
    const before = await history();

    const res = await becomeFemale().expect(409);

    expect(res.body.message).toBe(
      'The relationship "Brother of" was deleted after the list was loaded. Reload the list and try again.',
    );
    expect(await lukeGender()).toBe("Male");
    expect(await labels(fatherId)).toEqual({
      label: "Father of",
      targetLabel: "Son of",
    });
    expect(await history()).toEqual(before);
  });

  it("refuses the whole save when a listed label was edited by someone else", async () => {
    await call("patch", `/relationships/${fatherId}`, {
      targetLabel: "Heir of",
    }).expect(200);
    const before = await history();

    const res = await becomeFemale().expect(409);

    expect(res.body.message).toBe(
      'The relationship "Heir of Anakin Skywalker" changed after the list was loaded. Reload the list and try again.',
    );
    expect(await lukeGender()).toBe("Male");
    expect(await labels(fatherId)).toEqual({
      label: "Father of",
      targetLabel: "Heir of",
    });
    expect(await labels(siblingId)).toEqual({
      label: "Brother of",
      targetLabel: "Sister of",
    });
    expect(await history()).toEqual(before);
  });

  it("undo of the combined entry is refused when a relabeled relationship changed later", async () => {
    await becomeFemale().expect(200);
    const [, , opener] = await history();
    await call("patch", `/relationships/${fatherId}`, {
      description: "Revealed on Bespin",
    }).expect(200);

    const res = await call("post", `/history/${opener!.id}/undo`).expect(409);

    expect(res.body.message).toBe(
      "This change can't be undone: a record it changed changed after it. Undo that change first.",
    );
    expect(await lukeGender()).toBe("Female");
    expect(await labels(fatherId)).toEqual({
      label: "Father of",
      targetLabel: "Daughter of",
    });
    expect(await labels(siblingId)).toEqual({
      label: "Sister of",
      targetLabel: "Sister of",
    });
  });

  it("relabels without a gender change are refused", async () => {
    const before = await history();

    const res = await call("patch", "/entities/luke-skywalker", {
      summary: "A farm boy",
      relabels: [
        {
          relationshipId: fatherId,
          side: "target",
          from: "Son of",
          to: "Daughter of",
        },
      ],
    }).expect(400);

    expect(res.body.message).toBe(
      "Relabels are saved only together with a change of the character's gender.",
    );
    expect(await labels(fatherId)).toEqual({
      label: "Father of",
      targetLabel: "Son of",
    });
    expect(await history()).toEqual(before);
  });

  it("relabels with a gender change that stays in the same column are refused", async () => {
    const res = await call("patch", "/entities/luke-skywalker", {
      character: { gender: "Man" },
      relabels: [
        {
          relationshipId: fatherId,
          side: "target",
          from: "Son of",
          to: "Daughter of",
        },
      ],
    }).expect(400);

    expect(res.body.message).toBe(
      "Relabels are saved only together with a change of the character's gender.",
    );
    expect(await lukeGender()).toBe("Male");
  });

  it("refuses to relabel a label that isn't the old gender's word", async () => {
    await call("patch", `/relationships/${fatherId}`, {
      targetLabel: "Heir of",
    }).expect(200);

    const res = await call("patch", "/entities/luke-skywalker", {
      character: { gender: "Female" },
      relabels: [
        {
          relationshipId: fatherId,
          side: "target",
          from: "Heir of",
          to: "Daughter of",
        },
      ],
    }).expect(400);

    expect(res.body.message).toBe(
      "The label \"Heir of\" isn't a word for the character's old gender, so it can't be relabeled.",
    );
    expect(await lukeGender()).toBe("Male");
    expect(await labels(fatherId)).toEqual({
      label: "Father of",
      targetLabel: "Heir of",
    });
  });

  it("refuses an empty new label and saves nothing", async () => {
    const res = await call("patch", "/entities/luke-skywalker", {
      character: { gender: "Female" },
      relabels: [
        { relationshipId: fatherId, side: "target", from: "Son of", to: " " },
      ],
    }).expect(400);

    expect(res.body.message).toBe("The other-side label can't be empty.");
    expect(await lukeGender()).toBe("Male");
  });

  it("refuses relabels on an entity that isn't a character", async () => {
    await call("post", "/entities", {
      type: "LOCATION",
      name: "Tatooine",
    }).expect(201);

    const res = await call("patch", "/entities/tatooine", {
      summary: "A desert world",
      relabels: [
        {
          relationshipId: fatherId,
          side: "target",
          from: "Son of",
          to: "Daughter of",
        },
      ],
    }).expect(400);

    expect(res.body.message).toBe(
      "Relabels are saved only together with a change of the character's gender.",
    );
  });
});
