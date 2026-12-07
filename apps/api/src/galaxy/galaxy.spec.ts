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

  let birth: Created;
  let endor: Created;
  let era: Created;
  let anakin: Created;
  let luke: Created;
  let tatooine: Created;
  let father: Created;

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
      entitySlugs: ["anakin-skywalker", "luke-skywalker"],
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
    father = await create("/relationships", {
      sourceEntitySlug: "anakin-skywalker",
      targetEntitySlug: "luke-skywalker",
      label: "Father of",
      targetLabel: "Son of",
      start: { eventId: birth.id },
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
      },
      range: { start: -19, end: 10 },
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
          life: { start: null, end: null, endDate: null },
          statuses: [],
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
          life: { start: -19, end: null, endDate: null },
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
          life: { start: null, end: null, endDate: null },
          statuses: [],
        },
      ],
      relationships: [
        {
          id: father.id,
          sourceEntityId: anakin.id,
          targetEntityId: luke.id,
          kind: "general",
          label: "Father of",
          targetLabel: "Son of",
          bidirectional: false,
          description: null,
          start: {
            eventId: birth.id,
            eventName: "Birth of Luke",
            eventDate: "19 BBY",
            date: null,
            dateValue: null,
            needsEvent: false,
          },
          end: null,
          period: { start: -19, end: null },
          sourceAge: null,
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
          entityIds: [anakin.id, luke.id],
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
    });
  });

  it("returns a null range for a world with nothing on its timeline", async () => {
    const other = await createAuthenticatedUser(prisma, module, {
      email: "empty@example.com",
    });
    const emptySlug = await createProject(other, "Empty World");
    await call(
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

    expect(res.body.range).toBeNull();
    expect(res.body.events).toEqual([]);
    expect(res.body.eras).toEqual([]);
    expect(res.body.relationships).toEqual([]);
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
      life: { start: null, end: null, endDate: null },
      statuses: [],
    });
  });

  it("refuses another user's world", async () => {
    const stranger = await createAuthenticatedUser(prisma, module, {
      email: "stranger@example.com",
    });

    const res = await call("get", "/galaxy", undefined, stranger).expect(403);

    expect(res.body.message).toBe("You do not own this project");
  });
});
