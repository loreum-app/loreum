import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import request from "supertest";
import { STANDARD_CALENDAR, type WorldCalendar } from "@loreum/references";
import { WorldBusy } from "../common/database-conflicts";
import { PrismaService } from "../prisma/prisma.service";
import { heldTransaction } from "../test/held-transaction";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { TEST_CALENDAR } from "../test/invented-calendar";
import { worldMembersFixture, type Session } from "../test/world-members";
import { lockCalendar } from "./calendar-lock";

/*
 * Changing the calendar of a world that has dates. A year of TEST_CALENDAR has
 * 100 days: Thaw has 40, Harvest 30, and Frostfall 30.
 */

const [THAW, HARVEST, FROSTFALL] = TEST_CALENDAR.parts as [
  WorldCalendar["parts"][number],
  WorldCalendar["parts"][number],
  WorldCalendar["parts"][number],
];
const [SUMMER] = TEST_CALENDAR.seasons as [WorldCalendar["seasons"][number]];

/** A year of 125 days, with a new month of 25 days before Frostfall. */
const WITH_RAINMOON: WorldCalendar = {
  ...TEST_CALENDAR,
  nextId: 11,
  parts: [
    THAW,
    HARVEST,
    { id: "m10", kind: "month", name: "Rainmoon", days: 25, inWeek: true },
    FROSTFALL,
  ],
};
/** A year of 70 days, without Frostfall and the winter that began in it. */
const WITHOUT_FROSTFALL: WorldCalendar = {
  ...TEST_CALENDAR,
  parts: [THAW, HARVEST],
  seasons: [SUMMER],
};
const WITH_SHORT_FROSTFALL: WorldCalendar = {
  ...TEST_CALENDAR,
  parts: [THAW, HARVEST, { ...FROSTFALL, days: 10 }],
};

const NONE = { total: 0, items: [] };

