import { readFileSync } from "node:fs";
import { join } from "node:path";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { TEST_CALENDAR } from "../test/invented-calendar";
import {
  worldMembersFixture,
  type Member,
  type Session,
} from "../test/world-members";

/*
 * Worlds that count in plain years. What the public, a player, and the
 * author read is compared with fixtures/plain-year-world.json, recorded from
 * the code before calendars could have months. Don't record it again to make
 * a change pass: a difference means that existing worlds show their dates,
 * names, ages, or hidden records differently. What later releases changed on
 * purpose was corrected by hand: players aren't told that a relationship ends
 * after the cutoff, they read an era that does as going on at the cutoff, and
 * they and the public get no "notes" field, which only authors can read. The
 * list of entities leaves out their long texts, and tells authors which
 * records have a description.
 */

type Reads = Record<string, unknown>;

/** Added since the recording; these worlds must not have a value in them. */
const NEW_FIELD =
  /[wW]ritten$|^timelineCalendar$|^approximate$|^(meaning|family|speciesCharacters)$/;
const LEFT_OUT = new Set([
  "createdAt",
  "updatedAt",
  "revision",
  // A digest that covers ids, which differ between runs.
  "shapesVersion",
  // The cutoff's position, added beside `publicUntil`, which gives it in words.
  "publicUntilAt",
  // A digest of the calendar, for the request that replaces it.
  "calendarVersion",
]);

