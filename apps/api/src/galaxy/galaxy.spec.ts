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

// A 3 x 2 pixel PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFElEQVR4nGM8ISfHAAZMEIqBgQEAEy4BCM4gtFgAAAAASUVORK5CYII=",
  "base64",
);

type Method = "get" | "post" | "patch" | "put" | "delete";

interface Auth {
  cookie: string;
  csrfToken: string;
}

interface Created {
  id: string;
}

/**
 * The workspace galaxy: one owner-only payload with a custom-calendar world
 * where 19 BBY is -19 and 4 ABY is 4.
 */
describe("Galaxy payload (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let owner: Auth;
  let slug: string;

  let anakinBirth: Created;
  let birth: Created;
  let endor: Created;
  let thrawn: Created;
  let era: Created;
  let anakin: Created;
  let luke: Created;
  let tatooine: Created;
  let father: Created;
  let remembers: Created;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    owner = await createAuthenticatedUser(prisma, module);
    slug = await createProject(owner, "Galaxy World");

    await call("put", "/timeline-config", {
      timelineMode: "custom",
      timelineLabelSuffix: " ABY",
      timelineBeforeZeroSuffix: " BBY",
      timelineZeroSide: "before",
    }).expect(200);

    anakin = await create("/entities", {
      type: "CHARACTER",
      name: "Anakin Skywalker",
      names: [{ name: "Darth Vader" }],
      tags: ["Jedi"],
    });
    luke = await create("/entities", {
      type: "CHARACTER",
      name: "Luke Skywalker",
      tags: ["Jedi"],
    });
    tatooine = await create("/entities", {
      type: "LOCATION",
      name: "Tatooine",
    });
    anakinBirth = await create("/timeline", {
      name: "Birth of Anakin",
      date: "41 BBY",
      dateValue: -41,
    });
    birth = await create("/timeline", {
      name: "Birth of Luke",
      date: "19 BBY",
      dateValue: -19,
      significance: "critical",
      entitySlugs: ["luke-skywalker"],
    });
    endor = await create("/timeline", {
      name: "Battle of Endor",
      date: "4 ABY",
      dateValue: 4,
      significance: "major",
      entitySlugs: ["luke-skywalker"],
    });
    thrawn = await create("/timeline", {
      name: "Thrawn campaign",
      date: "10 ABY",
      dateValue: 10,
    });
    await create("/timeline", { name: "Someday", date: "Someday" });
    era = await create("/timeline/eras", {
      name: "Rebellion",
      startDate: 0,
      endDate: 10,
    });
    await call("patch", "/entities/luke-skywalker", {
      statuses: [{ status: "Born", eventId: birth.id }],
    }).expect(200);
    // Anakin's death is secret and at an event he isn't linked to.
    await call("patch", "/entities/anakin-skywalker", {
      statuses: [
        { status: "Born", eventId: anakinBirth.id },
        { status: "Died", eventId: endor.id, secret: true },
      ],
    }).expect(200);
    father = await create("/relationships", {
      sourceEntitySlug: "anakin-skywalker",
      targetEntitySlug: "luke-skywalker",
      label: "Father of",
      targetLabel: "Son of",
      start: { eventId: birth.id },
    });
    remembers = await create("/relationships", {
      sourceEntitySlug: "luke-skywalker",
      targetEntitySlug: "anakin-skywalker",
      label: "Remembers",
      targetLabel: "Remembered by",
      start: { eventId: thrawn.id },
    });
    // Saved before each side had a label, so the target side has none.
    await prisma.relationship.update({
      where: { id: remembers.id },
      data: { targetLabel: null },
    });
  });

  async function createProject(auth: Auth, name: string): Promise<string> {
    const res = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", auth.cookie)
      .set("x-csrf-token", auth.csrfToken)
      .send({ name })
      .expect(201);
    return res.body.slug as string;
  }

  function call(
    method: Method,
    path: string,
    body?: object,
    as: Auth = owner,
    project = slug,
  ) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${project}${path}`)
      .set("Cookie", as.cookie)
      .set("x-csrf-token", as.csrfToken);
    return body ? req.send(body) : req;
  }

  async function create(path: string, body: object): Promise<Created> {
    const res = await call("post", path, body).expect(201);
    return { id: res.body.id as string };
  }

  async function galaxy() {
    const res = await call("get", "/galaxy").expect(200);
    return res.body;
  }

  function entityOf(body: { entities: { id: string }[] }, id: string) {
    return body.entities.find((entity) => entity.id === id);
  }

  it("returns the whole world in one payload with resolved positions", async () => {
    expect(await galaxy()).toEqual({
      world: { name: "Galaxy World", slug, description: null },
      calendar: {
        timelineMode: "custom",
        timelineStart: null,
        timelineEnd: null,
        timelineLabelPrefix: null,
        timelineLabelSuffix: " ABY",
        timelineBeforeZeroPrefix: null,
        timelineBeforeZeroSuffix: " BBY",
        timelineZeroSide: "before",
        timelineCalendar: null,
        mapRange: null,
      },
      range: { start: -41, end: 10 },
      entities: [
        {
          id: anakin.id,
          slug: "anakin-skywalker",
          name: "Anakin Skywalker",
          type: "CHARACTER",
          itemType: null,
          summary: null,
          imageUrl: null,
          imageCrop: null,
          tags: ["Jedi"],
          otherNames: ["Darth Vader"],
          gender: null,
          pronouns: null,
          life: {
            start: -41,
            end: 4,
            endDate: "4 ABY",
            deaths: [{ at: 4, date: "4 ABY", until: null }],
          },
          statuses: [
            { status: "Born", position: -41 },
            { status: "Died", position: 4 },
          ],
        },
        {
          id: luke.id,
          slug: "luke-skywalker",
          name: "Luke Skywalker",
          type: "CHARACTER",
          itemType: null,
          summary: null,
          imageUrl: null,
          imageCrop: null,
          tags: ["Jedi"],
          otherNames: [],
          gender: null,
          pronouns: null,
          life: { start: -19, end: null, endDate: null, deaths: [] },
          statuses: [{ status: "Born", position: -19 }],
        },
        {
          id: tatooine.id,
          slug: "tatooine",
          name: "Tatooine",
          type: "LOCATION",
          itemType: null,
          summary: null,
          imageUrl: null,
          imageCrop: null,
          tags: [],
          otherNames: [],
          gender: null,
          pronouns: null,
          life: { start: null, end: null, endDate: null, deaths: [] },
          statuses: [],
        },
      ],
      relationships: [
        {
          id: remembers.id,
          sourceEntityId: luke.id,
          targetEntityId: anakin.id,
          kind: "general",
          label: "Remembers",
          meaning: null,
          targetLabel: null,
          bidirectional: false,
          family: null,
          secret: false,
          description: null,
          start: {
            eventId: thrawn.id,
            eventName: "Thrawn campaign",
            eventDate: "10 ABY",
            eventDateWritten: null,
            date: null,
            dateValue: null,
            dateWritten: null,
            needsEvent: false,
          },
          end: null,
          period: { start: 10, end: null },
          sourceAge: {
            kind: "character",
            years: 29,
            ended: false,
            endDate: null,
          },
          // Anakin died in 4 ABY, so his age stops there: 4 - (-41).
          targetAge: {
            kind: "character",
            years: 45,
            ended: true,
            endDate: "4 ABY",
          },
        },
        {
          id: father.id,
          sourceEntityId: anakin.id,
          targetEntityId: luke.id,
          kind: "general",
          label: "Father of",
          meaning: null,
          targetLabel: "Son of",
          bidirectional: false,
          family: null,
          secret: false,
          description: null,
          start: {
            eventId: birth.id,
            eventName: "Birth of Luke",
            eventDate: "19 BBY",
            eventDateWritten: null,
            date: null,
            dateValue: null,
            dateWritten: null,
            needsEvent: false,
          },
          end: null,
          period: { start: -19, end: null },
          sourceAge: {
            kind: "character",
            years: 22,
            ended: false,
            endDate: null,
          },
          targetAge: {
            kind: "character",
            years: 0,
            ended: false,
            endDate: null,
          },
        },
      ],
      events: [
        {
          id: anakinBirth.id,
          name: "Birth of Anakin",
          start: -41,
          end: -41,
          significance: "moderate",
          eraId: null,
          entityIds: [anakin.id],
        },
        {
          id: birth.id,
          name: "Birth of Luke",
          start: -19,
          end: -19,
          significance: "critical",
          eraId: null,
          entityIds: [luke.id],
        },
        {
          id: endor.id,
          name: "Battle of Endor",
          start: 4,
          end: 4,
          significance: "major",
          eraId: null,
          // Linked entities first, then those with a status change there.
          entityIds: [luke.id, anakin.id],
        },
        {
          id: thrawn.id,
          name: "Thrawn campaign",
          start: 10,
          end: 10,
          significance: "moderate",
          eraId: null,
          entityIds: [],
        },
      ],
      eras: [
        {
          id: era.id,
          slug: "rebellion",
          name: "Rebellion",
          color: null,
          start: 0,
          end: 10,
        },
      ],
    });
  });

  it("includes the world's own timeline range when it is wider than its content", async () => {
    await call("put", "/timeline-config", {
      timelineStart: -50,
      timelineEnd: 60,
    }).expect(200);

    const body = await galaxy();

    expect(body.range).toEqual({ start: -50, end: 60 });
    expect(body.calendar).toEqual({
      timelineMode: "custom",
      timelineStart: -50,
      timelineEnd: 60,
      timelineLabelPrefix: null,
      timelineLabelSuffix: " ABY",
      timelineBeforeZeroPrefix: null,
      timelineBeforeZeroSuffix: " BBY",
      timelineZeroSide: "before",
      timelineCalendar: null,
      mapRange: null,
    });
  });

  it("gives the range the owner set for the map to open at", async () => {
    await call("put", "/timeline-config", {
      mapRange: { start: -20, end: 5 },
    }).expect(200);

    const body = await galaxy();

    expect(body.calendar.mapRange).toEqual({ start: -20, end: 5 });
  });

  it("returns a null range for a world with nothing on its timeline", async () => {
    const other = await createAuthenticatedUser(prisma, module, {
      email: "empty@example.com",
    });
    const emptySlug = await createProject(other, "Empty World");
    const lonely = await call(
      "post",
      "/entities",
      { type: "CHARACTER", name: "Lonely" },
      other,
      emptySlug,
    ).expect(201);

    const res = await call(
      "get",
      "/galaxy",
      undefined,
      other,
      emptySlug,
    ).expect(200);

    expect(res.body).toEqual({
      world: { name: "Empty World", slug: emptySlug, description: null },
      calendar: {
        timelineMode: "standard",
        timelineStart: null,
        timelineEnd: null,
        timelineLabelPrefix: null,
        timelineLabelSuffix: null,
        timelineBeforeZeroPrefix: null,
        timelineBeforeZeroSuffix: null,
        timelineZeroSide: "after",
        timelineCalendar: null,
        mapRange: null,
      },
      range: null,
      entities: [
        {
          id: lonely.body.id,
          slug: "lonely",
          name: "Lonely",
          type: "CHARACTER",
          itemType: null,
          summary: null,
          imageUrl: null,
          imageCrop: null,
          tags: [],
          otherNames: [],
          gender: null,
          pronouns: null,
          life: { start: null, end: null, endDate: null, deaths: [] },
          statuses: [],
        },
      ],
      relationships: [],
      events: [],
      eras: [],
    });
  });

  it("leaves pronouns out while Use pronouns is off and returns them when it is on", async () => {
    await call("patch", "", { usePronouns: true }).expect(200);
    await call("patch", "/entities/luke-skywalker", {
      character: { gender: "Male", pronouns: "he/him" },
    }).expect(200);

    const on = await galaxy();
    expect(entityOf(on, luke.id)).toMatchObject({
      gender: "Male",
      pronouns: "he/him",
    });

    await call("patch", "", { usePronouns: false }).expect(200);

    const off = await galaxy();
    expect(entityOf(off, luke.id)).toMatchObject({
      gender: "Male",
      pronouns: null,
    });
  });

  it("carries a custom type's own color for the map", async () => {
    const starship = await create("/entity-types", {
      name: "Starship",
      color: "#3366ff",
    });
    const falcon = await create("/entities", {
      type: "ITEM",
      name: "Millennium Falcon",
      item: { itemTypeId: starship.id },
    });

    const body = await galaxy();

    expect(entityOf(body, falcon.id)).toEqual({
      id: falcon.id,
      slug: "millennium-falcon",
      name: "Millennium Falcon",
      type: "ITEM",
      itemType: { slug: "starship", name: "Starship", color: "#3366ff" },
      summary: null,
      imageUrl: null,
      imageCrop: null,
      tags: [],
      otherNames: [],
      gender: null,
      pronouns: null,
      life: { start: null, end: null, endDate: null, deaths: [] },
      statuses: [],
    });
  });

  it("shows an entity's gallery profile image with its crop", async () => {
    const upload = await request(app.getHttpServer())
      .post(`/v1/projects/${slug}/images`)
      .set("Cookie", owner.cookie)
      .set("x-csrf-token", owner.csrfToken)
      .attach("file", PNG, { filename: "luke.png", contentType: "image/png" })
      .expect(201);
    const imageId = upload.body.id as string;
    await call("post", "/entities/luke-skywalker/images", { imageId }).expect(
      201,
    );
    await call("patch", `/entities/luke-skywalker/images/${imageId}`, {
      crop: { x: 30, y: 50 },
    }).expect(200);

    const body = await galaxy();

    expect(entityOf(body, luke.id)).toMatchObject({
      imageUrl: `http://localhost:3021/v1/images/${imageId}`,
      imageCrop: { x: 30, y: 50 },
    });
  });

  it("refuses another user's world", async () => {
    const stranger = await createAuthenticatedUser(prisma, module, {
      email: "stranger@example.com",
    });

    const res = await call("get", "/galaxy", undefined, stranger).expect(404);

    expect(res.body.message).toBe("Project not found");
  });
});