describe("Changing a world's calendar (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let owner: Session;
  let members: ReturnType<typeof worldMembersFixture>;
  let slug: string;
  let projectId: string;

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    delete process.env.COLLABORATION_ENABLED;
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    members = worldMembersFixture(app, prisma, module);
    owner = await members.signIn("Author");
    const project = await members
      .as(owner, "post", "/v1/projects")
      .send({ name: "Saltmere", visibility: "PUBLIC" })
      .expect(201);
    ({ slug, id: projectId } = project.body);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function call(
    method: "get" | "post" | "patch" | "put" | "delete",
    path: string,
    body?: object,
    session = owner,
  ) {
    const sent = members.as(session, method, `/v1/projects/${slug}${path}`);
    return body ? sent.send(body) : sent;
  }

  const versionNow = async (): Promise<string> =>
    (await call("get", "/timeline-config").expect(200)).body.calendarVersion;
  /** A calendar is sent with the version of the one it replaces. */
  const withVersion = async (settings: object) => ({
    ...("timelineCalendar" in settings && {
      calendarVersion: await versionNow(),
    }),
    ...settings,
  });
  const save = (settings: object, session = owner) => ({
    expect: async (status: number) =>
      call(
        "put",
        "/timeline-config",
        await withVersion(settings),
        session,
      ).expect(status),
  });
  /** First a calendar without months, so that the ids of the months are free. */
  const useMonths = async (timelineCalendar: WorldCalendar = TEST_CALENDAR) => {
    await save({ timelineMode: "custom", timelineLabelSuffix: " AR" }).expect(
      200,
    );
    await save({ timelineCalendar }).expect(200);
  };
  const preview = async (settings: object) =>
    (
      await call(
        "post",
        "/timeline-config/calendar-preview",
        await withVersion(settings),
      ).expect(200)
    ).body;
  /** Saves a calendar and accepts what its review lists. */
  const accept = async (settings: object) =>
    save({
      ...settings,
      acceptedPreview: (await preview(settings)).digest,
    }).expect(200);

  const event = async (name: string, fields: object): Promise<string> =>
    (await call("post", "/timeline", { name, ...fields }).expect(201)).body.id;

  /** The dates of events as they are stored, by name. */
  const storedDates = async () =>
    Object.fromEntries(
      (
        await prisma.timelineEvent.findMany({
          where: { projectId },
          select: {
            name: true,
            date: true,
            dateValue: true,
            dateWritten: true,
          },
        })
      ).map(({ name, ...date }) => [name, date]),
    );

  const newestEntry = async (path = "/history") =>
    (await call("get", path).expect(200)).body.entries[0];
  const undoNewest = async () => {
    const { id } = await newestEntry();
    await call("post", `/history/${id}/undo`).expect(200);
  };

  describe("dates that the new calendar still has", () => {
    it("keep what was written, with a new position and label, and need no review", async () => {
      await useMonths();
      await event("Siege", { dateWritten: "14 Frostfall 1182" });
      await event("Harvest", { dateWritten: "Harvest 1182" });
      await event("Year", { dateWritten: "1182" });
      await event("Number", { dateValue: 1182.5 });

      await save({
        timelineCalendar: {
          ...WITH_RAINMOON,
          parts: WITH_RAINMOON.parts.map((part) =>
            part.id === "m3" ? { ...part, name: "Deepfrost" } : part,
          ),
        },
      }).expect(200);

      expect(await storedDates()).toEqual({
        Siege: {
          date: "14 Deepfrost 1182 AR",
          dateValue: 1182.864,
          dateWritten: "1182/m3/14",
        },
        Harvest: {
          date: "Harvest 1182 AR",
          dateValue: 1182.32,
          dateWritten: "1182/m2",
        },
        Year: { date: "1182 AR", dateValue: 1182, dateWritten: "1182" },
        Number: { date: "1182.5 AR", dateValue: 1182.5, dateWritten: null },
      });
    });

    it("move with every other kind of date in the world", async () => {
      await useMonths();
      const written = { dateWritten: "14 Frostfall 1182" };
      const siege = await event("Siege", written);
      await call("post", "/timeline/eras", {
        name: "Truce",
        startWritten: "14 Frostfall 1182",
        endWritten: "1190",
      }).expect(201);
      for (const [type, name] of [
        ["CHARACTER", "Mira"],
        ["CHARACTER", "Orrin"],
      ]) {
        await call("post", "/entities", {
          type,
          name,
          names: [{ name: `Captain ${name}`, start: written }],
          statuses: [{ status: "Wounded", eventId: siege }],
          secret: true,
          knowledge: { set: [{ audience: "ALL_PLAYERS", from: written }] },
        }).expect(201);
      }
      await call("post", "/relationships", {
        sourceEntitySlug: "mira",
        targetEntitySlug: "orrin",
        label: "Ward of",
        targetLabel: "Guardian of",
        end: written,
      }).expect(201);
      // Its date becomes the status changes' own.
      await call("delete", `/timeline/${siege}`).expect(204);
      await call("patch", "/players-now", written).expect(200);
      await save({ publicUntil: written }).expect(200);

      await accept({ timelineCalendar: WITH_RAINMOON });

      const at = 1182.864;
      const of = { where: { entity: { projectId } } };
      expect({
        names: await prisma.entityName.findMany({
          ...of,
          select: { startDateValue: true },
        }),
        statuses: await prisma.entityStatus.findMany({
          ...of,
          select: { dateValue: true },
        }),
        relationships: await prisma.relationship.findMany({
          where: { projectId },
          select: { endDateValue: true },
        }),
        grants: await prisma.knowledgeGrant.findMany({
          where: { projectId },
          select: { fromDateValue: true },
        }),
        eras: await prisma.era.findMany({
          where: { projectId },
          select: { startDate: true, endDate: true },
        }),
        world: await prisma.project.findUnique({
          where: { id: projectId },
          select: { publicUntilValue: true, playersNowValue: true },
        }),
      }).toEqual({
        names: [{ startDateValue: at }, { startDateValue: at }],
        statuses: [{ dateValue: at }, { dateValue: at }],
        relationships: [{ endDateValue: at }],
        grants: [{ fromDateValue: at }, { fromDateValue: at }],
        eras: [{ startDate: at, endDate: 1190 }],
        world: { publicUntilValue: at, playersNowValue: at },
      });
    });
  });

  describe("dates that the new calendar shortens", () => {
    let siege: string;

    beforeEach(async () => {
      await useMonths();
      siege = await event("Siege", { dateWritten: "14 Frostfall 1182" });
      await event("Winter", { dateWritten: "Winter 1182" });
      await event("Feast", { dateWritten: "3 Harvest 1182" });
    });

    it("are listed, and the calendar stays as it is, until the author accepts them", async () => {
      const review = await preview({ timelineCalendar: WITHOUT_FROSTFALL });
      const refused = await save({
        timelineCalendar: WITHOUT_FROSTFALL,
      }).expect(409);

      const record = (label: string) => ({
        kind: "event",
        id: expect.any(String),
        label,
      });
      expect({
        ...review,
        dates: {
          ...review.dates,
          items: review.dates.items.toSorted(
            (a: { before: string }, b: { before: string }) =>
              a.before.localeCompare(b.before),
          ),
        },
      }).toEqual({
        digest: expect.any(String),
        dates: {
          total: 2,
          items: [
            {
              record: record("Siege"),
              before: "14 Frostfall 1182 AR",
              after: "1182 AR",
            },
            {
              record: record("Winter"),
              before: "Winter 1182 AR",
              after: "1182 AR",
            },
          ],
        },
        endsBeforeStart: NONE,
        overlaps: NONE,
        readers: NONE,
        plainDates: NONE,
      });
      expect(refused.body).toMatchObject({
        statusCode: 409,
        error: "calendar_review_needed",
        review,
      });
      expect((await storedDates()).Siege).toEqual({
        date: "14 Frostfall 1182 AR",
        dateValue: 1182.83,
        dateWritten: "1182/m3/14",
      });
      const config = await call("get", "/timeline-config").expect(200);
      expect(config.body.timelineCalendar).toEqual(TEST_CALENDAR);
    });

    it("keep only their year when their month is removed", async () => {
      await accept({ timelineCalendar: WITHOUT_FROSTFALL });

      const year = { date: "1182 AR", dateValue: 1182, dateWritten: "1182" };
      expect(await storedDates()).toEqual({
        Siege: year,
        Winter: year,
        Feast: {
          date: "3 Harvest 1182 AR",
          dateValue: 1182.6,
          dateWritten: "1182/m2/3",
        },
      });
    });

    it("move to the month the author chooses, and to that month alone when it has no such day", async () => {
      await event("Late", { dateWritten: "30 Frostfall 1182" });
      const shortHarvest = {
        ...WITHOUT_FROSTFALL,
        parts: [THAW, { ...HARVEST, days: 20 }],
      };

      await accept({
        timelineCalendar: shortHarvest,
        dateChanges: [{ from: "m3", to: "m2" }],
      });

      const dates = await storedDates();
      expect([dates.Siege!.date, dates.Late!.date]).toEqual([
        "14 Harvest 1182 AR",
        "Harvest 1182 AR",
      ]);
    });

    it("keep their month when it has fewer days", async () => {
      await accept({ timelineCalendar: WITH_SHORT_FROSTFALL });

      expect((await storedDates()).Siege).toEqual({
        date: "Frostfall 1182 AR",
        dateValue: 1182.875,
        dateWritten: "1182/m3",
      });
    });

    it("are listed again when a date changed since the author accepted", async () => {
      const { digest } = await preview({ timelineCalendar: WITHOUT_FROSTFALL });
      await event("Retreat", { dateWritten: "20 Frostfall 1182" });

      const refused = await save({
        timelineCalendar: WITHOUT_FROSTFALL,
        acceptedPreview: digest,
      }).expect(409);

      expect(refused.body.review.dates.total).toBe(3);
      expect(refused.body.review.digest).not.toBe(digest);
    });

    it("come back when the change is undone, except where an author changed them since", async () => {
      await accept({ timelineCalendar: WITHOUT_FROSTFALL });
      const { id } = await newestEntry();
      await call("patch", `/timeline/${siege}`, {
        dateWritten: "1190",
      }).expect(200);

      await call("post", `/history/${id}/undo`).expect(200);

      expect(await storedDates()).toEqual({
        Siege: { date: "1190 AR", dateValue: 1190, dateWritten: "1190" },
        Winter: {
          date: "Winter 1182 AR",
          dateValue: 1182.7,
          dateWritten: "1182/s5",
        },
        Feast: {
          date: "3 Harvest 1182 AR",
          dateValue: 1182.42,
          dateWritten: "1182/m2/3",
        },
      });
    });

    it("are counted in the one history entry of the change", async () => {
      const before = await prisma.ledgerEntry.count({ where: { projectId } });

      await accept({ timelineCalendar: WITHOUT_FROSTFALL });

      expect(await prisma.ledgerEntry.count({ where: { projectId } })).toBe(
        before + 1,
      );
      expect((await newestEntry()).summary).toBe(
        "Changed the calendar; 2 dates were changed to fit it",
      );
    });
  });

  it("refuses a change that makes a period end before it starts, whatever was accepted", async () => {
    await useMonths();
    await call("post", "/entities", {
      type: "CHARACTER",
      name: "Mira",
      names: [
        {
          name: "Captain Mira",
          start: { dateWritten: "Harvest 1182" },
          end: { dateWritten: "Frostfall 1182" },
        },
      ],
    }).expect(201);
    const reordered = {
      ...TEST_CALENDAR,
      parts: [FROSTFALL, THAW, HARVEST],
    };

    const { digest } = await preview({ timelineCalendar: reordered });
    const refused = await save({
      timelineCalendar: reordered,
      acceptedPreview: digest,
    }).expect(409);

    expect(refused.body).toMatchObject({
      error: "periods_end_before_start",
      review: {
        endsBeforeStart: {
          total: 1,
          items: [
            { record: { kind: "name", label: "Mira, called Captain Mira" } },
          ],
        },
      },
    });
  });

  it("refuses a change that makes two memberships in one organization overlap", async () => {
    await useMonths();
    const create = async (type: string, name: string) =>
      (await call("post", "/entities", { type, name }).expect(201)).body.slug;
    const sourceEntitySlug = await create("CHARACTER", "Mira");
    const targetEntitySlug = await create("ORGANIZATION", "River Guard");
    const join = (label: string, start: string, end: string) =>
      call("post", "/relationships", {
        sourceEntitySlug,
        targetEntitySlug,
        kind: "membership",
        label,
        targetLabel: "Has member",
        start: { dateWritten: start },
        end: { dateWritten: end },
      }).expect(201);
    await join("Recruit of", "3 Thaw 1182", "1 Harvest 1182");
    await join("Captain of", "5 Frostfall 1182", "1190");
    const reordered = { ...TEST_CALENDAR, parts: [FROSTFALL, THAW, HARVEST] };

    const { digest } = await preview({ timelineCalendar: reordered });
    const refused = await save({
      timelineCalendar: reordered,
      acceptedPreview: digest,
    }).expect(409);

    expect(refused.body.error).toBe("memberships_overlap");
    const { total, items } = refused.body.review.overlaps;
    expect(total).toBe(1);
    expect([items[0].record.label, items[0].other.label].sort()).toEqual([
      "Mira, Captain of, River Guard",
      "Mira, Recruit of, River Guard",
    ]);
    expect(
      (await call("get", "").expect(200)).body.timelineCalendar.parts,
    ).toEqual(TEST_CALENDAR.parts);
  });

  it("lists what the public and the players would start or stop seeing", async () => {
    await useMonths();
    await event("Siege", { dateWritten: "14 Frostfall 1182" });
    await event("Secret raid", {
      dateWritten: "1100",
      secret: true,
      knowledge: {
        set: [
          {
            audience: "ALL_PLAYERS",
            from: { dateWritten: "9 Frostfall 1182" },
          },
        ],
      },
    });
    await call("patch", "/players-now", {
      dateWritten: "5 Frostfall 1182",
    }).expect(200);
    await save({ publicUntil: { dateWritten: "5 Frostfall 1182" } }).expect(
      200,
    );

    const review = await preview({ timelineCalendar: WITHOUT_FROSTFALL });

    const change = (label: string, audience: string) => ({
      record: { kind: "event", id: expect.any(String), label },
      part: "record",
      audience,
      change: "shown",
    });
    expect(review.readers).toEqual({
      total: 2,
      items: [change("Siege", "public"), change("Secret raid", "players")],
    });
  });

  it("lists what players would start seeing in a private world, map regions included", async () => {
    await useMonths();
    await call("patch", "", { visibility: "PRIVATE" }).expect(200);
    await event("Siege", { dateWritten: "14 Frostfall 1182" });
    const map = await prisma.map.create({
      data: {
        projectId,
        name: "Coast",
        slug: "coast",
        width: 100,
        height: 100,
      },
    });
    await call("patch", "/maps/coast/regions", {
      regions: [
        {
          name: "Marches",
          color: "red",
          shapes: [
            {
              points: [
                { x: 0, y: 0 },
                { x: 1, y: 0 },
                { x: 1, y: 1 },
              ],
              start: { dateWritten: "20 Frostfall 1182" },
            },
          ],
        },
      ],
    }).expect(200);
    expect(
      await prisma.mapRegionShape.count({ where: { mapId: map.id } }),
    ).toBe(1);
    await save({ publicUntil: { dateWritten: "5 Frostfall 1182" } }).expect(
      200,
    );

    const review = await preview({ timelineCalendar: WITHOUT_FROSTFALL });

    const change = (kind: string, label: string) => ({
      record: { kind, id: expect.any(String), label },
      part: "record",
      audience: "players",
      change: "shown",
    });
    expect(review.readers).toEqual({
      total: 2,
      items: [change("event", "Siege"), change("region", "Marches")],
    });
  });

  describe("ends that the story cutoff hides", () => {
    const WITH_LONG_FROSTFALL: WorldCalendar = {
      ...TEST_CALENDAR,
      parts: [THAW, HARVEST, { ...FROSTFALL, days: 60 }],
    };
    const end = (kind: string, label: string, change: string) => ({
      record: { kind, id: expect.any(String), label },
      part: "end",
      audience: "public",
      change,
    });
    const byKind = (items: { record: { kind: string } }[]) =>
      [...items].sort((a, b) => a.record.kind.localeCompare(b.record.kind));

    it("are listed for every kind of record when readers would start or stop seeing them", async () => {
      await useMonths();
      const start = { dateWritten: "1 Thaw 1182" };
      const last = { dateWritten: "28 Frostfall 1182" };
      await event("Siege", {
        ...start,
        endDateWritten: last.dateWritten,
      });
      await call("post", "/timeline/eras", {
        name: "Truce",
        startWritten: start.dateWritten,
        endWritten: last.dateWritten,
      }).expect(201);
      const slugs: string[] = [];
      for (const [name, names] of [
        ["Mira", [{ name: "Captain Mira", start, end: last }]],
        ["Orrin", []],
      ] as const) {
        const created = await call("post", "/entities", {
          type: "CHARACTER",
          name,
          names,
        }).expect(201);
        slugs.push(created.body.slug);
      }
      await call("post", "/relationships", {
        sourceEntitySlug: slugs[0],
        targetEntitySlug: slugs[1],
        label: "Ally of",
        targetLabel: "Ally of",
        start,
        end: last,
      }).expect(201);
      // The end is at 1182.97, and at 1182.746 in a year of 130 days.
      await save({ publicUntil: { dateValue: 1182.9 } }).expect(200);
      const siegeOnWiki = async () =>
        (
          await request(app.getHttpServer())
            .get(`/v1/worlds/${slug}/timeline`)
            .expect(200)
        ).body[0].endDate;
      const hiddenEnd = await siegeOnWiki();

      const refused = await save({
        timelineCalendar: WITH_LONG_FROSTFALL,
      }).expect(409);

      const ends = (change: string) => [
        end("era", "Truce", change),
        end("event", "Siege", change),
        end("name", "Mira, called Captain Mira", change),
        end("relationship", "Mira, Ally of, Orrin", change),
      ];
      const { readers, digest } = refused.body.review;
      expect(readers.total).toBe(4);
      expect(byKind(readers.items)).toEqual(ends("shown"));
      expect(digest).toEqual(expect.any(String));

      await accept({ timelineCalendar: WITH_LONG_FROSTFALL });
      expect([hiddenEnd, await siegeOnWiki()]).toEqual([
        null,
        "28 Frostfall 1182 AR",
      ]);
      const back = await preview({ timelineCalendar: TEST_CALENDAR });
      expect(byKind(back.readers.items)).toEqual(ends("hidden"));
    });

    it("are listed when a shorter month puts the end and the cutoff in the same month", async () => {
      await useMonths();
      await event("Siege", {
        dateWritten: "1 Thaw 1182",
        endDateWritten: "20 Frostfall 1182",
      });
      await save({ publicUntil: { dateWritten: "15 Frostfall 1182" } }).expect(
        200,
      );

      const { readers } = await preview({
        timelineCalendar: WITH_SHORT_FROSTFALL,
      });

      expect(readers).toEqual({
        total: 1,
        items: [end("event", "Siege", "shown")],
      });
    });

    it("are left out for a record that starts showing itself", async () => {
      await useMonths();
      await event("Siege", {
        dateWritten: "20 Frostfall 1182",
        endDateWritten: "1190",
      });
      await save({ publicUntil: { dateWritten: "15 Frostfall 1182" } }).expect(
        200,
      );

      const { readers } = await preview({
        timelineCalendar: WITH_SHORT_FROSTFALL,
      });

      expect(readers).toEqual({
        total: 1,
        items: [{ ...end("event", "Siege", "shown"), part: "record" }],
      });
    });

    it("are listed for the players when only a secret they know hides the record from the public", async () => {
      await useMonths();
      const known = {
        secret: true,
        knowledge: { set: [{ audience: "ALL_PLAYERS" }] },
      };
      const first = { dateWritten: "1 Thaw 1182" };
      const last = { dateWritten: "28 Frostfall 1182" };
      const ambush = await event("Ambush", { ...first, ...known });
      const parley = await event("Parley", { dateWritten: "1190", ...known });
      const character = async (name: string, fields: object = {}) =>
        (
          await call("post", "/entities", {
            type: "CHARACTER",
            name,
            ...fields,
          }).expect(201)
        ).body.slug as string;
      const spy = await character("Orrin", known);
      const mira = await character("Mira", {
        names: [
          // The public knows Mira by this name all along.
          { name: "Wanderer", start: { dateWritten: "1100" } },
          { name: "Captain", start: { eventId: ambush }, end: last },
          { name: "Envoy", start: last, end: { eventId: parley } },
        ],
      });
      const relate = (label: string, period: object) =>
        call("post", "/relationships", {
          sourceEntitySlug: mira,
          targetEntitySlug: spy,
          label,
          targetLabel: label,
          ...period,
        }).expect(201);
      await relate("Pupil of", { start: first, end: last });
      await relate("Ally of", { start: last });
      await save({ publicUntil: { dateValue: 1182.9 } }).expect(200);
      const changes = (change: string) =>
        [
          end("name", "Mira, called Captain", change),
          { ...end("name", "Mira, called Envoy", change), part: "record" },
          {
            ...end("relationship", "Mira, Ally of, Orrin", change),
            part: "record",
          },
          end("relationship", "Mira, Pupil of, Orrin", change),
        ].map((item) => ({ ...item, audience: "players" }));
      const byLabel = (items: { record: { label: string } }[]) =>
        [...items].sort((a, b) => a.record.label.localeCompare(b.record.label));

      const refused = await save({
        timelineCalendar: WITH_LONG_FROSTFALL,
      }).expect(409);
      expect(byLabel(refused.body.review.readers.items)).toEqual(
        byLabel(changes("shown")),
      );

      await accept({ timelineCalendar: WITH_LONG_FROSTFALL });
      const back = await preview({ timelineCalendar: TEST_CALENDAR });
      expect(byLabel(back.readers.items)).toEqual(byLabel(changes("hidden")));
    });

    it("are listed for a player whose own character is the secret", async () => {
      await useMonths();
      const player = await members.join(owner, slug, "PLAYER", "Tomas");
      const create = async (name: string, fields: object) =>
        (
          await call("post", "/entities", {
            type: "CHARACTER",
            name,
            ...fields,
          }).expect(201)
        ).body;
      const orrin = await create("Orrin", { secret: true });
      const mira = await create("Mira", {});
      await prisma.characterAssignment.create({
        data: { projectId, memberId: player.memberId, entityId: orrin.id },
      });
      await call("post", "/relationships", {
        sourceEntitySlug: mira.slug,
        targetEntitySlug: orrin.slug,
        label: "Ally of",
        targetLabel: "Ally of",
        start: { dateWritten: "28 Frostfall 1182" },
      }).expect(201);
      await save({ publicUntil: { dateValue: 1182.9 } }).expect(200);

      const { readers } = await preview({
        timelineCalendar: WITH_LONG_FROSTFALL,
      });

      expect(readers).toEqual({
        total: 1,
        items: [
          {
            ...end("relationship", "Mira, Ally of, Orrin", "shown"),
            part: "record",
            audience: "players",
          },
        ],
      });
    });

    it("are listed for the players alone when the record is a secret they know", async () => {
      await useMonths();
      const secret = {
        secret: true,
        knowledge: { set: [{ audience: "ALL_PLAYERS" }] },
      };
      await event("Secret siege", {
        dateWritten: "1 Thaw 1182",
        endDateWritten: "20 Frostfall 1182",
        ...secret,
      });
      await event("Secret raid", {
        dateWritten: "20 Frostfall 1182",
        ...secret,
      });
      await save({ publicUntil: { dateWritten: "15 Frostfall 1182" } }).expect(
        200,
      );

      const { readers } = await preview({
        timelineCalendar: WITH_SHORT_FROSTFALL,
      });

      const players = { audience: "players" };
      expect(readers).toEqual({
        total: 2,
        items: [
          {
            ...end("event", "Secret raid", "shown"),
            ...players,
            part: "record",
          },
          { ...end("event", "Secret siege", "shown"), ...players },
        ],
      });
    });
  });

  describe("a calendar that someone else has changed since", () => {
    const calendarNow = async () =>
      (await call("get", "/timeline-config").expect(200)).body.timelineCalendar;

    it("is neither reviewed nor replaced", async () => {
      await useMonths();
      const calendarVersion = await versionNow();
      await save({ timelineCalendar: WITH_RAINMOON }).expect(200);
      const stale = {
        timelineCalendar: {
          ...TEST_CALENDAR,
          nextId: 11,
          parts: [
            ...TEST_CALENDAR.parts,
            { ...THAW, id: "m10", name: "Longnight" },
          ],
        },
        calendarVersion,
      };

      const refused = await Promise.all([
        call("post", "/timeline-config/calendar-preview", stale),
        call("put", "/timeline-config", stale),
        call("put", "/timeline-config", {
          timelineCalendar: null,
          calendarVersion,
        }),
      ]);

      expect(refused.map(({ status, body }) => [status, body.error])).toEqual(
        refused.map(() => [409, "calendar_changed"]),
      );
      expect(await calendarNow()).toEqual(WITH_RAINMOON);
    });

    it("is not replaced by a first calendar", async () => {
      await save({ timelineMode: "custom" }).expect(200);
      const calendarVersion = await versionNow();
      await save({ timelineCalendar: TEST_CALENDAR }).expect(200);

      const refused = await call("put", "/timeline-config", {
        timelineCalendar: STANDARD_CALENDAR,
        calendarVersion,
      }).expect(409);

      expect(refused.body.error).toBe("calendar_changed");
      expect(await calendarNow()).toEqual(TEST_CALENDAR);
    });

    it("can't be replaced or removed without saying which one was read", async () => {
      await useMonths();

      for (const timelineCalendar of [WITH_RAINMOON, null]) {
        await call("put", "/timeline-config", { timelineCalendar }).expect(400);
      }

      expect(await calendarNow()).toEqual(TEST_CALENDAR);
    });

    it("keeps the first of two that were saved at once", async () => {
      await useMonths();
      const calendarVersion = await versionNow();

      const saves = await Promise.all(
        [WITH_RAINMOON, WITHOUT_FROSTFALL].map((timelineCalendar) =>
          call("put", "/timeline-config", {
            timelineCalendar,
            calendarVersion,
          }),
        ),
      );

      expect(saves.map(({ status }) => status).sort()).toEqual([200, 409]);
      const saved = saves.find(({ status }) => status === 200)!;
      const refused = saves.find(({ status }) => status === 409)!;
      expect(refused.body.error).toBe("calendar_changed");
      expect(await calendarNow()).toEqual(saved.body.timelineCalendar);
    });
  });

  it("shows the numbers that will count as years when a world gets its first months", async () => {
    await save({ timelineMode: "custom" }).expect(200);
    await event("Landing", { date: "412", dateValue: 412 });

    const review = await preview({ timelineCalendar: TEST_CALENDAR });

    expect(review).toEqual({
      digest: null,
      dates: NONE,
      endsBeforeStart: NONE,
      overlaps: NONE,
      readers: NONE,
      plainDates: {
        total: 1,
        items: [
          {
            record: {
              kind: "event",
              id: expect.any(String),
              label: "Landing",
            },
            date: "412",
          },
        ],
      },
    });
  });

  describe("a world of the standard calendar", () => {
    beforeEach(async () => {
      await event("Launch", { date: "2040-03-05" });
      await event("March", { dateWritten: "2040-03" });
      await event("Someday", { date: "Someday" });
      await prisma.timelineEvent.create({
        data: {
          projectId,
          name: "With a time",
          date: "2040-03-05T10:30",
          dateValue: 7,
          sortOrder: 9,
        },
      });
    });

    it("gets a calendar of its own with every date on the same day, and undo brings its dates back", async () => {
      const before = await storedDates();

      await save({
        timelineMode: "custom",
        timelineCalendar: STANDARD_CALENDAR,
      }).expect(200);

      const launch = {
        date: "5 March 2040",
        dateValue: 2040.174863,
        dateWritten: "2040/m3/5",
      };
      expect(await storedDates()).toEqual({
        Launch: launch,
        "With a time": launch,
        March: {
          date: "March 2040",
          dateValue: 2040.163934,
          dateWritten: "2040/m3",
        },
        Someday: { date: "Someday", dateValue: null, dateWritten: null },
      });

      await undoNewest();
      expect(await storedDates()).toEqual(before);
    });

    it("undoes a change from before the switch to the same day of the new calendar", async () => {
      const launch = await prisma.timelineEvent.findFirstOrThrow({
        where: { projectId, name: "Launch" },
      });
      await call("patch", `/timeline/${launch.id}`, {
        date: "2041-01-01",
      }).expect(200);
      const { id } = await newestEntry();
      await save({
        timelineMode: "custom",
        timelineCalendar: STANDARD_CALENDAR,
      }).expect(200);

      await call("post", `/history/${id}/undo`).expect(200);

      expect((await storedDates()).Launch).toEqual({
        date: "5 March 2040",
        dateValue: 2040.174863,
        dateWritten: "2040/m3/5",
      });
    });

    it("can't go back to the standard calendar while it has one of its own", async () => {
      await save({
        timelineMode: "custom",
        timelineCalendar: STANDARD_CALENDAR,
      }).expect(200);

      await save({ timelineMode: "standard" }).expect(409);
    });
  });

  it("keeps a custom calendar while an era is too long ago for the standard one, and names the era", async () => {
    await save({ timelineMode: "custom" }).expect(200);
    const era = (
      await call("post", "/timeline/eras", {
        name: "Age of Stone",
        startDate: -300_000,
        endDate: 0,
      }).expect(201)
    ).body;

    const refused = await save({ timelineMode: "standard" }).expect(409);
    expect(refused.body.message).toBe(
      'The era "Age of Stone" doesn\'t fit the standard calendar, whose eras start and end between -200000 and 200000. Change its dates first.',
    );

    await call("patch", `/timeline/eras/${era.slug}`, {
      startDate: -200_000,
    }).expect(200);
    await save({ timelineMode: "standard" }).expect(200);
  });

  it("lets a world of the standard calendar change its settings with an older era that is too long ago", async () => {
    await prisma.era.create({
      data: {
        projectId,
        name: "Age of Stone",
        slug: "age-of-stone",
        startDate: -300_000,
        endDate: 0,
      },
    });

    await save({ timelineMode: "standard", timelineStart: -5000 }).expect(200);
  });

  it("shows numbers without months, and undo brings the months back", async () => {
    await useMonths();
    await event("Siege", { dateWritten: "14 Frostfall 1182" });

    await save({ timelineCalendar: null }).expect(200);
    const withoutMonths = (await storedDates()).Siege;
    await undoNewest();

    expect(withoutMonths).toEqual({
      date: "1182.8 AR",
      dateValue: 1182.83,
      dateWritten: "1182/m3/14",
    });
    expect((await storedDates()).Siege).toEqual({
      date: "14 Frostfall 1182 AR",
      dateValue: 1182.83,
      dateWritten: "1182/m3/14",
    });
  });

  it("leaves an end without a label as it is when an older change is undone", async () => {
    await useMonths();
    const siege = await event("Siege", { dateWritten: "1 Thaw 1182" });
    await prisma.timelineEvent.update({
      where: { id: siege },
      data: {
        endDate: null,
        endDateValue: 1182.83,
        endDateWritten: "1182/m3/14",
      },
    });
    await call("patch", `/timeline/${siege}`, {
      endDateWritten: "1190",
    }).expect(200);
    const { id } = await newestEntry();
    await save({ timelineCalendar: WITH_RAINMOON }).expect(200);

    await call("post", `/history/${id}/undo`).expect(200);

    expect(
      await prisma.timelineEvent.findUnique({
        where: { id: siege },
        select: { endDate: true, endDateValue: true, endDateWritten: true },
      }),
    ).toEqual({
      endDate: null,
      endDateValue: 1182.864,
      endDateWritten: "1182/m3/14",
    });
  });

  it("names the dates that lose a month when the change that added it is undone", async () => {
    await useMonths();
    await save({ timelineCalendar: WITH_RAINMOON }).expect(200);
    const { id } = await newestEntry();
    await event("Flood", { dateWritten: "3 Rainmoon 1182" });

    const undone = await call("post", `/history/${id}/undo`).expect(200);

    expect(undone.body.notices).toEqual([
      'Some dates used days or months that the earlier calendar doesn\'t have: "3 Rainmoon 1182 AR" is now "1182 AR".',
    ]);
    expect((await storedDates()).Flood!.dateWritten).toBe("1182");
  });

  it("lets an Author/GM without admin rights change the calendar and undo it", async () => {
    await useMonths();
    const author = await members.join(owner, slug, "AUTHOR", "Tomas");
    await prisma.worldMember.update({
      where: { id: author.memberId },
      data: { isAdmin: false },
    });

    await save({ timelineCalendar: WITH_RAINMOON }, author).expect(200);
    const { id } = await newestEntry();
    await call("post", `/history/${id}/undo`, undefined, author).expect(200);

    const config = await call("get", "/timeline-config").expect(200);
    expect(config.body.timelineCalendar).toEqual(TEST_CALENDAR);
  });

  it("refuses a player's save and preview", async () => {
    await useMonths();
    const player = await members.join(owner, slug, "PLAYER", "Mira");
    const change = { timelineCalendar: WITH_RAINMOON };

    await save(change, player).expect(403);
    await call(
      "post",
      "/timeline-config/calendar-preview",
      change,
      player,
    ).expect(403);
  });

  it.each([
    [
      "a new month with the id of one that was removed",
      {
        timelineCalendar: {
          ...TEST_CALENDAR,
          parts: [
            ...TEST_CALENDAR.parts,
            { ...HARVEST, id: "m7", name: "Rainmoon" },
          ],
        },
      },
    ],
    ["months without days", { timelineCalendar: { version: 1, parts: [] } }],
    [
      "a move of a month that stays",
      {
        timelineCalendar: WITH_RAINMOON,
        dateChanges: [{ from: "m3", to: "m2" }],
      },
    ],
    [
      "a move to a month that isn't there",
      {
        timelineCalendar: WITHOUT_FROSTFALL,
        dateChanges: [{ from: "m3", to: "m99" }],
      },
    ],
    [
      "date changes that aren't a list",
      { timelineCalendar: WITHOUT_FROSTFALL, dateChanges: "m3" },
    ],
    [
      "a date change that doesn't say where the dates go",
      { timelineCalendar: WITHOUT_FROSTFALL, dateChanges: [{ from: "m3" }] },
    ],
    ["a mode there isn't", { timelineMode: "lunar" }],
    ["a label that is a number", { timelineLabelSuffix: 5 }],
    ["an end that is a text", { timelineEnd: "1200" }],
    [
      "a cutoff with its number as text",
      { publicUntil: { dateValue: "1182" } },
    ],
    ["a map range without an end", { mapRange: { start: 1100 } }],
  ])("refuses %s", async (_what, settings) => {
    await useMonths();

    await save(settings).expect(400);

    const config = await call("get", "/timeline-config").expect(200);
    expect(config.body.timelineCalendar).toEqual(TEST_CALENDAR);
  });

  it("makes a date saved meanwhile wait, and places it in the new calendar", async () => {
    await useMonths();
    const change = await heldTransaction(prisma, async (tx) => {
      await lockCalendar(tx, projectId, "alone");
      await tx.project.update({
        where: { id: projectId },
        data: { timelineCalendar: WITH_RAINMOON as object },
      });
    });

    const attempts = vi.spyOn(prisma, "$transaction");
    const saving = event("Siege", { dateWritten: "14 Frostfall 1182" });
    let isSaved = false;
    const saved = saving.then(() => (isSaved = true));
    await vi.waitFor(
      () =>
        expect(attempts.mock.settledResults).toContainEqual({
          type: "rejected",
          value: new WorldBusy(projectId),
        }),
      { timeout: 10_000 },
    );
    expect(isSaved).toBe(false);
    await change.commit();
    await saved;

    expect((await storedDates()).Siege!.dateValue).toBe(1182.864);
  });

  it("previews a calendar while others are writing", async () => {
    await useMonths();
    await event("Siege", { dateWritten: "14 Frostfall 1182" });
    const writing = await heldTransaction(prisma, (tx) =>
      lockCalendar(tx, projectId, "shared"),
    );

    const review = await preview({ timelineCalendar: WITH_SHORT_FROSTFALL });
    await writing.commit();

    expect(review.dates.items).toMatchObject([
      { before: "14 Frostfall 1182 AR", after: "Frostfall 1182 AR" },
    ]);
  });

  it("shows the public the dates as the new calendar writes them", async () => {
    await useMonths();
    await event("Siege", { dateWritten: "14 Frostfall 1182" });
    await accept({ timelineCalendar: WITH_SHORT_FROSTFALL });

    const res = await request(app.getHttpServer())
      .get(`/v1/worlds/${slug}/timeline`)
      .expect(200);

    expect(res.body).toMatchObject([
      { name: "Siege", date: "Frostfall 1182 AR", dateWritten: "1182/m3" },
    ]);
  });
});