/** A response without what differs between runs: ids by order, no save times. */
function normalized(body: unknown, ids: Map<string, string>): unknown {
  const text = (value: string) =>
    value.replace(
      /\b(?:c[a-z0-9]{24}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\b/g,
      (id) => {
        if (!ids.has(id)) ids.set(id, `id-${ids.size + 1}`);
        return ids.get(id)!;
      },
    );
  const walk = (node: unknown): unknown => {
    if (typeof node === "string") return text(node);
    if (Array.isArray(node)) return node.map(walk);
    if (node === null || typeof node !== "object") return node;
    return Object.fromEntries(
      Object.entries(node)
        .filter(
          ([key, value]) =>
            !LEFT_OUT.has(key) && !(NEW_FIELD.test(key) && value === null),
        )
        .map(([key, value]) => [text(key), walk(value)]),
    );
  };
  return walk(body);
}

/** Eras with the same `sortOrder` come in any order, so they are compared by name. */
const byName = (eras: { name: string }[]) =>
  [...eras].sort((a, b) => (a.name < b.name ? -1 : 1));

describe("Worlds that count in plain years (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let owner: Session;
  let player: Member;
  let slug: string;
  let members: ReturnType<typeof worldMembersFixture>;
  const ids: Record<string, string> = {};

  const post = async (path: string, body: object, status = 201) =>
    (
      await members
        .as(owner, "post", `/v1/projects/${slug}${path}`)
        .send(body)
        .expect(status)
    ).body;

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
    await cleanDatabase(prisma);
    members = worldMembersFixture(app, prisma, module);
    owner = await members.signIn("Author");
    const project = await members
      .as(owner, "post", "/v1/projects")
      .send({ name: "Saltmere", visibility: "PUBLIC" })
      .expect(201);
    slug = project.body.slug;
    player = await members.join(owner, slug, "PLAYER", "Mira");
    await members
      .as(owner, "put", `/v1/projects/${slug}/timeline-config`)
      .send({
        timelineMode: "custom",
        timelineStart: -500,
        timelineEnd: 1300,
        timelineLabelSuffix: " AR",
        timelineBeforeZeroSuffix: " BR",
        timelineZeroSide: "after",
      })
      .expect(200);

    const era = (name: string, startDate: number, endDate: number) =>
      post("/timeline/eras", { name, startDate, endDate });
    await era("Before the Reckoning", -500, 0);
    await era("The Reckoning", 0, 1182.5);
    await era("The Long Truce", 1182.5, 1250);

    const grant = (date: string | null) => ({
      secret: true,
      knowledge: {
        set: [
          { audience: "ALL_PLAYERS", from: date === null ? null : { date } },
        ],
      },
    });
    const event = async (
      name: string,
      dateValue: number | undefined,
      more: object = {},
    ) => {
      const saved = await post("/timeline", {
        name,
        date: dateValue === undefined ? "Long ago" : `written ${dateValue}`,
        dateValue,
        sortOrder: 1,
        ...more,
      });
      ids[name] = saved.id;
    };
    await event("First Songs", undefined);
    await event("Drowning", -19);
    await event("Last Day Before", -0.01);
    await event("Founding", 0);
    await event("Mira's Birth", 1164);
    await event("Siege", 1182);
    await event("Muster", 1182.456164);
    await event("Truce", 1182.5);
    await event("Edge of the Story", 1182.857534);
    await event("Ashfall", 1182.9);
    await event("Next Year", 1183);
    await event("Hunger", 1181, { endDate: "x", endDateValue: 1183.25 });
    await event("Known Raid", 1175, grant("1182"));
    await event("Raid Learned Later", 1176, grant("1182.5"));
    await event("Unshared Raid", 1177, { secret: true });
    await event("Always Known Raid", 1178, grant(null));

    const entity = async (body: object) => {
      const saved = await post("/entities", body);
      ids[saved.slug] = saved.id;
    };
    await entity({
      type: "CHARACTER",
      name: "Mira",
      names: [
        {
          name: "Captain Mira",
          start: { dateValue: 1180 },
          end: { eventId: ids.Muster },
        },
        { name: "Warden Mira", start: { eventId: ids.Muster } },
        { name: "Queen Mira", start: { dateValue: 1183 } },
      ],
      statuses: [
        { status: "Born", eventId: ids["Mira's Birth"] },
        { status: "Wounded", eventId: ids.Siege },
        { status: "Deceased", eventId: ids["Next Year"] },
      ],
    });
    await entity({
      type: "CHARACTER",
      name: "Orrin",
      names: [
        {
          name: "Old Orrin",
          start: { dateValue: -0.5 },
          end: { dateValue: 1182.5 },
        },
        { name: "The Hooded One", secret: true, start: { dateValue: 1182 } },
      ],
      statuses: [
        { status: "Born", eventId: ids.Drowning },
        { status: "Deceased", eventId: ids.Truce },
      ],
    });
    await entity({
      type: "CHARACTER",
      name: "Later Child",
      statuses: [{ status: "Born", eventId: ids.Ashfall }],
    });
    await entity({
      type: "CHARACTER",
      name: "Hidden Heir",
      ...grant("1182.4"),
    });
    await entity({
      type: "CHARACTER",
      name: "Unmet Heir",
      ...grant("1182.856"),
    });
    await entity({ type: "ORGANIZATION", name: "Salt Guild" });
    for (const name of ["Harbor", "Ford"]) {
      await entity({ type: "LOCATION", name });
    }
    for (const name of ["Siege", "Muster", "Ashfall", "Drowning"]) {
      await members
        .as(owner, "patch", `/v1/projects/${slug}/timeline/${ids[name]}`)
        .send({ entitySlugs: ["mira", "orrin"], locationSlug: "harbor" })
        .expect(200);
    }

    const relationship = (
      source: string,
      target: string,
      label: string,
      more: object,
    ) =>
      post("/relationships", {
        sourceEntitySlug: source,
        targetEntitySlug: target,
        label,
        targetLabel: `${label}, seen from there`,
        ...more,
      });
    await relationship("mira", "orrin", "Ward of", {
      start: { dateValue: 1170.5 },
      end: { eventId: ids.Siege },
    });
    await relationship("orrin", "mira", "Rival of", {
      start: { eventId: ids.Siege },
      end: { dateValue: 1200 },
    });
    await relationship("orrin", "mira", "Enemy of", {
      start: { dateValue: 1182.9 },
    });

    const map = await prisma.map.create({
      data: {
        projectId: project.body.id,
        name: "Coast",
        slug: "coast",
        width: 3,
        height: 2,
      },
    });
    for (const [place, x] of [
      ["harbor", 0.2],
      ["ford", 0.8],
    ] as const) {
      await members
        .as(owner, "put", `/v1/projects/${slug}/maps/${map.slug}/pins/${place}`)
        .send({ x, y: 0.5 })
        .expect(200);
    }
    const corners = [
      { x: 0.1, y: 0.1 },
      { x: 0.2, y: 0.1 },
      { x: 0.2, y: 0.2 },
    ];
    await members
      .as(owner, "patch", `/v1/projects/${slug}/maps/${map.slug}/regions`)
      .send({
        regions: [
          {
            name: "Salt Realm",
            color: "red",
            shapes: [
              { points: corners },
              {
                points: [...corners, { x: 0.1, y: 0.3 }],
                start: { dateValue: 1182.5 },
              },
              {
                points: [...corners, { x: 0.1, y: 0.9 }],
                start: { eventId: ids["Next Year"] },
              },
            ],
          },
        ],
      })
      .expect(200);
    await post(`/maps/${map.slug}/journeys`, {
      travelerSlugs: ["mira"],
      fromSlug: "harbor",
      to: { slug: "ford" },
      waypoints: [],
      name: "Road to the Ford",
      date: "1182.6 AR",
      dateValue: 1182.6,
      endDateValue: 1182.7,
    });

    await post("/lore", {
      title: "The Ash",
      content: "What fell after [[Ashfall]].",
      timelineEventId: ids.Ashfall,
    });
    await post("/lore", {
      title: "The Siege",
      content: "[[Mira]] held the [[Harbor]].",
      timelineEventId: ids.Siege,
    });

    await members
      .as(owner, "patch", `/v1/projects/${slug}/players-now`)
      .send({ date: "1182.456164" })
      .expect(200);
    await members
      .as(owner, "put", `/v1/projects/${slug}/timeline-config`)
      .send({ publicUntil: { dateValue: 1182.857534 } })
      .expect(200);
  });

  afterAll(async () => {
    delete process.env.COLLABORATION_ENABLED;
    await cleanDatabase(prisma);
    await app.close();
  });

  const inWorkspace = [
    "/timeline",
    "/timeline/eras",
    "/entities",
    "/entities/mira",
    "/entities/orrin",
    "/entities/hidden-heir",
    "/entities/unmet-heir",
    "/entities/later-child",
    "/relationships",
    "/lore",
    "/galaxy",
    "/maps/coast",
  ];

  /** A path with the names of events in place of their ids. */
  const named = (path: string) =>
    Object.entries(ids).reduce(
      (text, [name, id]) => text.replace(id, name),
      path,
    );

  async function readAll(
    session: Session | null,
    root: string,
    paths: readonly string[],
  ): Promise<Reads> {
    const reads: Reads = {};
    const seen = new Map<string, string>();
    for (const path of paths) {
      const address = root + path;
      const res = await (session
        ? members.as(session, "get", address)
        : request(app.getHttpServer()).get(address));
      reads[named(path)] = {
        status: res.status,
        body:
          res.status === 200
            ? normalized(
                path === "/timeline/eras" ? byName(res.body) : res.body,
                seen,
              )
            : null,
      };
    }
    return reads;
  }

  const readPublic = () =>
    readAll(null, `/v1/worlds/${slug}`, [
      "",
      "/search-index",
      "/timeline",
      "/eras",
      "/entities",
      "/entities/warden-mira",
      "/entities/old-orrin",
      "/entities/later-child",
      "/relationships",
      "/lore",
      "/galaxy",
      "/maps/coast",
    ]);
  const readAsPlayer = () =>
    readAll(player, `/v1/projects/${slug}`, inWorkspace);
  const readAsAuthor = () =>
    readAll(owner, `/v1/projects/${slug}`, [
      ...inWorkspace,
      "/timeline-config",
      `/timeline/${ids.Siege}/deletion-impact`,
      `/knowledge/event/${ids["Known Raid"]}`,
    ]);

  const recorded = () =>
    JSON.parse(
      readFileSync(
        join(__dirname, "fixtures", "plain-year-world.json"),
        "utf8",
      ),
      (key, value: unknown) => (LEFT_OUT.has(key) ? undefined : value),
    ) as Record<"public" | "player" | "author", Reads>;

  it("show the public what they showed before months existed", async () => {
    expect(await readPublic()).toEqual(recorded().public);
  });

  it("show a player what they showed before months existed", async () => {
    expect(await readAsPlayer()).toEqual(recorded().player);
  });

  it("show the author what they showed before months existed", async () => {
    expect(await readAsAuthor()).toEqual(recorded().author);
  });

  it("show the public and a player the same records once the world gets months", async () => {
    await prisma.project.update({
      where: { slug },
      data: { timelineCalendar: TEST_CALENDAR as object },
    });
    const withoutCalendar = (reads: Reads) =>
      JSON.parse(
        JSON.stringify(reads, (key, value: unknown) =>
          key === "timelineCalendar" ? undefined : value,
        ),
      ) as Reads;

    expect(withoutCalendar(await readPublic())).toEqual(recorded().public);
    expect(withoutCalendar(await readAsPlayer())).toEqual(recorded().player);
  });
});
