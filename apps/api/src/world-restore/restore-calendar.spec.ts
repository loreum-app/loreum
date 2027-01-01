import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import type { RestoreRecord, WorldRestore } from "@loreum/types";
import type { WorldCalendar } from "@loreum/references";
import request from "supertest";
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
import { omit } from "../common/utils/omit";
import { RESTORE_LIMITS } from "../audit/world-moments";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { allowIncompleteEntries, differences } from "../test/history-coverage";
import { TEST_CALENDAR } from "../test/invented-calendar";
import { questWorld, type QuestWorld } from "../test/quest-world";
import { storedWorlds } from "../test/random-changes";
import { latestChange, restoresOf } from "../test/restores";

/*
 * A year of TEST_CALENDAR has 100 days: Thaw has 40, Harvest 30, and Frostfall
 * 30. With the longer Thaw it has 125.
 */
const [THAW, ...LATER] = TEST_CALENDAR.parts as [
  WorldCalendar["parts"][number],
  ...WorldCalendar["parts"],
];
const LONG_THAW: WorldCalendar = {
  ...TEST_CALENDAR,
  parts: [{ ...THAW, days: 65 }, ...LATER],
};
const SIEGE = { dateWritten: "14 Frostfall 1182" };

describe("Restoring a world's calendar (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let world: QuestWorld;
  const { previewBefore, confirm, restoreBefore, settled } = restoresOf(
    (...request) => world.call(...request),
  );

  beforeAll(async () => {
    for (const flag of [
      "COLLABORATION_ENABLED",
      "SECRET_SECTIONS_ENABLED",
      "WORLD_RESTORE_ENABLED",
    ]) {
      vi.stubEnv(flag, "true");
    }
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await cleanDatabase(prisma);
    await app.close();
  });

  const records = RESTORE_LIMITS.records;
  afterEach(() => {
    RESTORE_LIMITS.records = records;
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    world = await questWorld(app, prisma, module);
    await save("put", "/timeline-config", {
      timelineMode: "custom",
      timelineLabelSuffix: " AR",
    });
    await useCalendar(TEST_CALENDAR);
  });

  /** Makes a change and returns its history entry. */
  async function save(
    method: "post" | "patch" | "put" | "delete",
    path: string,
    body?: object,
  ): Promise<string> {
    const res = await world.call(method, path, body);
    if (res.status >= 300) {
      throw new Error(`${path}: ${res.status} ${res.text}`);
    }
    return latestChange(prisma, world.projectId);
  }
  const versionNow = async (): Promise<string> =>
    (await world.call("get", "/timeline-config").expect(200)).body
      .calendarVersion;
  /** Saves a calendar, and accepts what its review lists. */
  async function useCalendar(timelineCalendar: WorldCalendar | null) {
    const settings = { timelineCalendar, calendarVersion: await versionNow() };
    const { body } = await world
      .call("post", "/timeline-config/calendar-preview", settings)
      .expect(200);
    return save("put", "/timeline-config", {
      ...settings,
      ...(body.digest && { acceptedPreview: body.digest }),
    });
  }
  const calendarNow = async () =>
    (
      await prisma.project.findUniqueOrThrow({
        where: { id: world.projectId },
      })
    ).timelineCalendar;

  const eventNamed = (name: string) =>
    prisma.timelineEvent.findFirstOrThrow({ where: { name } });
  /** The start of the grant that the test made. */
  const grantStart = () =>
    prisma.knowledgeGrant.findFirstOrThrow({
      select: { fromDate: true, fromDateValue: true, fromDateWritten: true },
    });

  /** Confirms a restore with this answer to every question about words. */
  const answer = async (restore: WorldRestore, choice: "keep" | "restore") => {
    const texts = Object.fromEntries(
      restore.preview!.exposures.map(({ key }) => [key, choice]),
    );
    const { body } = await world
      .call("patch", `/restores/${restore.id}`, { texts })
      .expect(200);
    return confirm(await settled(body.id as string));
  };
  it("places every date again without counting or listing the records that have one", async () => {
    for (const name of ["Siege", "Truce", "Flood"]) {
      await save("post", "/timeline", { name, ...SIEGE });
    }
    await world.entity("CHARACTER", "Mira", {
      names: [{ name: "The Diver", start: SIEGE }],
      statuses: [
        { status: "Wounded", eventId: (await eventNamed("Flood")).id },
      ],
    });
    // Its date becomes the status change's own.
    await save("delete", `/timeline/${(await eventNamed("Flood")).id}`);
    const complete = await storedWorlds(prisma);
    const from = await useCalendar(LONG_THAW);
    const afterwards = await storedWorlds(prisma);
    RESTORE_LIMITS.records = 1;

    const preview = await previewBefore(from);
    const { body: listed } = await world
      .call("get", `/restores/${preview.id}/records`)
      .expect(200);
    expect(
      listed.records.map(({ record }: RestoreRecord) => record.kind),
    ).toEqual(["project"]);
    await confirm(preview);
    expect(differences(complete, await storedWorlds(prisma))).toEqual([]);

    await restoreBefore(await latestChange(prisma, world.projectId));
    expect(differences(afterwards, await storedWorlds(prisma))).toEqual([]);
  });

  it("places the dates of a record again that was also changed otherwise", async () => {
    await world.entity("CHARACTER", "Mira", {
      names: [{ name: "The Diver", start: SIEGE }],
    });
    const complete = await storedWorlds(prisma);
    const from = await useCalendar(LONG_THAW);
    await save("patch", "/entities/mira", { summary: "Dives." });
    const afterwards = await storedWorlds(prisma);

    const preview = await previewBefore(from);
    const { body: listed } = await world
      .call("get", `/restores/${preview.id}/records?q=Mira`)
      .expect(200);
    expect(
      listed.records.map(({ changes }: RestoreRecord) =>
        changes.map(({ field }) => field),
      ),
    ).toEqual([["summary"]]);
    await confirm(preview);
    expect(differences(complete, await storedWorlds(prisma))).toEqual([]);

    await restoreBefore(await latestChange(prisma, world.projectId));
    expect(differences(afterwards, await storedWorlds(prisma))).toEqual([]);
  });

  it("keeps who knows what and the story cutoff, at the same dates of the restored calendar", async () => {
    await world.entity("CHARACTER", "Mira", { secret: true });
    const from = await useCalendar(LONG_THAW);
    await save("patch", "/entities/mira", {
      knowledge: { set: [{ audience: "ALL_PLAYERS", from: SIEGE }] },
    });
    await save("put", "/timeline-config", { publicUntil: SIEGE });

    await restoreBefore(from);

    expect(await grantStart()).toEqual({
      fromDate: "14 Frostfall 1182 AR",
      fromDateValue: 1182.83,
      fromDateWritten: "1182/m3/14",
    });
    expect(
      await prisma.project.findUniqueOrThrow({
        where: { id: world.projectId },
        select: {
          publicUntilDate: true,
          publicUntilValue: true,
          publicUntilWritten: true,
        },
      }),
    ).toEqual({
      publicUntilDate: null,
      publicUntilValue: 1182.83,
      publicUntilWritten: "1182/m3/14",
    });
  });

  it("labels the dates it keeps by their number when the restored calendar has no months", async () => {
    await world.entity("CHARACTER", "Mira", { secret: true });
    await useCalendar(null);
    const from = await useCalendar(TEST_CALENDAR);
    await save("patch", "/entities/mira", {
      knowledge: { set: [{ audience: "ALL_PLAYERS", from: SIEGE }] },
    });

    await restoreBefore(from);

    expect(await grantStart()).toMatchObject({
      fromDate: "1182.8 AR",
      fromDateValue: 1182.83,
    });
  });

  describe("with a story cutoff in another calendar of the world's own", () => {
    const RIME: WorldCalendar["parts"][number] = {
      ...THAW,
      id: "m20",
      name: "Rime",
      days: 20,
    };
    const publish = async (publicUntil: object) => {
      await save("patch", "", { visibility: "PUBLIC" });
      await save("put", "/timeline-config", { publicUntil });
    };
    /** The events that visitors of the wiki can read. */
    const readable = async (): Promise<string[]> => {
      const { body } = await request(app.getHttpServer())
        .get(`/v1/worlds/${world.slug}/timeline`)
        .expect(200);
      return (body as { name: string }[]).map(({ name }) => name).sort();
    };

    it.each([
      {
        change: "a shorter first month",
        event: { dateValue: 1182.85 },
        now: TEST_CALENDAR,
        then: LONG_THAW,
        cutoff: SIEGE,
      },
      {
        change: "a first month that the restored one doesn't have",
        event: { dateWritten: "1 Thaw 1182" },
        now: {
          ...TEST_CALENDAR,
          nextId: 21,
          parts: [RIME, ...TEST_CALENDAR.parts],
        },
        then: TEST_CALENDAR,
        cutoff: { dateWritten: "10 Rime 1182" },
      },
    ])(
      "asks again before readers can read an event that the cutoff of a calendar with $change hides",
      async ({ event, now, then, cutoff }) => {
        await useCalendar(then);
        await save("post", "/timeline", { name: "Landing", ...event });
        await save("post", "/timeline", { name: "Feast", dateValue: 900 });
        const from = await useCalendar(now);
        await publish(cutoff);
        expect(await readable()).toEqual(["Feast"]);

        const asked = await confirm(await previewBefore(from));

        expect(asked).toMatchObject({ status: "ready" });
        expect(asked.message).toMatch(/^Readers could also read/);
        expect(await calendarNow()).toEqual(now);
        expect(await readable()).toEqual(["Feast"]);

        expect(await confirm(asked)).toMatchObject({ status: "done" });
        expect(await readable()).toEqual(["Feast", "Landing"]);
      },
    );
  });

  it("refuses a calendar from an editor that was opened before the restore", async () => {
    const from = await useCalendar(LONG_THAW);
    const calendarVersion = await versionNow();

    await restoreBefore(from);

    const refused = await world
      .call("put", "/timeline-config", {
        timelineCalendar: LONG_THAW,
        calendarVersion,
      })
      .expect(409);
    expect(refused.body.error).toBe("calendar_changed");
    expect(await calendarNow()).toEqual(TEST_CALENDAR);
  });

  it.each([
    ["leaves a world with a story cutoff open", "keep", "PUBLIC"],
    ["makes a world with a story cutoff private", "restore", "PRIVATE"],
  ] as const)(
    "%s when the author answers %s about a month of an earlier calendar of another kind",
    async (_, choice, visibility) => {
      const from = await useCalendar(null);
      await save("put", "/timeline-config", { timelineMode: "standard" });
      await world.entity("CHARACTER", "Harvest", { secret: true });
      await save("patch", "", { visibility: "PUBLIC" });
      await save("put", "/timeline-config", {
        publicUntil: { date: "2020-01-01" },
      });

      await answer(await previewBefore(from), choice);

      expect(
        await prisma.project.findUniqueOrThrow({
          where: { id: world.projectId },
          select: { visibility: true },
        }),
      ).toEqual({ visibility });
    },
  );

  describe("when the earlier calendar names what is secret now", () => {
    const renamed: WorldCalendar = {
      ...LONG_THAW,
      parts: [LONG_THAW.parts[0]!, { ...LATER[0]!, name: "Sowing" }, LATER[1]!],
    };
    let from: string;

    beforeEach(async () => {
      await save("post", "/timeline", { name: "Siege", ...SIEGE });
      from = await useCalendar(renamed);
      await world.entity("CHARACTER", "Harvest", { secret: true });
      await save("patch", `/timeline/${(await siege()).id}`, {
        dateWritten: "1183",
      });
    });
    const siege = () => eventNamed("Siege");

    it("asks, and keeps today's calendar with the earlier dates placed by it", async () => {
      const preview = await previewBefore(from);
      expect(
        preview.preview!.exposures.map(({ record, passages }) => ({
          kind: record.kind,
          passages,
        })),
      ).toEqual([{ kind: "project", passages: ["Harvest"] }]);

      await answer(preview, "keep");

      expect(await calendarNow()).toEqual(renamed);
      expect(await siege()).toMatchObject({
        date: "14 Frostfall 1182 AR",
        dateValue: 1182.864,
        dateWritten: "1182/m3/14",
      });
    });

    it("brings the earlier calendar back when the author chooses it", async () => {
      await answer(await previewBefore(from), "restore");

      expect(await calendarNow()).toEqual(TEST_CALENDAR);
      expect(await siege()).toMatchObject({
        dateValue: 1182.83,
        dateWritten: "1182/m3/14",
      });
    });
  });

  describe("with history of the releases before", () => {
    beforeEach(() => allowIncompleteEntries());

    const NEWER_COLUMNS = [
      "family",
      "timelineCalendar",
      "publicUntilWritten",
      "playersNowWritten",
      "startWritten",
      "endWritten",
      "dateWritten",
      "endDateWritten",
      "startDateWritten",
      "fromDateWritten",
    ];
    const without = (value: unknown): unknown =>
      Array.isArray(value)
        ? value.filter((item) => !NEWER_COLUMNS.includes(item)).map(without)
        : value && typeof value === "object"
          ? Object.fromEntries(
              Object.entries(value)
                .filter(([key]) => !NEWER_COLUMNS.includes(key))
                .map(([key, inner]) => [key, without(inner)]),
            )
          : value;

    /** Leaves the world's entries as a release with this version records them. */
    async function recordedBy(rowsVersion: 1 | 2) {
      const entries = await prisma.ledgerEntry.findMany({
        where: { projectId: world.projectId },
        omit: { replacedRows: false },
      });
      for (const entry of entries) {
        const { id, beforeData, afterData, restoreData, replacedRows } = entry;
        const parts = replacedRows as { left?: unknown } | null;
        const rest = omit(parts ?? {}, "left");
        const data = (value: unknown) =>
          (rowsVersion === 1 ? without(value) : value) as object;
        await prisma.ledgerEntry.update({
          where: { id },
          data: {
            rowsVersion,
            ...(beforeData && { beforeData: data(beforeData) }),
            ...(afterData && { afterData: data(afterData) }),
            ...(restoreData && { restoreData: data(restoreData) }),
            ...(parts && { replacedRows: data(rest) }),
          },
        });
      }
    }

    const landing = () => eventNamed("Landing");

    it("restores what the release without months and families recorded", async () => {
      await save("post", "/timeline", { name: "Landing", dateValue: 412 });
      await world.entity("CHARACTER", "Mira");
      await world.entity("CHARACTER", "Kael");
      await useCalendar(null);
      await save("post", "/relationships", {
        sourceEntitySlug: "mira",
        targetEntitySlug: "kael",
        label: "sister",
        targetLabel: "brother",
      });
      const complete = await storedWorlds(prisma);
      const from = await save("delete", "/entities/mira");
      await save("delete", `/timeline/${(await landing()).id}`);
      await recordedBy(1);
      await useCalendar(TEST_CALENDAR);

      await restoreBefore(from);

      expect(differences(complete, await storedWorlds(prisma))).toEqual([]);
    });

    it("leaves out a name's written date from after the name was brought back", async () => {
      const start = { dateValue: 1182.83 };
      await world.entity("CHARACTER", "Mira", {
        names: [{ name: "The Diver", start }],
      });
      const from = await save("patch", "/entities/mira", { names: [] });
      await recordedBy(1);
      await save("post", `/history/${from}/undo`);
      const { id, name } = await prisma.entityName.findFirstOrThrow();
      await save("patch", "/entities/mira", {
        names: [{ id, name, start: SIEGE }],
      });

      await restoreBefore(from);

      expect(
        await prisma.entityName.findMany({
          select: { id: true, startDateValue: true, startDateWritten: true },
        }),
      ).toEqual([{ id, startDateValue: 1182.83, startDateWritten: null }]);
    });

    it("restores what the release with months and families recorded", async () => {
      await save("post", "/timeline", { name: "Landing", ...SIEGE });
      await world.entity("CHARACTER", "Mira");
      await world.entity("CHARACTER", "Kael");
      await save("post", "/relationships", {
        sourceEntitySlug: "mira",
        targetEntitySlug: "kael",
        label: "sister",
        targetLabel: "brother",
        family: "sibling",
        start: SIEGE,
      });
      const complete = await storedWorlds(prisma);
      const from = await save("delete", "/entities/mira");
      await useCalendar(LONG_THAW);
      await save("delete", `/timeline/${(await landing()).id}`);
      await recordedBy(2);

      await restoreBefore(from);

      expect(differences(complete, await storedWorlds(prisma))).toEqual([]);
    });

    it("leaves out a date's written form that doesn't belong to its earlier number", async () => {
      await save("post", "/timeline", { name: "Landing", ...SIEGE });
      const from = await save("patch", `/timeline/${(await landing()).id}`, {
        dateValue: 1190,
      });
      await save("patch", `/timeline/${(await landing()).id}`, {
        dateWritten: "1 Harvest 1191",
      });
      await recordedBy(1);

      await restoreBefore(from);

      expect(await landing()).toMatchObject({
        dateValue: 1182.83,
        dateWritten: null,
      });
    });
  });
});
