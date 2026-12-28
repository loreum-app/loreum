import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import { ApiKeysService } from "../api-keys/api-keys.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";

type Method = "get" | "post" | "patch" | "put" | "delete";

interface Event {
  id: string;
  name: string;
  date: string;
}

interface Entity {
  id: string;
  name: string;
  slug: string;
  type: string;
}

function eventBound(event: Event) {
  return {
    eventId: event.id,
    eventName: event.name,
    eventDate: event.date,
    eventDateWritten: null,
    date: null,
    dateValue: null,
    dateWritten: null,
    needsEvent: false,
  };
}

function ref({ id, name, slug, type }: Entity) {
  return { id, name, slug, type };
}

function wikiRef(entity: Entity) {
  return { ...ref(entity), summary: null, imageUrl: null, imageCrop: null };
}

/**
 * Ages are worked out from life-start and life-end status changes (Born,
 * Founded, Deceased, and the like) and shown at each relationship's start.
 * The world uses a custom calendar where 41 BBY is -41 and 4 ABY is 4.
 */
describe("Ages at relationship starts (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let authCookie: string;
  let csrfToken: string;
  let projectSlug: string;
  let projectId: string;
  let mcp: TestMcpClient;

  let anakinBirth: Event;
  let lukeBirth: Event;
  let allianceFounding: Event;
  let yavin: Event;
  let endor: Event;
  let thrawnCampaign: Event;
  let anakin: Entity;
  let luke: Entity;
  let leia: Entity;
  let alliance: Entity;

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
    projectId = res.body.id;
    const key = await module
      .get(ApiKeysService)
      .create(res.body.id, auth.user.id, {
        name: "rw",
        permissions: "READ_WRITE",
      });
    mcp = new TestMcpClient(app, `/v1/mcp/${projectSlug}`, key.key);

    await call("put", "/timeline-config", {
      timelineMode: "custom",
      timelineStart: -50,
      timelineEnd: 40,
      timelineLabelSuffix: " ABY",
      timelineBeforeZeroSuffix: " BBY",
      timelineZeroSide: "before",
    }).expect(200);
    anakinBirth = await createEvent("Birth of Anakin", "41 BBY", -41);
    lukeBirth = await createEvent("Birth of Luke", "19 BBY", -19);
    allianceFounding = await createEvent(
      "Founding of the Alliance",
      "2 BBY",
      -2,
    );
    yavin = await createEvent("Battle of Yavin", "0 BBY", 0);
    endor = await createEvent("Battle of Endor", "4 ABY", 4);
    thrawnCampaign = await createEvent("Thrawn campaign", "10 ABY", 10);

    anakin = await createEntity("Anakin Skywalker", {
      statuses: [
        { status: "Born", eventId: anakinBirth.id },
        { status: "Deceased", eventId: endor.id },
      ],
    });
    luke = await createEntity("Luke Skywalker", {
      statuses: [{ status: "Born", eventId: lukeBirth.id }],
    });
    leia = await createEntity("Leia Organa");
    alliance = await createEntity(
      "Rebel Alliance",
      { statuses: [{ status: "Founded", eventId: allianceFounding.id }] },
      "ORGANIZATION",
    );
  });

  function call(method: Method, path: string, body?: object) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${projectSlug}${path}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken);
    return body ? req.send(body) : req;
  }

  function publicGet(path: string) {
    return request(app.getHttpServer()).get(`/v1/worlds/${projectSlug}${path}`);
  }

  async function createEvent(
    name: string,
    date: string,
    dateValue: number,
  ): Promise<Event> {
    const res = await call("post", "/timeline", {
      name,
      date,
      dateValue,
      sortOrder: 0,
    }).expect(201);
    return { id: res.body.id, name, date };
  }

  async function createEntity(
    name: string,
    extra: object = {},
    type = "CHARACTER",
  ): Promise<Entity> {
    const res = await call("post", "/entities", {
      type,
      name,
      ...extra,
    }).expect(201);
    return { id: res.body.id, name, slug: res.body.slug, type };
  }

  /** A relationship with the same label on both sides unless `extra` gives the other side's. */
  async function relate(
    source: Entity,
    target: Entity,
    label: string,
    extra: object = {},
  ) {
    const res = await call("post", "/relationships", {
      sourceEntitySlug: source.slug,
      targetEntitySlug: target.slug,
      label,
      targetLabel: label,
      ...extra,
    }).expect(201);
    return res.body as { id: string; createdAt: string };
  }

  /** A relationship saved before each side had a label: only the source's. */
  async function relateOneLabel(source: Entity, target: Entity, label: string) {
    const created = await relate(source, target, label);
    await prisma.relationship.update({
      where: { id: created.id },
      data: { targetLabel: null },
    });
    return created;
  }

  async function agesOf(id: string) {
    const res = await call("get", `/relationships/${id}`).expect(200);
    return { sourceAge: res.body.sourceAge, targetAge: res.body.targetAge };
  }

  function age(kind: "character" | "organization", years: number) {
    return { kind, years, ended: false, endDate: null };
  }

  it("shows the parent's age at the start of the relationship", async () => {
    const fatherOf = await relate(anakin, luke, "Father of", {
      targetLabel: "Son of",
      start: { eventId: lukeBirth.id },
    });

    expect(await agesOf(fatherOf.id)).toEqual({
      sourceAge: age("character", 22),
      targetAge: age("character", 0),
    });
  });

  it("an organization's age reads as years since its founding", async () => {
    const res = await call("post", `/entities/${alliance.slug}/members`, {
      characterSlug: leia.slug,
      start: { eventId: yavin.id },
    }).expect(201);

    expect(await agesOf(res.body.id)).toEqual({
      sourceAge: null,
      targetAge: age("organization", 2),
    });
  });

  it("an age stops at death", async () => {
    const mentorOf = await relate(anakin, luke, "Mentor of", {
      start: { eventId: thrawnCampaign.id },
    });

    // 10 ABY is after Anakin's death in 4 ABY, so his age stops there:
    // 4 - (-41) = 45. Luke is 10 - (-19) = 29.
    expect(await agesOf(mentorOf.id)).toEqual({
      sourceAge: {
        kind: "character",
        years: 45,
        ended: true,
        endDate: "4 ABY",
      },
      targetAge: age("character", 29),
    });
  });

  it("shows no age when the start is open, before the birth, or the entity has no birth", async () => {
    const han = await createEntity("Han Solo");
    const openStart = await relate(anakin, luke, "Father of");
    const beforeBirth = await relate(luke, leia, "Brother of", {
      start: { eventId: anakinBirth.id },
    });
    const noBirth = await relate(leia, han, "Wife of", {
      start: { eventId: yavin.id },
    });

    const none = { sourceAge: null, targetAge: null };
    expect([
      await agesOf(openStart.id),
      await agesOf(beforeBirth.id),
      await agesOf(noBirth.id),
    ]).toEqual([none, none, none]);
  });

  it("gives locations and items no age", async () => {
    const tatooine = await createEntity(
      "Tatooine",
      { statuses: [{ status: "Formed", eventId: anakinBirth.id }] },
      "LOCATION",
    );
    const weapons = await call("post", "/entity-types", {
      name: "Weapons",
    }).expect(201);
    const lightsaber = await createEntity(
      "Anakin's lightsaber",
      {
        item: { itemTypeId: weapons.body.id },
        statuses: [{ status: "Built", eventId: anakinBirth.id }],
      },
      "ITEM",
    );
    const raisedOn = await relate(luke, tatooine, "Raised on", {
      start: { eventId: yavin.id },
    });
    const wielderOf = await relate(anakin, lightsaber, "Wielder of", {
      start: { eventId: lukeBirth.id },
    });

    expect([await agesOf(raisedOn.id), await agesOf(wielderOf.id)]).toEqual([
      { sourceAge: age("character", 19), targetAge: null },
      { sourceAge: age("character", 22), targetAge: null },
    ]);
  });

  it("the public wiki ignores secret status changes", async () => {
    await call("patch", `/entities/${luke.slug}`, {
      statuses: [{ status: "Born", eventId: lukeBirth.id, secret: true }],
    }).expect(200);
    const fatherOf = await relate(anakin, luke, "Father of", {
      targetLabel: "Son of",
      start: { eventId: lukeBirth.id },
    });
    const core = {
      id: fatherOf.id,
      kind: "general",
      label: "Father of",
      targetLabel: "Son of",
      meaning: null,
      family: null,
      bidirectional: false,
      description: null,
      start: eventBound(lukeBirth),
      end: null,
      period: { start: -19, end: null },
      sourceAge: age("character", 22),
    };

    const article = await publicGet(`/entities/${luke.slug}`).expect(200);
    const list = await publicGet("/relationships").expect(200);
    const hub = await call("get", `/entities/${luke.slug}`).expect(200);

    expect(article.body.sourceRelationships).toEqual([]);
    expect(article.body.targetRelationships).toEqual([
      { ...core, targetAge: null, sourceEntity: wikiRef(anakin) },
    ]);
    expect(list.body).toEqual([
      {
        ...core,
        targetAge: null,
        sourceEntity: wikiRef(anakin),
        targetEntity: wikiRef(luke),
      },
    ]);
    expect(hub.body.targetRelationships).toEqual([
      {
        ...core,
        // The workspace hub carries the flag; public shapes leave it out.
        secret: false,
        projectId,
        sourceEntityId: anakin.id,
        targetEntityId: luke.id,
        metadata: null,
        createdAt: fatherOf.createdAt,
        targetAge: age("character", 0),
        sourceEntity: ref(anakin),
      },
    ]);
  });

  it("the entity hub lists each relationship with its record fields and ages", async () => {
    const fatherOf = await relate(anakin, luke, "Father of", {
      targetLabel: "Son of",
      start: { eventId: lukeBirth.id },
    });

    const hub = await call("get", `/entities/${luke.slug}`).expect(200);

    expect(hub.body.sourceRelationships).toEqual([]);
    expect(hub.body.targetRelationships).toEqual([
      {
        id: fatherOf.id,
        projectId,
        sourceEntityId: anakin.id,
        targetEntityId: luke.id,
        kind: "general",
        label: "Father of",
        targetLabel: "Son of",
        meaning: null,
        family: null,
        bidirectional: false,
        secret: false,
        description: null,
        metadata: null,
        createdAt: fatherOf.createdAt,
        start: eventBound(lukeBirth),
        end: null,
        period: { start: -19, end: null },
        sourceAge: age("character", 22),
        targetAge: age("character", 0),
        sourceEntity: ref(anakin),
      },
    ]);
  });

  it("an organization founded and dissolved at the same event stops ageing there", async () => {
    // The end is listed before the start at the same event.
    const council = await createEntity(
      "Provisional Council",
      {
        statuses: [
          { status: "Dissolved", eventId: yavin.id },
          { status: "Founded", eventId: yavin.id },
        ],
      },
      "ORGANIZATION",
    );
    await call("post", `/entities/${council.slug}/members`, {
      characterSlug: leia.slug,
      start: { eventId: endor.id },
    }).expect(201);

    const res = await mcp.run<{
      relationships: { age?: unknown; ageText?: string }[];
    }>("get_entity", { entitySlug: council.slug });

    expect(res.ok, res.text).toBe(true);
    expect(
      res.data.relationships.map(({ age, ageText }) => ({ age, ageText })),
    ).toEqual([
      {
        age: {
          kind: "organization",
          years: 0,
          ended: true,
          endDate: "0 BBY",
        },
        ageText: "dissolved within a year",
      },
    ]);
  });

  it("uses the earliest life start and the first life end after it", async () => {
    const droid = await createEntity("R2-D2", {
      statuses: [
        { status: "Destroyed", eventId: anakinBirth.id },
        { status: "Born", eventId: allianceFounding.id },
        { status: "Created", eventId: lukeBirth.id },
        { status: "Destroyed", eventId: endor.id },
      ],
    });
    const atYavin = await relate(droid, luke, "Companion of", {
      start: { eventId: yavin.id },
    });
    const afterEndor = await relate(droid, leia, "Companion of", {
      start: { eventId: thrawnCampaign.id },
    });

    // The life runs from Created in 19 BBY to Destroyed in 4 ABY: 0 - (-19)
    // = 19 at Yavin, and 4 - (-19) = 23 when it stops.
    expect([
      (await agesOf(atYavin.id)).sourceAge,
      (await agesOf(afterEndor.id)).sourceAge,
    ]).toEqual([
      age("character", 19),
      { kind: "character", years: 23, ended: true, endDate: "4 ABY" },
    ]);
  });

  it("holds the age at a death while dead and keeps ageing once a later life-start status undoes it", async () => {
    const whileDeadEvent = await createEvent("Rumours of a clone", "6 ABY", 6);
    const returned = await createEvent("Return from the dead", "8 ABY", 8);
    const finalDeath = await createEvent("Final death", "30 ABY", 30);
    const afterwards = await createEvent("Aftermath", "35 ABY", 35);
    const palpatine = await createEntity("Emperor Palpatine", {
      statuses: [
        { status: "Born", eventId: allianceFounding.id },
        { status: "Deceased", eventId: endor.id },
        { status: "Alive", eventId: returned.id },
        { status: "Deceased", eventId: finalDeath.id },
      ],
    });
    const whileDead = await relate(palpatine, anakin, "Enemy of", {
      start: { eventId: whileDeadEvent.id },
    });
    const afterReturn = await relate(palpatine, luke, "Enemy of", {
      start: { eventId: thrawnCampaign.id },
    });
    const afterFinalDeath = await relate(palpatine, leia, "Enemy of", {
      start: { eventId: afterwards.id },
    });

    // Born in 2 BBY. The death in 4 ABY is undone in 8 ABY: while dead he
    // reads as he was at that death, 4 - (-2) = 6. After the return the age
    // counts on from the birth with no gap, so 12 at 10 ABY, and it stops
    // at the final death, 30 - (-2) = 32.
    expect([
      (await agesOf(whileDead.id)).sourceAge,
      (await agesOf(afterReturn.id)).sourceAge,
      (await agesOf(afterFinalDeath.id)).sourceAge,
    ]).toEqual([
      { kind: "character", years: 6, ended: true, endDate: "4 ABY" },
      age("character", 12),
      { kind: "character", years: 32, ended: true, endDate: "30 ABY" },
    ]);
  });

  it("ChatGPT fetch lists each relationship from the entity's side with its start and age", async () => {
    await relate(anakin, luke, "Father of", {
      targetLabel: "Son of",
      start: { eventId: lukeBirth.id },
    });
    await relateOneLabel(leia, luke, "Sister of");

    const res = await mcp.run<{ text: string }>("fetch", {
      id: `entity:${luke.slug}`,
    });

    expect(res.ok, res.text).toBe(true);
    expect(res.data.text).toContain(
      "\n## Relationships\n\n" +
        "- Son of Anakin Skywalker, from Birth of Luke (19 BBY), under a year old\n" +
        "- Leia Organa → Sister of → Luke Skywalker\n",
    );
  });

  it("get_entity reads each relationship from the entity's side with its age", async () => {
    const fatherOf = await relate(anakin, luke, "Father of", {
      targetLabel: "Son of",
      start: { eventId: lukeBirth.id },
    });

    const res = await mcp.run<{ relationships: unknown[] }>("get_entity", {
      entitySlug: luke.slug,
    });

    // MCP results leave out null fields.
    expect(res.ok, res.text).toBe(true);
    expect(res.data.relationships).toEqual([
      {
        id: fatherOf.id,
        kind: "general",
        direction: "incoming",
        label: "Son of",
        otherSideLabel: "Father of",
        bidirectional: false,
        start: {
          eventId: lukeBirth.id,
          eventName: "Birth of Luke",
          eventDate: "19 BBY",
          needsEvent: false,
        },
        period: { start: -19 },
        age: { kind: "character", years: 0, ended: false },
        ageText: "under a year old",
        other: ref(anakin),
      },
    ]);
  });

  it("get_entity gives an older one-label relationship's label only on the source side", async () => {
    const sisterOf = await relateOneLabel(leia, luke, "Sister of");

    const fromSource = await mcp.run<{ relationships: unknown[] }>(
      "get_entity",
      { entitySlug: leia.slug },
    );
    const fromTarget = await mcp.run<{ relationships: unknown[] }>(
      "get_entity",
      { entitySlug: luke.slug },
    );

    // MCP results leave out null fields.
    expect(fromSource.ok, fromSource.text).toBe(true);
    expect(fromSource.data.relationships).toEqual([
      {
        id: sisterOf.id,
        kind: "general",
        direction: "outgoing",
        label: "Sister of",
        bidirectional: false,
        period: {},
        other: ref(luke),
      },
    ]);
    expect(fromTarget.ok, fromTarget.text).toBe(true);
    expect(fromTarget.data.relationships).toEqual([
      {
        id: sisterOf.id,
        kind: "general",
        direction: "incoming",
        otherSideLabel: "Sister of",
        bidirectional: false,
        period: {},
        other: ref(leia),
      },
    ]);
  });
});
