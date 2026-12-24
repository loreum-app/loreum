import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import request from "supertest";
import type {
  EventDeletionImpact,
  MapLayer,
  MapRegion,
  MapView,
} from "@loreum/types";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import {
  worldMembersFixture,
  type Member,
  type Session,
} from "../test/world-members";

// A 3 x 2 pixel PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFElEQVR4nGM8ISfHAAZMEIqBgQEAEy4BCM4gtFgAAAAASUVORK5CYII=",
  "base64",
);
const TRIANGLE = [
  { x: 0.1, y: 0.1 },
  { x: 0.4, y: 0.1 },
  { x: 0.4, y: 0.4 },
];
const NOTHING: EventDeletionImpact = {
  mapRegions: [],
  relationships: [],
  names: [],
  statuses: [],
  loreArticles: [],
  scenes: [],
  plotPoints: [],
};
const KAEL = { name: "Kael", slug: "kael" };
const VELA = { name: "Vela", slug: "vela" };
const COAST = { name: "Coast", slug: "coast" };

/** A private world where Kael and Vela are known and the Fall is secret. */
describe("What deleting a secret event would show players (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let members: ReturnType<typeof worldMembersFixture>;
  let owner: Session;
  let slug: string;
  let projectId: string;
  let fall: string;

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    process.env.MAP_LAYERS_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
    members = worldMembersFixture(app, prisma, module);
  });

  afterAll(async () => {
    delete process.env.COLLABORATION_ENABLED;
    delete process.env.MAP_LAYERS_ENABLED;
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    owner = await members.signIn("Owner");
    const project = await members
      .as(owner, "post", "/v1/projects")
      .send({ name: "Saltmere" })
      .expect(201);
    slug = project.body.slug;
    projectId = project.body.id;
    await call("put", "/timeline-config", { timelineMode: "custom" }).expect(
      200,
    );
    fall = await addEvent("The Fall", 10, true);
    for (const { name } of [KAEL, VELA]) {
      await call("post", "/entities", { type: "CHARACTER", name }).expect(201);
    }
  });

  function call(
    method: "get" | "post" | "patch" | "put" | "delete",
    path: string,
    body?: object,
    as: Session = owner,
  ) {
    const req = members.as(as, method, `/v1/projects/${slug}${path}`);
    return body ? req.send(body) : req;
  }

  async function addEvent(name: string, dateValue: number, secret = false) {
    const res = await call("post", "/timeline", {
      name,
      date: String(dateValue),
      dateValue,
      secret,
    }).expect(201);
    return res.body.id as string;
  }

  const impactOf = async (
    eventId: string,
    as = owner,
  ): Promise<EventDeletionImpact> =>
    (
      await call(
        "get",
        `/timeline/${eventId}/deletion-impact`,
        undefined,
        as,
      ).expect(200)
    ).body;

  /** Gives Kael other names and status changes. */
  const describeKael = (body: object) =>
    call("patch", "/entities/kael", body).expect(200);

  const relate = (label: string, body: object) =>
    call("post", "/relationships", {
      sourceEntitySlug: "kael",
      targetEntitySlug: "vela",
      label,
      targetLabel: label,
      ...body,
    }).expect(201);

  async function addMap(body: object = {}) {
    const image = await members
      .as(owner, "post", `/v1/projects/${slug}/images`)
      .attach("file", PNG, { filename: "map.png", contentType: "image/png" })
      .expect(201);
    await call("post", "/maps", {
      name: "Coast",
      imageId: image.body.id,
      ...body,
    }).expect(201);
  }

  async function drawRegion(name: string, body: object = {}) {
    const res = await call("patch", "/maps/coast/regions", {
      regions: [
        {
          name,
          color: "red",
          shapes: [
            { points: TRIANGLE },
            { points: [], start: { eventId: fall } },
          ],
          ...body,
        },
      ],
    }).expect(200);
    return (res.body as MapRegion[]).find((region) => region.name === name)!.id;
  }

  const joinPlayer = (name = "Mira"): Promise<Member> =>
    members.join(owner, slug, "PLAYER", name);

  const listed = (impact: EventDeletionImpact) => ({
    regions: impact.mapRegions.map((region) => region.name),
    relationships: impact.relationships.map(({ label }) => label),
    names: impact.names.map(({ name }) => name),
    statuses: impact.statuses.map(({ status }) => status),
  });

  it("lists the regions, relationships, other names, and status changes the event hides, which a player gets once it is deleted", async () => {
    await describeKael({
      names: [{ name: "The Gray Hand", start: { eventId: fall } }],
      statuses: [{ status: "Exiled", eventId: fall }],
    });
    await relate("Sworn to", { end: { eventId: fall } });
    await addMap();
    const regionId = await drawRegion("Marches");
    const player = await joinPlayer();
    /** What the player gets of the four records. */
    const playerReads = async () => {
      const [kael, relationships, map] = await Promise.all([
        call("get", "/entities/kael", undefined, player).expect(200),
        call("get", "/relationships", undefined, player).expect(200),
        call("get", "/maps/coast", undefined, player).expect(200),
      ]);
      return {
        names: kael.body.names.length,
        statuses: kael.body.statuses.length,
        relationships: relationships.body.length,
        shapes: (map.body as MapView).regions[0]!.shapes.length,
      };
    };

    const impact = await impactOf(fall);

    expect(impact).toEqual({
      ...NOTHING,
      mapRegions: [
        { id: regionId, name: "Marches", map: COAST, seenBy: "players" },
      ],
      relationships: [
        {
          id: expect.any(String),
          label: "Sworn to",
          source: KAEL,
          target: VELA,
          seenBy: "players",
        },
      ],
      names: [
        {
          id: expect.any(String),
          name: "The Gray Hand",
          entity: KAEL,
          seenBy: "players",
        },
      ],
      statuses: [
        {
          id: expect.any(String),
          status: "Exiled",
          entity: KAEL,
          seenBy: "players",
        },
      ],
    });
    expect(await playerReads()).toEqual({
      names: 0,
      statuses: 0,
      relationships: 0,
      shapes: 1,
    });
    await call("delete", `/timeline/${fall}`).expect(204);
    expect(await playerReads()).toEqual({
      names: 1,
      statuses: 1,
      relationships: 1,
      shapes: 2,
    });
  });

  it("leaves out what is secret itself, belongs to a secret record, or is bounded by another secret event", async () => {
    const other = await addEvent("The Return", 20, true);
    await describeKael({
      names: [
        { name: "Hidden Name", secret: true, start: { eventId: fall } },
        {
          name: "Between Secrets",
          start: { eventId: fall },
          end: { eventId: other },
        },
      ],
      statuses: [{ status: "Cursed", secret: true, eventId: fall }],
    });
    await relate("Betrays", { secret: true, start: { eventId: fall } });
    await call("post", "/entities", {
      type: "CHARACTER",
      name: "Shade",
      secret: true,
      names: [{ name: "Umbra", start: { eventId: fall } }],
      statuses: [{ status: "Risen", eventId: fall }],
    }).expect(201);
    await relate("Haunted by", {
      targetEntitySlug: "shade",
      start: { eventId: fall },
    });

    expect(await impactOf(fall)).toEqual(NOTHING);
  });

  it("leaves out a region on a secret layer, of a secret place, and on a map of a secret place", async () => {
    await call("post", "/entities", {
      type: "LOCATION",
      name: "Hideout",
      secret: true,
    }).expect(201);
    await addMap();
    const layers = await call("post", "/maps/coast/layers", {
      name: "Plans",
      secret: true,
    }).expect(201);
    await drawRegion("Planned", {
      layerId: (layers.body as MapLayer[])[0]!.id,
    });
    await drawRegion("Hidden lands", { entitySlug: "hideout" });
    await drawRegion("Marches");
    expect(listed(await impactOf(fall)).regions).toEqual(["Marches"]);

    await call("patch", "/maps/coast", { locationSlug: "hideout" }).expect(200);

    expect(await impactOf(fall)).toEqual(NOTHING);
  });

  it("leaves out what the story cutoff still hides from everyone", async () => {
    await describeKael({ statuses: [{ status: "Exiled", eventId: fall }] });
    await addMap();
    await drawRegion("Marches");
    await call("put", "/timeline-config", {
      publicUntil: { date: "5", dateValue: 5 },
    }).expect(200);

    expect(await impactOf(fall)).toEqual(NOTHING);
  });

  it("leaves out what every player already knows, unless the public would start to see it", async () => {
    await describeKael({ statuses: [{ status: "Exiled", eventId: fall }] });
    const player = await joinPlayer();
    await prisma.knowledgeGrant.create({
      data: {
        projectId,
        timelineEventId: fall,
        audience: "MEMBER",
        memberId: player.memberId,
      },
    });
    expect(await impactOf(fall)).toEqual(NOTHING);

    await call("patch", "", { visibility: "PUBLIC" }).expect(200);

    expect((await impactOf(fall)).statuses).toEqual([
      expect.objectContaining({ status: "Exiled", seenBy: "public" }),
    ]);
  });

  it("lists a secret record one player was told of, which the event still hides from them", async () => {
    await describeKael({
      statuses: [{ status: "Cursed", secret: true, eventId: fall }],
    });
    const player = await joinPlayer();
    await joinPlayer("Tomas");
    const status = await prisma.entityStatus.findFirstOrThrow({
      where: { entity: { projectId }, status: "Cursed" },
    });
    await prisma.knowledgeGrant.create({
      data: {
        projectId,
        entityStatusId: status.id,
        audience: "MEMBER",
        memberId: player.memberId,
      },
    });

    expect(listed(await impactOf(fall)).statuses).toEqual(["Cursed"]);
  });

  describe("with a story cutoff before the event", () => {
    let battle: string;

    /**
     * Records with no date of their own, tied to an open event at 30: an
     * article, a scene, and a plot point, and a plot point tied to the scene.
     */
    beforeEach(async () => {
      battle = await addEvent("The Battle", 30);
      await call("post", "/lore", {
        title: "How it ended",
        content: "In fire.",
        timelineEventId: battle,
      }).expect(201);
      const work = await call("post", "/storyboard/works", {
        title: "Book",
        chronologicalOrder: 1,
        releaseOrder: 1,
      }).expect(201);
      const chapter = await call(
        "post",
        `/storyboard/works/${work.body.slug}/chapters`,
        { title: "One", sequenceNumber: 1 },
      ).expect(201);
      const scene = await call("post", "/storyboard/scenes", {
        chapterId: chapter.body.id,
        sequenceNumber: 1,
        title: "The duel",
        timelineEventId: battle,
      }).expect(201);
      await call("post", "/storyboard/plotlines", { name: "War" }).expect(201);
      for (const body of [
        { title: "Betrayal", timelineEventId: battle },
        { title: "Last blow", sceneId: scene.body.id },
      ]) {
        await call("post", "/storyboard/plotlines/war/points", body).expect(
          201,
        );
      }
      await call("put", "/timeline-config", {
        publicUntil: { date: "20", dateValue: 20 },
      }).expect(200);
      await call("patch", "", { visibility: "PUBLIC" }).expect(200);
    });

    const wiki = async (path: string) =>
      (
        await request(app.getHttpServer())
          .get(`/v1/worlds/${slug}${path}`)
          .expect(200)
      ).body;

    /** Which of the four titles the public wiki shows. */
    async function wikiShows() {
      const text = JSON.stringify(
        await Promise.all(["/lore", "/works/book", "/plotlines/war"].map(wiki)),
      );
      return ["How it ended", "The duel", "Betrayal", "Last blow"].filter(
        (title) => text.includes(title),
      );
    }

    it("shows on the wiki, once the event is deleted, the articles, scenes, and plot points it kept past the cutoff", async () => {
      expect(await wikiShows()).toEqual([]);
      await call("delete", `/timeline/${battle}`).expect(204);
      expect(await wikiShows()).toEqual([
        "How it ended",
        "The duel",
        "Betrayal",
        "Last blow",
      ]);
    });

    it("lists the articles, scenes, and plot points only the event keeps past the cutoff", async () => {
      const impact = await impactOf(battle);

      expect(impact).toEqual({
        ...NOTHING,
        loreArticles: [
          {
            id: expect.any(String),
            title: "How it ended",
            slug: "how-it-ended",
            seenBy: "both",
          },
        ],
        // Players get nothing of the storyboard.
        scenes: [
          {
            id: expect.any(String),
            title: "The duel",
            work: { title: "Book", slug: "book" },
            seenBy: "public",
          },
        ],
        plotPoints: [
          {
            id: expect.any(String),
            title: "Betrayal",
            plotline: { name: "War", slug: "war" },
            seenBy: "public",
          },
          {
            id: expect.any(String),
            title: "Last blow",
            plotline: { name: "War", slug: "war" },
            seenBy: "public",
          },
        ],
      });
    });

    it("lists them for a secret event too", async () => {
      await call("patch", `/timeline/${battle}`, { secret: true }).expect(200);

      const impact = await impactOf(battle);

      expect(
        [impact.loreArticles, impact.scenes, impact.plotPoints].map((rows) =>
          rows.map(({ title }) => title),
        ),
      ).toEqual([["How it ended"], ["The duel"], ["Betrayal", "Last blow"]]);
    });

    it("leaves out a plot point with nothing written in it but its link to the event", async () => {
      await call("post", "/storyboard/plotlines/war/points", {
        title: "Climax",
        label: "Climax",
        timelineEventId: battle,
      }).expect(201);

      const { plotPoints } = await impactOf(battle);

      expect(plotPoints.map(({ title }) => title)).toEqual([
        "Betrayal",
        "Last blow",
      ]);
      await call("delete", `/timeline/${battle}`).expect((res) => {
        expect(res.status).toBeLessThan(300);
      });
      expect(JSON.stringify(await wiki("/plotlines/war"))).not.toContain(
        "Climax",
      );
    });

    it("leaves out names, status changes, relationships, and regions, which keep the event's date past the cutoff", async () => {
      await describeKael({
        names: [{ name: "The Gray Hand", start: { eventId: battle } }],
        statuses: [{ status: "Exiled", eventId: battle }],
      });
      await relate("Sworn to", { start: { eventId: battle } });
      await addMap();
      await drawRegion("Marches", {
        shapes: [
          { points: TRIANGLE },
          { points: [], start: { eventId: battle } },
        ],
      });

      const { mapRegions, relationships, names, statuses } =
        await impactOf(battle);

      expect({ mapRegions, relationships, names, statuses }).toEqual({
        mapRegions: [],
        relationships: [],
        names: [],
        statuses: [],
      });
    });

    it("leaves out an article that is secret, or that an era after the cutoff also hides", async () => {
      await call("post", "/timeline/eras", {
        name: "Late Age",
        startDate: 25,
        endDate: 40,
      }).expect(201);
      const era = await prisma.era.findFirstOrThrow({ where: { projectId } });
      for (const [title, data] of [
        ["Kept secret", { secret: true }],
        ["Of the late age", { eraId: era.id }],
      ] as const) {
        await prisma.loreArticle.create({
          data: {
            projectId,
            title,
            slug: title.toLowerCase().replaceAll(" ", "-"),
            content: "",
            timelineEventId: battle,
            ...data,
          },
        });
      }

      expect(
        (await impactOf(battle)).loreArticles.map(({ title }) => title),
      ).toEqual(["How it ended"]);
    });

    it("lists only what players would see while the world is private", async () => {
      await call("patch", "", { visibility: "PRIVATE" }).expect(200);

      const { loreArticles, scenes, plotPoints } = await impactOf(battle);

      expect(loreArticles.map(({ seenBy }) => seenBy)).toEqual(["players"]);
      expect([scenes, plotPoints]).toEqual([[], []]);
    });
  });

  it("doesn't list a secret that players are to learn at the event, which stays hidden after the delete", async () => {
    const present = await addEvent("Players are here", 5);
    await call("post", "/entities", {
      type: "CHARACTER",
      name: "Shade",
      secret: true,
    }).expect(201);
    const shade = await prisma.entity.findFirstOrThrow({
      where: { projectId, slug: "shade" },
    });
    await prisma.project.update({
      where: { id: projectId },
      data: { playersNowSet: true, playersNowEventId: present },
    });
    await prisma.knowledgeGrant.create({
      data: {
        projectId,
        entityId: shade.id,
        audience: "ALL_PLAYERS",
        fromSet: true,
        fromEventId: fall,
      },
    });
    const player = await joinPlayer();

    expect(await impactOf(fall)).toEqual(NOTHING);

    await call("delete", `/timeline/${fall}`).expect(204);
    await call("get", "/entities/shade", undefined, player).expect(404);
  });

  it("lists nothing for an event that isn't secret in a world without a cutoff", async () => {
    const open = await addEvent("The Feast", 3);
    await describeKael({ statuses: [{ status: "Knighted", eventId: open }] });

    expect(await impactOf(open)).toEqual(NOTHING);
  });

  it("refuses a player, and doesn't find another world's event", async () => {
    const player = await joinPlayer();

    await call(
      "get",
      `/timeline/${fall}/deletion-impact`,
      undefined,
      player,
    ).expect(403);
    await call("get", "/timeline/elsewhere/deletion-impact").expect(404);
  });
});
