import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { BadRequestException, INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";
import { namesFromPatch, statusesFromPatch } from "./entity-patches";

const nameRow = (
  id: string,
  name: string,
  position: number,
  overrides: Partial<Parameters<typeof namesFromPatch>[0][number]> = {},
) => ({
  id,
  name,
  secret: false,
  position,
  startEventId: null,
  startDate: null,
  startDateValue: null,
  endEventId: null,
  endDate: null,
  endDateValue: null,
  ...overrides,
});

const statusRow = (
  id: string,
  status: string,
  position: number,
  eventId: string | null,
) => ({ id, status, secret: false, position, eventId });

interface NameView {
  id: string;
  name: string;
  secret: boolean;
}

interface StatusView {
  id: string;
  status: string;
  eventName: string;
}

describe("Name and status patches", () => {
  const names = [
    nameRow("n1", "Anakin", 0),
    nameRow("n2", "Darth Vader", 1, {
      secret: true,
      startEventId: "fall",
      endDate: "0004-05-01",
    }),
  ];

  it("keeps names a patch does not mention, in their order, and appends new ones", () => {
    expect(
      namesFromPatch(names, { add: [{ name: "Ani" }], remove: ["n1"] }),
    ).toEqual([
      {
        id: "n2",
        name: "Darth Vader",
        secret: true,
        start: { eventId: "fall" },
        end: { date: "0004-05-01", dateValue: null },
      },
      { name: "Ani" },
    ]);
  });

  it("changes only the fields an update names and opens an end set to null", () => {
    expect(
      namesFromPatch(names, {
        update: [{ id: "n2", secret: false, end: null }],
      }),
    ).toEqual([
      { id: "n1", name: "Anakin", secret: false, start: null, end: null },
      {
        id: "n2",
        name: "Darth Vader",
        secret: false,
        start: { eventId: "fall" },
        end: null,
      },
    ]);
  });

  it("refuses a name id the entity does not have", () => {
    expect(() => namesFromPatch(names, { remove: ["gone"] })).toThrow(
      new BadRequestException("This entity has no name with id gone."),
    );
    expect(() =>
      namesFromPatch(names, { update: [{ id: "gone", secret: true }] }),
    ).toThrow(new BadRequestException("This entity has no name with id gone."));
  });

  it("refuses to remove and update the same name, or to update it twice", () => {
    expect(() =>
      namesFromPatch(names, {
        remove: ["n1"],
        update: [{ id: "n1", secret: true }],
      }),
    ).toThrow(
      new BadRequestException(
        "The name n1 is removed and updated in one patch.",
      ),
    );
    expect(() =>
      namesFromPatch(names, {
        update: [
          { id: "n1", secret: true },
          { id: "n1", secret: false },
        ],
      }),
    ).toThrow(new BadRequestException("The name n1 is updated twice."));
  });

  it("refuses an id on a new name", () => {
    expect(() =>
      namesFromPatch(names, { add: [{ id: "n1", name: "Ani" }] }),
    ).toThrow(
      new BadRequestException(
        "A new name takes no id. Update an existing one with update.",
      ),
    );
  });

  it("moves a status change to another event and keeps its id and position", () => {
    const statuses = [
      statusRow("s1", "Born", 0, "birth"),
      statusRow("s2", "Deceased", 1, "death"),
    ];
    expect(
      statusesFromPatch(statuses, {
        update: [{ id: "s2", eventId: "later" }],
        add: [{ status: "Alive", eventId: "return" }],
        remove: ["s1"],
      }),
    ).toEqual([
      { id: "s2", status: "Deceased", secret: false, eventId: "later" },
      { status: "Alive", eventId: "return" },
    ]);
  });

  it("keeps a status change whose event was deleted when only its label changes", () => {
    expect(
      statusesFromPatch([statusRow("s1", "Born", 0, null)], {
        update: [{ id: "s1", status: "Created" }],
      }),
    ).toEqual([{ id: "s1", status: "Created", secret: false, eventId: null }]);
  });
});

describe("Patching names and statuses through the API (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let authCookie: string;
  let csrfToken: string;
  let projectSlug: string;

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
  });

  function call(method: "get" | "post" | "patch", path: string, body?: object) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${projectSlug}${path}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken);
    return body ? req.send(body) : req;
  }

  async function createEvent(name: string, date: string) {
    const res = await call("post", "/timeline", {
      name,
      date,
      sortOrder: 0,
    }).expect(201);
    return res.body as { id: string };
  }

  async function entity(slug: string) {
    const res = await call("get", `/entities/${slug}`).expect(200);
    return res.body as {
      names: NameView[];
      statuses: StatusView[];
    };
  }

  it("changes one name and removes another while the rest keep their ids", async () => {
    await call("post", "/entities", {
      type: "CHARACTER",
      name: "Anakin Skywalker",
      names: [{ name: "Ani" }, { name: "Vader" }, { name: "Skywalker" }],
    }).expect(201);
    const before = (await entity("anakin-skywalker")).names;
    const [ani, vader, skywalker] = before as [NameView, NameView, NameView];

    await call("patch", "/entities/anakin-skywalker", {
      namesPatch: {
        update: [{ id: vader.id, secret: true }],
        remove: [ani.id],
        add: [{ name: "Chosen One" }],
      },
    }).expect(200);

    const after = (await entity("anakin-skywalker")).names;
    expect(after.map(({ id, name, secret }) => ({ id, name, secret }))).toEqual(
      [
        { id: vader.id, name: "Vader", secret: true },
        { id: skywalker.id, name: "Skywalker", secret: false },
        { id: expect.any(String), name: "Chosen One", secret: false },
      ],
    );
  });

  it("moves one status change to another event without resending the others", async () => {
    const birth = await createEvent("Birth", "0001-01-01");
    const death = await createEvent("Death", "0004-05-01");
    const redemption = await createEvent("Redemption", "0004-06-01");
    await call("post", "/entities", {
      type: "CHARACTER",
      name: "Anakin Skywalker",
      statuses: [
        { status: "Born", eventId: birth.id },
        { status: "Deceased", eventId: death.id },
      ],
    }).expect(201);
    const [born, deceased] = (await entity("anakin-skywalker")).statuses as [
      StatusView,
      StatusView,
    ];

    await call("patch", "/entities/anakin-skywalker", {
      statusesPatch: { update: [{ id: deceased.id, eventId: redemption.id }] },
    }).expect(200);

    const after = (await entity("anakin-skywalker")).statuses;
    expect(
      after.map(({ id, status, eventName }) => ({ id, status, eventName })),
    ).toEqual([
      { id: born.id, status: "Born", eventName: "Birth" },
      { id: deceased.id, status: "Deceased", eventName: "Redemption" },
    ]);
  });

  it("refuses a patch together with the full list, and a stale id", async () => {
    await call("post", "/entities", {
      type: "CHARACTER",
      name: "Anakin Skywalker",
      names: [{ name: "Ani" }],
    }).expect(201);

    const both = await call("patch", "/entities/anakin-skywalker", {
      names: [],
      namesPatch: { add: [{ name: "Vader" }] },
    }).expect(400);
    expect(both.body.message).toBe(
      "Send either names (replaces the list) or namesPatch (changes single names), not both.",
    );

    const stale = await call("patch", "/entities/anakin-skywalker", {
      namesPatch: { remove: ["gone"] },
    }).expect(400);
    expect(stale.body.message).toBe("This entity has no name with id gone.");
    expect((await entity("anakin-skywalker")).names).toHaveLength(1);
  });
});