/**
 * The wiki galaxy: the same payload for a public world, with the wiki's
 * secrecy rules. Anakin's death and one of his names are secret, his death
 * is at an event linked only to Luke, and Luke has pronouns while the world's
 * Use pronouns setting is off.
 */
describe("GET /worlds/:slug/galaxy", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let owner: Auth;
  let slug: string;

  let anakinBirth: Created;
  let lukeBirth: Created;
  let endor: Created;
  let thrawn: Created;
  let anakin: Created;
  let luke: Created;
  let father: Created;
  let mourns: Created;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    owner = await createAuthenticatedUser(prisma, module);
    const res = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", owner.cookie)
      .set("x-csrf-token", owner.csrfToken)
      .send({ name: "Wiki Galaxy" })
      .expect(201);
    slug = res.body.slug as string;

    await call("patch", "", { visibility: "PUBLIC" }).expect(200);
    await call("put", "/timeline-config", {
      timelineMode: "custom",
      timelineLabelSuffix: " ABY",
      timelineBeforeZeroSuffix: " BBY",
      timelineZeroSide: "before",
    }).expect(200);

    anakin = await create("/entities", {
      type: "CHARACTER",
      name: "Anakin Skywalker",
      names: [{ name: "Ani" }, { name: "Lord Vader", secret: true }],
      secrets: "hidden plan",
      notes: "draft",
      character: { status: "legacy" },
    });
    // Pronouns can be set only while Use pronouns is on; turning it off
    // keeps them stored and hidden.
    await call("patch", "", { usePronouns: true }).expect(200);
    luke = await create("/entities", {
      type: "CHARACTER",
      name: "Luke Skywalker",
      character: { gender: "Male", pronouns: "he/him" },
    });
    await call("patch", "", { usePronouns: false }).expect(200);
    anakinBirth = await create("/timeline", {
      name: "Birth of Anakin",
      date: "41 BBY",
      dateValue: -41,
    });
    lukeBirth = await create("/timeline", {
      name: "Birth of Luke",
      date: "19 BBY",
      dateValue: -19,
      entitySlugs: ["luke-skywalker"],
    });
    endor = await create("/timeline", {
      name: "Battle of Endor",
      date: "4 ABY",
      dateValue: 4,
      entitySlugs: ["luke-skywalker"],
    });
    thrawn = await create("/timeline", {
      name: "Thrawn campaign",
      date: "10 ABY",
      dateValue: 10,
    });
    await call("patch", "/entities/luke-skywalker", {
      statuses: [{ status: "Born", eventId: lukeBirth.id }],
    }).expect(200);
    await call("patch", "/entities/anakin-skywalker", {
      statuses: [
        { status: "Born", eventId: anakinBirth.id },
        { status: "Deceased", eventId: endor.id, secret: true },
      ],
    }).expect(200);
    father = await create("/relationships", {
      sourceEntitySlug: "anakin-skywalker",
      targetEntitySlug: "luke-skywalker",
      label: "Father of",
      targetLabel: "Son of",
      start: { eventId: lukeBirth.id },
    });
    // Starts after the secret death, so Anakin's age here shows whether the
    // death was counted.
    mourns = await create("/relationships", {
      sourceEntitySlug: "luke-skywalker",
      targetEntitySlug: "anakin-skywalker",
      label: "Mourns",
      targetLabel: "Mourned by",
      start: { eventId: thrawn.id },
    });
    // Saved before each side had a label, so the target side has none.
    await prisma.relationship.update({
      where: { id: mourns.id },
      data: { targetLabel: null },
    });
  });

  function call(method: Method, path: string, body?: object) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${slug}${path}`)
      .set("Cookie", owner.cookie)
      .set("x-csrf-token", owner.csrfToken);
    return body ? req.send(body) : req;
  }

  async function create(path: string, body: object): Promise<Created> {
    const res = await call("post", path, body).expect(201);
    return { id: res.body.id as string };
  }

  const wikiGalaxy = () =>
    request(app.getHttpServer()).get(`/v1/worlds/${slug}/galaxy`);

  it("leaves secret names and secret status changes out of the public galaxy", async () => {
    const res = await wikiGalaxy().expect(200);

    expect(res.body).toEqual({
      world: { name: "Wiki Galaxy", slug, description: null },
      calendar: {
        timelineMode: "custom",
        timelineStart: null,
        timelineEnd: null,
        timelineLabelPrefix: null,
        timelineLabelSuffix: " ABY",
        timelineBeforeZeroPrefix: null,
        timelineBeforeZeroSuffix: " BBY",
        timelineZeroSide: "before",
        timelineCalendar: null,
        mapRange: null,
      },
      range: { start: -41, end: 10 },
      entities: [
        {
          id: anakin.id,
          slug: "anakin-skywalker",
          name: "Anakin Skywalker",
          type: "CHARACTER",
          itemType: null,
          summary: null,
          imageUrl: null,
          imageCrop: null,
          tags: [],
          otherNames: ["Ani"],
          gender: null,
          pronouns: null,
          life: { start: -41, end: null, endDate: null, deaths: [] },
          statuses: [{ status: "Born", position: -41 }],
        },
        {
          id: luke.id,
          slug: "luke-skywalker",
          name: "Luke Skywalker",
          type: "CHARACTER",
          itemType: null,
          summary: null,
          imageUrl: null,
          imageCrop: null,
          tags: [],
          otherNames: [],
          gender: "Male",
          pronouns: null,
          life: { start: -19, end: null, endDate: null, deaths: [] },
          statuses: [{ status: "Born", position: -19 }],
        },
      ],
      relationships: [
        {
          id: mourns.id,
          sourceEntityId: luke.id,
          targetEntityId: anakin.id,
          kind: "general",
          label: "Mourns",
          meaning: null,
          targetLabel: null,
          bidirectional: false,
          family: null,
          description: null,
          start: {
            eventId: thrawn.id,
            eventName: "Thrawn campaign",
            eventDate: "10 ABY",
            eventDateWritten: null,
            date: null,
            dateValue: null,
            dateWritten: null,
            needsEvent: false,
          },
          end: null,
          period: { start: 10, end: null },
          sourceAge: {
            kind: "character",
            years: 29,
            ended: false,
            endDate: null,
          },
          // The wiki doesn't know Anakin died, so he is 10 - (-41).
          targetAge: {
            kind: "character",
            years: 51,
            ended: false,
            endDate: null,
          },
        },
        {
          id: father.id,
          sourceEntityId: anakin.id,
          targetEntityId: luke.id,
          kind: "general",
          label: "Father of",
          meaning: null,
          targetLabel: "Son of",
          bidirectional: false,
          family: null,
          description: null,
          start: {
            eventId: lukeBirth.id,
            eventName: "Birth of Luke",
            eventDate: "19 BBY",
            eventDateWritten: null,
            date: null,
            dateValue: null,
            dateWritten: null,
            needsEvent: false,
          },
          end: null,
          period: { start: -19, end: null },
          sourceAge: {
            kind: "character",
            years: 22,
            ended: false,
            endDate: null,
          },
          targetAge: {
            kind: "character",
            years: 0,
            ended: false,
            endDate: null,
          },
        },
      ],
      events: [
        {
          id: anakinBirth.id,
          name: "Birth of Anakin",
          start: -41,
          end: -41,
          significance: "moderate",
          eraId: null,
          entityIds: [anakin.id],
        },
        {
          id: lukeBirth.id,
          name: "Birth of Luke",
          start: -19,
          end: -19,
          significance: "moderate",
          eraId: null,
          entityIds: [luke.id],
        },
        {
          id: endor.id,
          name: "Battle of Endor",
          start: 4,
          end: 4,
          significance: "moderate",
          eraId: null,
          entityIds: [luke.id],
        },
        {
          id: thrawn.id,
          name: "Thrawn campaign",
          start: 10,
          end: 10,
          significance: "moderate",
          eraId: null,
          entityIds: [],
        },
      ],
      eras: [],
    });
  });

  it("never returns secret names, secret status changes, entity secrets, notes, legacy status fields, or hidden pronouns", async () => {
    // The search below proves nothing unless the values are stored. Secret
    // names and status changes are shown stored by the workspace galaxy test.
    const stored = await call("get", "/entities/anakin-skywalker").expect(200);
    expect(stored.body).toMatchObject({
      secrets: "hidden plan",
      notes: "draft",
      character: { status: "legacy" },
    });
    // The workspace view also hides pronouns while Use pronouns is off.
    expect(
      await prisma.character.findUniqueOrThrow({
        where: { entityId: luke.id },
        select: { pronouns: true },
      }),
    ).toEqual({ pronouns: "he/him" });

    const res = await wikiGalaxy().expect(200);

    const payload = JSON.stringify(res.body);
    const leaked = [
      "Lord Vader",
      "Deceased",
      "4 ABY",
      "hidden plan",
      "draft",
      "legacy",
      "he/him",
    ].filter((secret) => payload.includes(secret));
    expect(leaked).toEqual([]);
  });

  it("uses secret status changes and secret names in the workspace galaxy", async () => {
    const res = await call("get", "/galaxy").expect(200);

    const body = res.body as {
      entities: { id: string }[];
      events: { id: string; entityIds: string[] }[];
      relationships: { id: string; targetAge: unknown }[];
    };
    expect(body.entities.find((e) => e.id === anakin.id)).toEqual({
      id: anakin.id,
      slug: "anakin-skywalker",
      name: "Anakin Skywalker",
      type: "CHARACTER",
      itemType: null,
      summary: null,
      imageUrl: null,
      imageCrop: null,
      tags: [],
      otherNames: ["Ani", "Lord Vader"],
      gender: null,
      pronouns: null,
      life: {
        start: -41,
        end: 4,
        endDate: "4 ABY",
        deaths: [{ at: 4, date: "4 ABY", until: null }],
      },
      statuses: [
        { status: "Born", position: -41 },
        { status: "Deceased", position: 4 },
      ],
    });
    expect(body.events.find((e) => e.id === endor.id)?.entityIds).toEqual([
      luke.id,
      anakin.id,
    ]);
    expect(
      body.relationships.find((r) => r.id === mourns.id)?.targetAge,
    ).toEqual({ kind: "character", years: 45, ended: true, endDate: "4 ABY" });
  });

  it("answers 404 for a private world", async () => {
    await call("patch", "", { visibility: "PRIVATE" }).expect(200);

    const res = await wikiGalaxy().expect(404);

    // The public wiki's one "not found", the same as for a missing world.
    expect(res.body.message).toBe("Not found");
  });

  it("serves an unlisted world, like the other wiki endpoints", async () => {
    await call("patch", "", { visibility: "UNLISTED" }).expect(200);

    const res = await wikiGalaxy().expect(200);

    expect(res.body.world).toEqual({
      name: "Wiki Galaxy",
      slug,
      description: null,
    });
  });
});
