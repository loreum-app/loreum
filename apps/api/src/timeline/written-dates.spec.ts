import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import request from "supertest";
import { strFromU8, unzipSync } from "fflate";
import type { WorldCalendar } from "@loreum/references";
import type { EntityName, FamilyPerson, WorldBible } from "@loreum/types";
import { Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { TEST_CALENDAR } from "../test/invented-calendar";
import {
  worldMembersFixture,
  type Member,
  type Session,
} from "../test/world-members";

/*
 * Dates written with a world's own months. In TEST_CALENDAR a year has 100
 * days, so 14 Frostfall 1182 is 1182.83.
 */

describe("Dates written in a world's own calendar (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let members: ReturnType<typeof worldMembersFixture>;
  let owner: Session;
  let slug: string;
  let projectId: string;

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    process.env.SECRET_SECTIONS_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    delete process.env.COLLABORATION_ENABLED;
    delete process.env.SECRET_SECTIONS_ENABLED;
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
    await useCalendar(TEST_CALENDAR);
  });

  const useCalendar = (timelineCalendar: WorldCalendar) =>
    prisma.project.update({
      where: { id: projectId },
      data: {
        timelineMode: "custom",
        timelineLabelSuffix: " AR",
        timelineBeforeZeroSuffix: " BR",
        timelineCalendar: timelineCalendar as object,
      },
    });

  const useStandardCalendar = () =>
    prisma.project.update({
      where: { id: projectId },
      data: {
        timelineMode: "standard",
        timelineCalendar: Prisma.DbNull,
      },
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

  const event = async (name: string, fields: object) =>
    (await call("post", "/timeline", { name, ...fields }).expect(201)).body;

  const dateOf = (body: Record<string, unknown>) => ({
    date: body.date,
    dateValue: body.dateValue,
    dateWritten: body.dateWritten,
  });

  const undoLatest = async () => {
    const history = await call("get", "/history").expect(200);
    await call("post", `/history/${history.body.entries[0].id}/undo`).expect(
      200,
    );
  };

  const names = (body: { name: string }[]) =>
    body.map(({ name }) => name).sort();

  describe("an event's date", () => {
    it("keeps a day, a month, a season, and a year as exact as they were written", async () => {
      const saved = [
        await event("Day", { dateWritten: "14 Frostfall 1182" }),
        await event("Month", { dateWritten: "Frostfall 1182" }),
        await event("Season", { dateWritten: "Winter 1182" }),
        await event("Year", { dateWritten: "1182" }),
        await event("Stored form", { dateWritten: "-19/m2/5" }),
      ];

      const expected = [
        {
          date: "14 Frostfall 1182 AR",
          dateValue: 1182.83,
          dateWritten: "1182/m3/14",
        },
        {
          date: "Frostfall 1182 AR",
          dateValue: 1182.7,
          dateWritten: "1182/m3",
        },
        { date: "Winter 1182 AR", dateValue: 1182.7, dateWritten: "1182/s5" },
        { date: "1182 AR", dateValue: 1182, dateWritten: "1182" },
        {
          date: "5 Harvest 19 BR",
          dateValue: -18.56,
          dateWritten: "-19/m2/5",
        },
      ];
      expect(saved.map(dateOf)).toEqual(expected);
      const read = await Promise.all(
        saved.map(({ id }) => call("get", `/timeline/${id}`).expect(200)),
      );
      expect(read.map(({ body }) => dateOf(body))).toEqual(expected);
    });

    it("reads `date` as text when a client sends no number", async () => {
      expect(dateOf(await event("Month", { date: "Frostfall 1182" }))).toEqual({
        date: "Frostfall 1182 AR",
        dateValue: 1182.7,
        dateWritten: "1182/m3",
      });
    });

    it("names the world's months when it can't read a date", async () => {
      const refused = await call("post", "/timeline", {
        name: "Muddle",
        dateWritten: "14 Rainmoon 1182",
      }).expect(400);
      expect(refused.body.message).toBe(
        'The event\'s date can\'t be read as a date of this world. Write it as "14 Thaw 1182", "Thaw 1182", or "1182". Its months are Thaw, Harvest, Frostfall.',
      );
    });

    it("stays a month when a client that knows only numbers sends the event back", async () => {
      const { id, date, dateValue } = await event("Month", {
        dateWritten: "Frostfall 1182",
      });

      const sentBack = await call("patch", `/timeline/${id}`, {
        name: "Renamed",
        date,
        dateValue,
      }).expect(200);
      const moved = await call("patch", `/timeline/${id}`, {
        date,
        dateValue: 1183,
      }).expect(200);

      expect(dateOf(sentBack.body)).toEqual({
        date: "Frostfall 1182 AR",
        dateValue: 1182.7,
        dateWritten: "1182/m3",
      });
      expect(dateOf(moved.body)).toEqual({
        date: "1183 AR",
        dateValue: 1183,
        dateWritten: null,
      });
    });

    it("is a plain number after an older release moved it without its text", async () => {
      const { id } = await event("Month", { dateWritten: "Frostfall 1182" });
      await prisma.timelineEvent.update({
        where: { id },
        data: { dateValue: 1190, date: "1190 AR" },
      });

      const read = await call("get", `/timeline/${id}`).expect(200);

      expect(dateOf(read.body)).toEqual({
        date: "1190 AR",
        dateValue: 1190,
        dateWritten: null,
      });
    });

    it("can be a month or a year in a standard calendar", async () => {
      await useStandardCalendar();

      const saved = [
        await event("Month", { dateWritten: "March 2040" }),
        await event("Year", { dateWritten: "2040" }),
        await event("Day", { dateWritten: "2040-03-05" }),
      ];

      expect(saved.map(dateOf)).toEqual([
        { date: "2040-03-01", dateValue: null, dateWritten: "2040-03" },
        { date: "2040-01-01", dateValue: null, dateWritten: "2040" },
        { date: "2040-03-05", dateValue: null, dateWritten: null },
      ]);
    });
  });

  it("names no day in the entity, lore, plot point, and search results of an event known to the month", async () => {
    await useStandardCalendar();
    const mira = (
      await call("post", "/entities", {
        type: "CHARACTER",
        name: "Mira",
      }).expect(201)
    ).body.slug;
    const { id: timelineEventId } = await event("Launch", {
      dateWritten: "March 2040",
      entitySlugs: [mira],
    });
    const lore = await call("post", "/lore", {
      title: "The launch",
      content: "How it began.",
      timelineEventId,
    }).expect(201);
    const plotline = await call("post", "/storyboard/plotlines", {
      name: "Departure",
    }).expect(201);
    await call("post", `/storyboard/plotlines/${plotline.body.slug}/points`, {
      title: "Lift-off",
      sequenceNumber: 1,
      timelineEventId,
    }).expect(201);

    const wiki = `/v1/worlds/${slug}`;
    const read = async (path: string) =>
      (await request(app.getHttpServer()).get(path).expect(200)).body;
    const outline = await call(
      "get",
      `/storyboard/plotlines/${plotline.body.slug}`,
    ).expect(200);
    const entity = await call("get", `/entities/${mira}`).expect(200);
    const search = await call("get", "/search?q=Launch&types=timeline").expect(
      200,
    );
    const publicPlotline = await read(
      `${wiki}/plotlines/${plotline.body.slug}`,
    );

    const reference = { id: timelineEventId, name: "Launch", date: "2040-03" };
    expect(lore.body.timelineEvent).toEqual(reference);
    expect(outline.body.plotPoints[0].timelineEvent).toEqual(reference);
    expect(publicPlotline.plotPoints[0].timelineEvent).toEqual(reference);
    expect(entity.body.timelineEventEntities[0].timelineEvent).toEqual({
      ...reference,
      significance: "moderate",
    });
    expect(JSON.stringify(search.body)).toContain("2040-03 · moderate");
  });

  describe("the story cutoff", () => {
    const publicEvents = async () => {
      const res = await request(app.getHttpServer())
        .get(`/v1/worlds/${slug}/timeline`)
        .expect(200);
      return names(res.body);
    };

    beforeEach(async () => {
      for (const written of [
        "1181",
        "1182",
        "Harvest 1182",
        "Frostfall 1182",
        "Winter 1182",
        "14 Frostfall 1182",
        "15 Frostfall 1182",
      ]) {
        await event(written, { dateWritten: written });
      }
      await event("Plain 1182", { dateValue: 1182 });
      await event("Plain 1182.9", { dateValue: 1182.9 });
    });

    it("hides a written month, season, or year that may be after it", async () => {
      await call("put", "/timeline-config", {
        publicUntil: { dateWritten: "14 Frostfall 1182" },
      }).expect(200);

      expect(await publicEvents()).toEqual([
        "1181",
        "14 Frostfall 1182",
        "Harvest 1182",
        "Plain 1182",
      ]);
    });

    it("includes the whole of a year it is written as", async () => {
      await call("put", "/timeline-config", {
        publicUntil: { dateWritten: "1182" },
      }).expect(200);

      // Winter 1182 runs into 1183.
      expect(await publicEvents()).toEqual([
        "1181",
        "1182",
        "14 Frostfall 1182",
        "15 Frostfall 1182",
        "Frostfall 1182",
        "Harvest 1182",
        "Plain 1182",
      ]);
    });

    it("compares numbers when it is a plain number", async () => {
      await call("put", "/timeline-config", {
        publicUntil: { dateValue: 1182.83 },
      }).expect(200);

      expect(await publicEvents()).toEqual([
        "1181",
        "1182",
        "14 Frostfall 1182",
        "Frostfall 1182",
        "Harvest 1182",
        "Plain 1182",
        "Winter 1182",
      ]);
    });
  });

  it("doesn't tell the public or a player when something ends after the cutoff", async () => {
    const lasts = { dateWritten: "1181" };
    const ends = { dateWritten: "Frostfall 1190" };
    await event("Long war", { ...lasts, endDateWritten: ends.dateWritten });
    await call("post", "/timeline/eras", {
      name: "Age of Salt",
      startWritten: lasts.dateWritten,
      endWritten: ends.dateWritten,
    }).expect(201);
    for (const name of ["Orrin", "Guild"]) {
      await call("post", "/entities", {
        type: "CHARACTER",
        name,
        names: [{ name: `${name} the Bold`, start: lasts, end: ends }],
      }).expect(201);
    }
    await call("post", "/relationships", {
      sourceEntitySlug: "orrin",
      targetEntitySlug: "guild",
      label: "Serves",
      targetLabel: "Served by",
      start: lasts,
      end: ends,
    }).expect(201);
    await call("put", "/timeline-config", {
      publicUntil: { dateWritten: "1182" },
    }).expect(200);
    const player = await members.join(owner, slug, "PLAYER", "Mira");

    const reads = [
      ...["/timeline", "/eras", "/relationships", "/entities"].map((path) =>
        request(app.getHttpServer()).get(`/v1/worlds/${slug}${path}`),
      ),
      ...["/timeline", "/timeline/eras", "/relationships", "/entities"].map(
        (path) => call("get", path, undefined, player),
      ),
      call("get", "/entities/orrin-the-bold", undefined, player),
      call("get", "/history", undefined, player),
      request(app.getHttpServer()).get(
        `/v1/worlds/${slug}/entities/orrin-the-bold`,
      ),
    ];
    const answers = await Promise.all(reads);

    expect(answers.map(({ status }) => status)).toEqual(answers.map(() => 200));
    expect(answers.filter(({ text }) => text.includes("1190"))).toEqual([]);
    // The author reads the end where the others don't.
    const own = await call("get", "/timeline").expect(200);
    expect(own.text).toContain("1190/m3");
  });

  describe("what players know", () => {
    let player: Member;

    beforeEach(async () => {
      player = await members.join(owner, slug, "PLAYER", "Mira");
      await call("patch", "/players-now", {
        dateWritten: "14 Frostfall 1182",
      }).expect(200);
    });

    it("shows a record only when its date can't be after the players' present", async () => {
      for (const from of [
        "1182",
        "Harvest 1182",
        "Frostfall 1182",
        "14 Frostfall 1182",
        "15 Frostfall 1182",
      ]) {
        await event(from, {
          dateWritten: "1100",
          secret: true,
          knowledge: {
            set: [{ audience: "ALL_PLAYERS", from: { dateWritten: from } }],
          },
        });
      }

      const seen = await call("get", "/timeline", undefined, player);

      expect(names(seen.body)).toEqual(["14 Frostfall 1182", "Harvest 1182"]);
    });

    it("shows a secret section only when its date can't be after the players' present", async () => {
      const section = (name: string) => name.padEnd(24, "0");
      const marker = (name: string) =>
        `<!-- loreum:section ${section(name)} -->`;
      await call("post", "/lore", {
        title: "Tides",
        content: `${marker("month")}\n\n${marker("year")}`,
        sections: [
          { id: section("month"), field: "content", body: "Harvest words" },
          { id: section("year"), field: "content", body: "Year words" },
        ],
      }).expect(201);
      const grant = (name: string, dateValue: number, dateWritten: string) => ({
        projectId,
        sectionId: section(name),
        audience: "ALL_PLAYERS" as const,
        fromSet: true,
        fromDate: "written",
        fromDateValue: dateValue,
        fromDateWritten: dateWritten,
      });
      await prisma.knowledgeGrant.createMany({
        data: [grant("month", 1182.4, "1182/m2"), grant("year", 1182, "1182")],
      });

      const read = await call("get", "/lore/tides", undefined, player);

      expect(read.body.content).toContain("Harvest words");
      expect(JSON.stringify(read.body)).not.toContain("Year words");
    });

    it("refuses a players' present given as an event and as a date", async () => {
      const { id } = await event("Siege", { dateWritten: "1182" });
      await call("patch", "/players-now", {
        eventId: id,
        dateWritten: "1182",
      }).expect(400);
    });
  });

  describe("periods", () => {
    const entity = (body: object) => call("post", "/entities", body);
    const named = (start: string, end: string) =>
      entity({
        type: "CHARACTER",
        name: "Mira",
        names: [
          {
            name: "Captain Mira",
            start: { dateWritten: start },
            end: { dateWritten: end },
          },
        ],
      });

    it("accept an end that may be after the start, and refuse one that can't be", async () => {
      await named("Frostfall 1182", "Thaw 1182").expect(400);
      const saved = await named("Frostfall 1182", "1182").expect(201);

      expect(saved.body.names).toMatchObject([
        {
          name: "Captain Mira",
          start: {
            date: "Frostfall 1182 AR",
            dateValue: 1182.7,
            dateWritten: "1182/m3",
          },
          end: { date: "1182 AR", dateValue: 1182, dateWritten: "1182" },
        },
      ]);
    });

    it("keep a month when a change to the name sends no date", async () => {
      const saved = await named("Frostfall 1182", "1184").expect(201);

      const changed = await call("patch", "/entities/mira", {
        namesPatch: {
          update: [{ id: saved.body.names[0].id, name: "Warden Mira" }],
        },
      }).expect(200);

      expect(changed.body.names).toMatchObject([
        {
          name: "Warden Mira",
          start: { dateWritten: "1182/m3" },
          end: { dateWritten: "1184" },
        },
      ]);
    });

    it("let two memberships meet in one written year, and refuse two that must overlap", async () => {
      await entity({ type: "CHARACTER", name: "Mira" }).expect(201);
      await entity({ type: "ORGANIZATION", name: "Guild" }).expect(201);
      const membership = (bounds: object) =>
        call("post", "/relationships", {
          sourceEntitySlug: "mira",
          targetEntitySlug: "guild",
          kind: "membership",
          label: "Member of",
          targetLabel: "Member",
          ...bounds,
        });

      await membership({ end: { dateWritten: "1182" } }).expect(201);
      await membership({ start: { dateWritten: "Harvest 1182" } }).expect(201);
      await membership({ start: { dateWritten: "1190" } }).expect(409);
    });

    it("keep the month of an event that is deleted", async () => {
      const siege = await event("Siege", { dateWritten: "Frostfall 1182" });
      const saved = await entity({
        type: "CHARACTER",
        name: "Mira",
        names: [{ name: "Captain Mira", start: { eventId: siege.id } }],
        statuses: [{ status: "Wounded", eventId: siege.id }],
      }).expect(201);

      await call("delete", `/timeline/${siege.id}`).expect(204);

      const stored = {
        name: await prisma.entityName.findFirstOrThrow({
          where: { entityId: saved.body.id },
          select: { startDateValue: true, startDateWritten: true },
        }),
        status: await prisma.entityStatus.findFirstOrThrow({
          where: { entityId: saved.body.id },
          select: { dateValue: true, dateWritten: true },
        }),
      };
      expect(stored).toEqual({
        name: { startDateValue: 1182.7, startDateWritten: "1182/m3" },
        status: { dateValue: 1182.7, dateWritten: "1182/m3" },
      });
    });
  });

  it("gives an age as approximate when the birthday's month isn't known", async () => {
    const born = await event("Birth", { dateWritten: "1164" });
    const siege = await event("Siege", { dateWritten: "14 Frostfall 1182" });
    await call("post", "/entities", {
      type: "CHARACTER",
      name: "Mira",
      statuses: [{ status: "Born", eventId: born.id }],
    }).expect(201);
    await call("patch", `/timeline/${siege.id}`, {
      entitySlugs: ["mira"],
    }).expect(200);

    const read = await call("get", `/timeline/${siege.id}`).expect(200);

    expect(read.body.entities[0].entity.age).toMatchObject({
      approximate: true,
    });
  });

  describe("the history", () => {
    it("puts a date back where today's calendar has it", async () => {
      const { id } = await event("Siege", { dateWritten: "14 Frostfall 1182" });
      await call("patch", `/timeline/${id}`, { dateWritten: "1185" }).expect(
        200,
      );
      // A year of 125 days, 25 of them new and before Frostfall.
      const [thaw, ...later] = TEST_CALENDAR.parts;
      await useCalendar({
        ...TEST_CALENDAR,
        parts: [{ ...thaw!, name: "Melt", days: 65 }, ...later],
      });

      await undoLatest();

      const read = await call("get", `/timeline/${id}`).expect(200);
      expect(dateOf(read.body)).toEqual({
        date: "14 Frostfall 1182 AR",
        dateValue: 1182.864,
        dateWritten: "1182/m3/14",
      });
    });

    it("brings back a deleted event with its month", async () => {
      const { id } = await event("Siege", { dateWritten: "Frostfall 1182" });
      await call("delete", `/timeline/${id}`).expect(204);

      await undoLatest();

      const read = await call("get", `/timeline/${id}`).expect(200);
      expect(read.body.dateWritten).toBe("1182/m3");
    });

    it("describes a changed date in the world's words", async () => {
      const { id } = await event("Siege", { dateValue: 1182 });
      await call("patch", `/timeline/${id}`, {
        dateWritten: "Frostfall 1182",
      }).expect(200);

      const history = await call("get", "/history").expect(200);
      const { summary, changes } = history.body.entries[0];

      const change = "Changed date from 1182 AR to Frostfall 1182 AR";
      expect({ summary, changes }).toEqual({
        summary: change,
        changes: [
          {
            kind: "value",
            field: "date",
            label: "Date",
            summary: change,
            before: "1182 AR",
            after: "Frostfall 1182 AR",
          },
        ],
      });
    });
  });

  it("moves an era by a month with the events that are exact enough", async () => {
    const era = await call("post", "/timeline/eras", {
      name: "Long Truce",
      startWritten: "Harvest 1182",
      endWritten: "1184",
    }).expect(201);
    expect(era.body).toMatchObject({
      startDate: 1182.4,
      startWritten: "1182/m2",
      endDate: 1184,
      endWritten: "1184",
    });
    const month = await event("Month", {
      dateWritten: "Harvest 1183",
      eraSlug: "long-truce",
    });

    await call("post", "/timeline/eras/long-truce/shift", {
      amount: 1,
      unit: "month",
    }).expect(200);

    const read = await call("get", `/timeline/${month.id}`).expect(200);
    expect(read.body.dateWritten).toBe("1183/m3");
  });

  describe("documents and trees", () => {
    beforeEach(async () => {
      const { id: born } = await event("The storm", {
        dateWritten: "Harvest 1150",
      });
      const { id: died } = await event("The siege", {
        dateWritten: "14 Frostfall 1182",
        endDateWritten: "Thaw 1183",
      });
      for (const [name, statuses] of [
        [
          "Orrin",
          [
            { status: "Born", eventId: born },
            { status: "Deceased", eventId: died },
          ],
        ],
        ["Tam", []],
      ] as const) {
        await call("post", "/entities", {
          type: "CHARACTER",
          name,
          statuses,
          names: [{ name: `${name} the Bold`, end: { dateWritten: "1181" } }],
        }).expect(201);
      }
      await call("post", "/relationships", {
        sourceEntitySlug: "orrin",
        targetEntitySlug: "tam",
        label: "Father of",
        targetLabel: "Son of",
        start: { dateWritten: "Thaw 1175" },
      }).expect(201);
      await call("post", "/timeline/eras", {
        name: "Age of Salt",
        startWritten: "1100",
        endWritten: "Harvest 1190",
      }).expect(201);
    });

    it("say when someone lived in the family tree as exactly as it was written", async () => {
      const tree = await call("get", "/family-tree").expect(200);

      expect(
        tree.body.people.map((one: FamilyPerson) => [
          one.name,
          one.born,
          one.died,
          one.bornAt,
        ]),
      ).toEqual([
        ["Orrin", "Harvest 1150 AR", "14 Frostfall 1182 AR", 1150.4],
        ["Tam", null, null, null],
      ]);
    });

    it("write dates in the world's words in the world bible, in the order they happen", async () => {
      const bible = await call("get", "/world-bible").expect(200);

      const lines = (bible.body as WorldBible).chapters
        .flatMap(({ records }) => records)
        .flatMap(({ name, line }) => (line ? [`${name}: ${line}`] : []));
      expect(lines).toEqual([
        "Orrin: Character",
        "Tam: Character",
        "Age of Salt: 1100 AR to Harvest 1190 AR",
        "The storm: Harvest 1150 AR",
        "The siege: 14 Frostfall 1182 AR to Thaw 1183 AR",
      ]);
    });

    it("write dates in the world's words in the Markdown export", async () => {
      const { body } = await call("get", "/export/markdown")
        .buffer(true)
        .parse((res, done) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("end", () => done(null, Buffer.concat(chunks)));
        })
        .expect(200);
      const archive = unzipSync(body as Buffer);
      const file = (name: string) => strFromU8(archive[name]!);

      expect(file("timeline.md")).toBe(`# Timeline

## Era: Age of Salt

- **Dates:** 1100 AR to Harvest 1190 AR

## The storm

- **Date:** Harvest 1150 AR

## The siege

- **Date:** 14 Frostfall 1182 AR to Thaw 1183 AR

`);
      expect(file("relationships.md")).toContain("from Thaw 1175 AR");
      expect(file("characters/orrin.md")).toContain(
        "- Orrin the Bold (until 1181 AR)",
      );
    });
  });

  describe("a name that a player dates", () => {
    let player: Member;
    let siegeId: string;
    const add = (name: string, period: object) =>
      call(
        "patch",
        "/entities/kael",
        { namesPatch: { add: [{ name, ...period }] } },
        player,
      );

    beforeEach(async () => {
      player = await members.join(owner, slug, "PLAYER", "Mira");
      const kael = await call("post", "/entities", {
        type: "CHARACTER",
        name: "Kael",
      }).expect(201);
      await prisma.characterAssignment.create({
        data: {
          projectId,
          entityId: kael.body.id,
          memberId: player.memberId,
        },
      });
      siegeId = (
        await event("The siege", {
          dateWritten: "Harvest 1182",
          endDateWritten: "1190",
        })
      ).id;
      await call("put", "/timeline-config", {
        publicUntil: { dateWritten: "Frostfall 1182" },
      }).expect(200);
    });

    it("can't start or end after the story cutoff, however the date is sent", async () => {
      for (const start of [
        { dateWritten: "Thaw 1183" },
        { dateWritten: "1183/m1" },
        { date: "Thaw 1183" },
        { dateValue: 1183 },
        // Winter runs into the next year.
        { dateWritten: "Winter 1182" },
      ]) {
        const refused = await add("The Heron", { start }).expect(400);
        expect(refused.body.message).toBe(
          "A name's period can't start or end after the date this world's story is shown up to. Choose an earlier date.",
        );
      }
      await add("The Heron", { start: { dateWritten: "Frostfall 1182" } });
      const kael = await call("get", "/entities/kael").expect(200);
      expect(
        kael.body.names.map((one: EntityName) => [one.name, one.start?.date]),
      ).toEqual([["The Heron", "Frostfall 1182 AR"]]);
    });

    it("ends in the month that an event they read as open starts in", async () => {
      await add("The Warden", { end: { eventId: siegeId } }).expect(200);

      const kael = await call("get", "/entities/kael").expect(200);
      expect(kael.body.names[0].end).toMatchObject({
        eventId: null,
        date: "Harvest 1182 AR",
        dateValue: 1182.4,
        dateWritten: "1182/m2",
      });
    });
  });
});
