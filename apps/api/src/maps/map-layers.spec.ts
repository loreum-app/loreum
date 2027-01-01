import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import request from "supertest";
import {
  VIEW_AS_HEADER,
  type MapContents,
  type MapLayer,
  type MapPin,
  type MapRegion,
  type MapRoute,
  type MapView,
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

const HISTORY_HEADER = "loreum-history-entry";

const TRIANGLE = [
  { x: 0.1, y: 0.1 },
  { x: 0.4, y: 0.1 },
  { x: 0.4, y: 0.4 },
];

type Method = "get" | "post" | "patch" | "put" | "delete";

/**
 * Layers and regions of a map in a public world with a player: the coast,
 * where Harbor and Inland are places everyone knows and Cove is a place
 * everyone knows whose pin a test may put on a secret layer.
 */
describe("Map layers and regions (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let members: ReturnType<typeof worldMembersFixture>;
  let owner: Session;
  let slug: string;
  let projectId: string;
  let imageId: string;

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
      .send({ name: "Coast World", visibility: "PUBLIC" })
      .expect(201);
    slug = project.body.slug as string;
    projectId = project.body.id as string;
    await call("put", "/timeline-config", { timelineMode: "custom" }).expect(
      200,
    );
    const image = await members
      .as(owner, "post", `/v1/projects/${slug}/images`)
      .attach("file", PNG, { filename: "map.png", contentType: "image/png" })
      .expect(201);
    imageId = image.body.id as string;
    await call("post", "/maps", { name: "Coast", imageId }).expect(201);
    for (const name of ["Harbor", "Inland", "Cove"]) {
      await call("post", "/entities", { type: "LOCATION", name }).expect(201);
      await pin(name.toLowerCase());
    }
  });

  function call(method: Method, path: string, body?: object, as = owner) {
    const req = members.as(as, method, `/v1/projects/${slug}${path}`);
    return body ? req.send(body) : req;
  }

  async function pin(place: string, body: object = {}) {
    const res = await call("put", `/maps/coast/pins/${place}`, {
      x: 0.5,
      y: 0.5,
      ...body,
    }).expect(200);
    return res;
  }

  async function addLayer(name: string, body: object = {}): Promise<string> {
    const res = await call("post", "/maps/coast/layers", {
      name,
      ...body,
    }).expect(201);
    return (res.body as MapLayer[]).find((layer) => layer.name === name)!.id;
  }

  const saveRegions = (...regions: object[]) =>
    call("patch", "/maps/coast/regions", { regions });

  /** Draws one region, a triangle from the start of the timeline by default. */
  async function addRegion(name: string, body: object = {}): Promise<string> {
    const res = await saveRegions({
      name,
      shapes: [{ points: TRIANGLE }],
      color: "red",
      ...body,
    }).expect(200);
    return (res.body as MapRegion[]).find((region) => region.name === name)!.id;
  }

  async function addRoad(from: string, to: string, body: object = {}) {
    const res = await call("post", "/maps/coast/routes", {
      fromSlug: from,
      toSlug: to,
      waypoints: [],
      name: `${from} to ${to}`,
      ...body,
    }).expect(201);
    return (res.body as MapRoute[]).find(
      (route) => route.name === `${from} to ${to}`,
    )!.id;
  }

  async function view(as: Session = owner): Promise<MapView> {
    return (await call("get", "/maps/coast", undefined, as).expect(200)).body;
  }

  async function addEvent(
    name: string,
    dateValue: number,
    body: object = {},
  ): Promise<string> {
    const res = await call("post", "/timeline", {
      name,
      date: String(dateValue),
      dateValue,
      ...body,
    }).expect(201);
    return res.body.id;
  }

  /** What each region's shapes are and where on the time axis they start. */
  const shapesOf = (map: MapContents) =>
    Object.fromEntries(
      map.regions.map((region) => [
        region.name,
        region.shapes.map(({ at, points }) => [at, points]),
      ]),
    );

  const wiki = (path: string) =>
    request(app.getHttpServer()).get(`/v1/worlds/${slug}${path}`);

  async function publicView(): Promise<MapView> {
    return (await wiki("/maps/coast").expect(200)).body;
  }

  const undo = (entryId: string | undefined) =>
    call("post", `/history/${entryId}/undo`);

  /** What a view draws, by name, with the name of the layer each is on. */
  function drawn(map: MapContents) {
    const on = (item: { layerId: string | null }) =>
      map.layers.find((layer) => layer.id === item.layerId)?.name ?? null;
    return {
      layers: map.layers.map((layer) => layer.name),
      pins: Object.fromEntries(map.pins.map((p) => [p.name, on(p)])),
      routes: Object.fromEntries(map.routes.map((r) => [r.name, on(r)])),
      regions: Object.fromEntries(map.regions.map((r) => [r.name, on(r)])),
    };
  }

  const joinPlayer = (name = "Mira"): Promise<Member> =>
    members.join(owner, slug, "PLAYER", name);

  describe("layers", () => {
    it("adds layers in order, shown at first and open to everyone unless said otherwise", async () => {
      await addLayer("Trade");
      await addLayer("Caves", { secret: true, shownAtFirst: false });

      expect((await view()).layers).toEqual([
        {
          id: expect.any(String),
          name: "Trade",
          shownAtFirst: true,
          secret: false,
        },
        {
          id: expect.any(String),
          name: "Caves",
          shownAtFirst: false,
          secret: true,
        },
      ]);
    });

    it("renames and reorders layers, and undoes each", async () => {
      const trade = await addLayer("Trade");
      const caves = await addLayer("Caves");
      const renamed = await call("patch", `/maps/coast/layers/${trade}`, {
        name: "Commerce",
      }).expect(200);
      const reordered = await call("put", "/maps/coast/layers/order", {
        layerIds: [caves, trade],
      }).expect(200);
      expect((reordered.body as MapLayer[]).map((l) => l.name)).toEqual([
        "Caves",
        "Commerce",
      ]);

      await undo(reordered.headers[HISTORY_HEADER]).expect(200);
      expect(drawn(await view()).layers).toEqual(["Commerce", "Caves"]);

      await undo(renamed.headers[HISTORY_HEADER]).expect(200);
      expect(drawn(await view()).layers).toEqual(["Trade", "Caves"]);
    });

    it("refuses an order that leaves a layer out", async () => {
      const trade = await addLayer("Trade");
      await addLayer("Caves");

      const res = await call("put", "/maps/coast/layers/order", {
        layerIds: [trade],
      }).expect(400);

      expect(res.body.message).toBe(
        "The new order lists each of the map's layers once.",
      );
    });

    it("refuses a second layer of the same name, ignoring case", async () => {
      await addLayer("Trade");

      const res = await call("post", "/maps/coast/layers", {
        name: " trade ",
      }).expect(409);

      expect(res.body.message).toBe(
        'This map already has a layer called "Trade".',
      );
    });

    it("moves what is on a deleted layer to the base layer, and back when the delete is undone", async () => {
      const caves = await addLayer("Caves", { secret: true });
      await pin("cove", { layerId: caves });
      await addRoad("harbor", "inland", { layerId: caves });
      await addRegion("Reef", { layerId: caves });

      const deleted = await call(
        "delete",
        `/maps/coast/layers/${caves}`,
      ).expect(200);

      expect(drawn(deleted.body)).toEqual({
        layers: [],
        pins: { Cove: null, Harbor: null, Inland: null },
        routes: { "harbor to inland": null },
        regions: { Reef: null },
      });

      await undo(deleted.headers[HISTORY_HEADER]).expect(200);

      expect(drawn(await view())).toEqual({
        layers: ["Caves"],
        pins: { Cove: "Caves", Harbor: null, Inland: null },
        routes: { "harbor to inland": "Caves" },
        regions: { Reef: "Caves" },
      });
      expect((await view()).layers[0]!.secret).toBe(true);
    });

    it("keeps a pin and a route on their layer when a change to them names no layer", async () => {
      const caves = await addLayer("Caves", { secret: true });
      await pin("cove", { layerId: caves });
      const road = await addRoad("harbor", "inland", { layerId: caves });

      await pin("cove", { x: 0.9 });
      await call("patch", `/maps/coast/routes/${road}`, {
        waypoints: [{ x: 0.2, y: 0.2 }],
      }).expect(200);

      expect(drawn(await view())).toMatchObject({
        pins: { Cove: "Caves" },
        routes: { "harbor to inland": "Caves" },
      });
    });

    it("refuses a layer of another map", async () => {
      await call("post", "/maps", { name: "Islands", imageId }).expect(201);
      const other = await call("post", "/maps/islands/layers", {
        name: "Currents",
      }).expect(201);
      const layerId = (other.body as MapLayer[])[0]!.id;

      const refused = await Promise.all([
        call("put", "/maps/coast/pins/cove", { x: 0.5, y: 0.5, layerId }),
        saveRegions({
          name: "Reef",
          shapes: [{ points: TRIANGLE }],
          color: "red",
          layerId,
        }),
        call("post", "/maps/coast/routes", {
          fromSlug: "harbor",
          toSlug: "cove",
          waypoints: [],
          layerId,
        }),
      ]);

      expect(refused.map((res) => res.status)).toEqual([400, 400, 400]);
      expect(
        (await call("patch", `/maps/coast/layers/${layerId}`, { name: "X" }))
          .status,
      ).toBe(404);
      expect(await prisma.mapPlacement.count({ where: { layerId } })).toBe(0);
    });

    it("records each change to a layer or region as one described update of the map", async () => {
      const caves = await addLayer("Caves", { secret: true });
      await addRegion("Reef", { layerId: caves });
      const map = await prisma.map.findFirstOrThrow({ where: { projectId } });

      const res = await call(
        "get",
        `/history?targetModel=Map&targetId=${map.id}&limit=2`,
      ).expect(200);

      expect(
        (res.body.entries as { operation: string; changes: object[] }[]).map(
          ({ operation, changes }) => ({ operation, changes }),
        ),
      ).toEqual([
        {
          operation: "UPDATE",
          changes: [
            expect.objectContaining({
              label: "Regions",
              added: ["Reef"],
              removed: [],
            }),
          ],
        },
        {
          operation: "UPDATE",
          changes: [
            expect.objectContaining({
              label: "Layers",
              added: ["Caves (secret)"],
              removed: [],
            }),
          ],
        },
      ]);
    });

    it("restores a deleted map with its layers and everything on them", async () => {
      const caves = await addLayer("Caves", { secret: true });
      await pin("cove", { layerId: caves });
      await addRoad("harbor", "inland", { layerId: caves });
      await addRegion("Reef", { layerId: caves, entitySlug: "cove" });
      const before = await view();

      const deleted = await call("delete", "/maps/coast").expect(204);
      expect(await prisma.mapLayer.count()).toBe(0);
      expect(await prisma.mapRegion.count()).toBe(0);
      await undo(deleted.headers[HISTORY_HEADER]).expect(200);

      expect(await view()).toEqual(before);
    });

    it("keeps a secret pin and route off the base layer when an entry recorded without layers is undone", async () => {
      const caves = await addLayer("Caves", { secret: true });
      await pin("cove", { layerId: caves });
      const road = await addRoad("harbor", "inland", { layerId: caves });
      const moved = await pin("cove", { x: 0.9 });
      const reshaped = await call("patch", `/maps/coast/routes/${road}`, {
        waypoints: [{ x: 0.2, y: 0.2 }],
      }).expect(200);
      const entries = [
        reshaped.headers[HISTORY_HEADER]!,
        moved.headers[HISTORY_HEADER]!,
      ];
      // As the release before layers records an entry.
      for (const id of entries) {
        const { restoreData } = await prisma.ledgerEntry.findUniqueOrThrow({
          where: { id },
          select: { restoreData: true },
        });
        const { mapLayers, ...withoutLayers } = restoreData as Record<
          string,
          object
        >;
        expect(mapLayers).toBeDefined();
        await prisma.ledgerEntry.update({
          where: { id },
          data: { restoreData: withoutLayers },
        });
      }

      for (const id of entries) await undo(id).expect(200);

      expect(drawn(await view())).toMatchObject({
        pins: { Cove: "Caves" },
        routes: { "harbor to inland": "Caves" },
      });
      expect((await view()).pins.find((p) => p.name === "Cove")!.x).toBe(0.5);
    });
  });

  describe("making a layer secret", () => {
    const secretLayersOn = (enabled: boolean) => {
      process.env.MAP_LAYERS_ENABLED = String(enabled);
    };

    it("is refused, and the world says so, until the server allows it", async () => {
      const trade = await addLayer("Trade");
      const caves = await addLayer("Caves", { secret: true });
      await pin("cove", { layerId: caves });
      const player = await joinPlayer();
      secretLayersOn(false);
      try {
        const refused = await Promise.all([
          call("post", "/maps/coast/layers", { name: "New", secret: true }),
          call("patch", `/maps/coast/layers/${trade}`, { secret: true }),
        ]);
        expect(refused.map((res) => [res.status, res.body.message])).toEqual([
          [400, "Map layers can't be made secret on this server yet."],
          [400, "Map layers can't be made secret on this server yet."],
        ]);
        expect(
          (await call("get", "").expect(200)).body.secretMapLayersEnabled,
        ).toBe(false);

        // Other layer changes work, and a layer that is secret stays so.
        await call("patch", `/maps/coast/layers/${caves}`, {
          name: "Sea caves",
          secret: true,
        }).expect(200);
        // Trade has nothing on it, so a player doesn't get it either.
        expect(drawn(await view(player))).toEqual({
          layers: [],
          pins: { Harbor: null, Inland: null },
          routes: {},
          regions: {},
        });
      } finally {
        secretLayersOn(true);
      }
      expect(
        (await call("get", "").expect(200)).body.secretMapLayersEnabled,
      ).toBe(true);
      expect(
        (await call("get", "", undefined, player).expect(200)).body,
      ).not.toHaveProperty("secretMapLayersEnabled");
    });
  });

  describe("regions", () => {
    it("draws, changes, and removes a region, and undoes each", async () => {
      const id = await addRegion("Marches", { entitySlug: "inland" });
      const shape = {
        id: expect.any(String),
        points: TRIANGLE,
        start: null,
        at: null,
      };
      expect((await view()).regions).toEqual([
        {
          id,
          name: "Marches",
          shapes: [shape],
          color: "red",
          layerId: null,
          entity: {
            id: expect.any(String),
            name: "Inland",
            slug: "inland",
            type: "LOCATION",
          },
          shapesVersion: expect.any(String),
        },
      ]);

      const square = [...TRIANGLE, { x: 0.1, y: 0.4 }];
      const changed = await saveRegions({
        id,
        name: "Old Marches",
        color: "teal",
        shapes: [{ points: square }],
        entitySlug: null,
      }).expect(200);
      expect(changed.body).toEqual([
        {
          id,
          name: "Old Marches",
          shapes: [{ ...shape, points: square }],
          color: "teal",
          layerId: null,
          entity: null,
          shapesVersion: expect.any(String),
        },
      ]);
      await undo(changed.headers[HISTORY_HEADER]).expect(200);
      expect((await view()).regions).toEqual([
        expect.objectContaining({
          name: "Marches",
          shapes: [shape],
          color: "red",
          entity: expect.objectContaining({ slug: "inland" }),
        }),
      ]);

      const removed = await call("delete", `/maps/coast/regions/${id}`).expect(
        200,
      );
      expect(removed.body).toEqual([]);
      await undo(removed.headers[HISTORY_HEADER]).expect(200);
      expect(drawn(await view()).regions).toEqual({ Marches: null });
    });

    it("refuses too few corners, a corner off the image, no shape with corners, an unknown color, and a character's region", async () => {
      await call("post", "/entities", {
        type: "CHARACTER",
        name: "Mira",
      }).expect(201);

      const refused = await Promise.all(
        [
          { shapes: [{ points: TRIANGLE.slice(1) }] },
          { shapes: [{ points: [...TRIANGLE, { x: 1.5, y: 0 }] }] },
          { shapes: [{ points: [] }] },
          { color: "#ff0000" },
          { entitySlug: "mira" },
        ].map((body) =>
          saveRegions({
            name: "Marches",
            shapes: [{ points: TRIANGLE }],
            color: "red",
            ...body,
          }),
        ),
      );

      expect(refused.map((res) => res.status)).toEqual([
        400, 400, 400, 400, 400,
      ]);
      expect(refused[4]!.body.message).toBe(
        'entitySlug "mira" is a character; a region belongs to a location or an organization.',
      );
      expect(await prisma.mapRegion.count()).toBe(0);
    });

    it("leaves a region as it is when a change names nothing to change", async () => {
      const id = await addRegion("Marches");

      const res = await saveRegions({ id }).expect(200);

      expect(drawn({ ...(await view()), regions: res.body }).regions).toEqual({
        Marches: null,
      });
    });

    it("keeps a region whose organization is deleted, and links them again when the delete is undone", async () => {
      await call("post", "/entities", {
        type: "ORGANIZATION",
        name: "House Vane",
      }).expect(201);
      const id = await addRegion("Vane lands", { entitySlug: "house-vane" });

      await call("delete", "/entities/house-vane").expect(204);
      expect((await view()).regions).toEqual([
        expect.objectContaining({ id, name: "Vane lands", entity: null }),
      ]);
      const deletion = await prisma.ledgerEntry.findFirstOrThrow({
        where: { projectId, targetModel: "Entity", operation: "DELETE" },
      });
      await undo(deletion.id).expect(200);

      expect((await view()).regions[0]!.entity).toEqual(
        expect.objectContaining({ slug: "house-vane" }),
      );
    });
  });

  describe("a region's shapes over the story", () => {
    const SQUARE = [...TRIANGLE, { x: 0.1, y: 0.4 }];

    /** Marches: a triangle, a square from Conquest, then off the map. */
    async function drawMarches() {
      const conquest = await addEvent("Conquest", 10);
      const fall = await addEvent("Fall", 20);
      const id = await addRegion("Marches", {
        shapes: [
          { points: TRIANGLE },
          { points: [], start: { eventId: fall } },
          { points: SQUARE, start: { eventId: conquest } },
        ],
      });
      return { id, conquest, fall };
    }

    const historyOf = async (entryId: string | undefined) =>
      (await call("get", `/history/${entryId}`).expect(200)).body;

    it("returns every shape in timeline order with its start and its position", async () => {
      const { conquest, fall } = await drawMarches();

      const received = await view();

      const start = (eventId: string, eventName: string, date: string) => ({
        eventId,
        eventName,
        eventDate: date,
        eventDateWritten: null,
        date: null,
        dateValue: null,
        dateWritten: null,
        needsEvent: false,
      });
      expect(received.regions[0]!.shapes).toEqual([
        { id: expect.any(String), points: TRIANGLE, start: null, at: null },
        {
          id: expect.any(String),
          points: SQUARE,
          start: start(conquest, "Conquest", "10"),
          at: 10,
        },
        {
          id: expect.any(String),
          points: [],
          start: start(fall, "Fall", "20"),
          at: 20,
        },
      ]);
    });

    it("starts a shape on a date, and covers it in the map's range", async () => {
      await addRegion("Marches", {
        shapes: [
          { points: TRIANGLE, start: { dateValue: 5 } },
          { points: SQUARE, start: { dateValue: 900 } },
        ],
      });

      const received = await view();

      expect(shapesOf(received)).toEqual({
        Marches: [
          [5, TRIANGLE],
          [900, SQUARE],
        ],
      });
      expect(received.range!.start).toBeLessThanOrEqual(5);
      expect(received.range!.end).toBeGreaterThanOrEqual(900);
    });

    it("moves a shape with its event", async () => {
      const { conquest } = await drawMarches();

      await call("patch", `/timeline/${conquest}`, {
        date: "30",
        dateValue: 30,
      }).expect(200);

      expect(shapesOf(await view())).toEqual({
        Marches: [
          [null, TRIANGLE],
          [20, []],
          [30, SQUARE],
        ],
      });
    });

    it("keeps a shape at the date of its deleted event, marked for the author, and links it again when the delete is undone", async () => {
      const { conquest } = await drawMarches();
      const before = await view();

      const deleted = await call("delete", `/timeline/${conquest}`);
      expect(deleted.status).toBeLessThan(300);

      const after = await view();
      expect(shapesOf(after)).toEqual(shapesOf(before));
      expect(after.regions[0]!.shapes[1]!.start).toEqual({
        eventId: null,
        eventName: null,
        eventDate: null,
        eventDateWritten: null,
        date: "10",
        dateValue: 10,
        dateWritten: null,
        needsEvent: true,
      });

      const deletion = await prisma.ledgerEntry.findFirstOrThrow({
        where: { projectId, targetModel: "TimelineEvent", operation: "DELETE" },
      });
      await undo(deletion.id).expect(200);
      expect((await view()).regions).toEqual(before.regions);
    });

    it("keeps the ids and starts of shapes a save changes only the corners of", async () => {
      const { id } = await drawMarches();
      const before = (await view()).regions[0]!.shapes;
      const moved = TRIANGLE.map(({ x, y }) => ({ x: x + 0.1, y }));

      const saved = await saveRegions({
        id,
        shapes: before.map((shape, i) =>
          i === 1 ? { id: shape.id, points: moved } : { id: shape.id },
        ),
      }).expect(200);

      const expected = before.map((shape, i) =>
        i === 1 ? { ...shape, points: moved } : shape,
      );
      expect((saved.body as MapRegion[])[0]!.shapes).toEqual(expected);
      await undo(saved.headers[HISTORY_HEADER]).expect(200);
      expect((await view()).regions[0]!.shapes).toEqual(before);
    });

    it("keeps a region's shapes when a rename of it is undone", async () => {
      const { id } = await drawMarches();
      const before = (await view()).regions;
      const renamed = await saveRegions({ id, name: "Borderlands" }).expect(
        200,
      );

      await undo(renamed.headers[HISTORY_HEADER]).expect(200);

      expect((await view()).regions).toEqual(before);
    });

    it("refuses two shapes from one moment, an event of another world, an empty start, and a shape the region doesn't have", async () => {
      const { id, conquest } = await drawMarches();
      const before = (await view()).regions;

      const refused = await Promise.all(
        [
          [{ points: TRIANGLE }, { points: SQUARE }],
          [
            { points: TRIANGLE, start: { eventId: conquest } },
            { points: SQUARE, start: { dateValue: 10 } },
          ],
          [{ points: TRIANGLE, start: { eventId: "elsewhere" } }],
          [{ points: TRIANGLE, start: {} }],
          [{ id: "gone", points: TRIANGLE }],
        ].map((shapes) => saveRegions({ id, shapes })),
      );

      expect(refused.map((res) => [res.status, res.body.message])).toEqual([
        [
          400,
          'Only one shape of the region "Marches" applies from the start of the timeline; give the others a start.',
        ],
        [400, 'Two shapes of the region "Marches" start at the same time.'],
        [
          400,
          'The start of a shape of the region "Marches" names an event that is not in this world.',
        ],
        [
          400,
          'The start of a shape of the region "Marches" needs an event or a date; send null for the start of the timeline.',
        ],
        [
          400,
          'A shape of the region "Marches" was removed since it was loaded. Reload the map and try again.',
        ],
      ]);
      expect((await view()).regions).toEqual(before);
    });

    it("saves other changes to a region whose shapes came to start together when an event moved", async () => {
      const { conquest } = await drawMarches();
      await call("patch", `/timeline/${conquest}`, {
        date: "20",
        dateValue: 20,
      }).expect(200);
      const [region] = (await view()).regions;
      const moved = TRIANGLE.map(({ x, y }) => ({ x: x + 0.1, y }));

      await saveRegions({
        id: region!.id,
        shapes: region!.shapes.map(({ id }, i) =>
          i === 0 ? { id, points: moved } : { id },
        ),
      }).expect(200);

      const shapes = (await view()).regions[0]!.shapes;
      expect(shapes.map(({ at }) => at)).toEqual([null, 20, 20]);
      expect(shapes[0]!.points).toEqual(moved);

      const third = await saveRegions({
        id: region!.id,
        shapes: [
          ...shapes.map(({ id }) => ({ id })),
          { points: SQUARE, start: { dateValue: 20 } },
        ],
      });
      expect(third.status).toBe(400);
    });

    it("refuses shapes made from borders that have changed since, and keeps the other change", async () => {
      const id = await addRegion("Marches");
      const loaded = (await view()).regions[0]!;
      const fromLoaded = {
        id,
        shapesVersion: loaded.shapesVersion,
        shapes: [{ id: loaded.shapes[0]!.id, points: SQUARE }],
      };
      await saveRegions({
        id,
        shapes: [
          { id: loaded.shapes[0]!.id },
          { points: SQUARE, start: { dateValue: 5 } },
        ],
      }).expect(200);
      const changed = (await view()).regions;

      const refused = await saveRegions(
        { name: "East", color: "teal", shapes: [{ points: TRIANGLE }] },
        fromLoaded,
      );

      expect([refused.status, refused.body.message]).toEqual([
        409,
        'Nothing was saved, because the borders of the region "Marches" have changed since they were loaded. Reload the map and try again.',
      ]);
      expect((await view()).regions).toEqual(changed);

      await saveRegions({
        ...fromLoaded,
        shapesVersion: changed[0]!.shapesVersion,
      }).expect(200);
      expect(shapesOf(await view())).toEqual({ Marches: [[null, SQUARE]] });
    });

    it("keeps a region's version when only its name changes, and gives readers none", async () => {
      const id = await addRegion("Marches");
      const { shapesVersion } = (await view()).regions[0]!;

      await saveRegions({ id, name: "Borderlands" }).expect(200);

      expect((await view()).regions[0]!.shapesVersion).toBe(shapesVersion);
      for (const received of [
        await view(await joinPlayer()),
        await publicView(),
      ]) {
        expect(received.regions[0]).not.toHaveProperty("shapesVersion");
      }
    });

    it("names in the history when a region's shapes start", async () => {
      const conquest = await addEvent("Conquest", 10);
      const id = await addRegion("Marches");
      const saved = await saveRegions({
        id,
        shapes: [
          { points: TRIANGLE },
          { points: SQUARE, start: { eventId: conquest } },
          { points: [], start: { dateValue: 20 } },
        ],
      }).expect(200);

      const entry = await historyOf(saved.headers[HISTORY_HEADER]);

      expect(entry.changes).toEqual([
        expect.objectContaining({
          label: "Region shapes",
          added: ["Marches from Conquest", "Marches off the map from 20"],
          removed: [],
        }),
      ]);
    });
  });

  describe("saving several regions at once", () => {
    // Values that rounding or a text format would change.
    const CORNER = { x: 0.1 + 0.2, y: 1 / 3 };
    const MOVED = { x: 0.7 / 3, y: 2 / 3 };
    const west = (corner: object) => [{ x: 0, y: 0 }, corner, { x: 0, y: 1 }];
    const east = (corner: object) => [{ x: 1, y: 0 }, { x: 1, y: 1 }, corner];

    /** West and East share a corner, which moves at the same event. */
    async function moveSharedCorner(eventBody: object = {}) {
      const treaty = await addEvent("Treaty", 10, eventBody);
      const id = {
        west: await addRegion("West", { shapes: [{ points: west(CORNER) }] }),
        east: await addRegion("East", { shapes: [{ points: east(CORNER) }] }),
      };
      const start = { eventId: treaty };
      const saved = await saveRegions(
        {
          id: id.west,
          shapes: [{ points: west(CORNER) }, { points: west(MOVED), start }],
        },
        {
          id: id.east,
          shapes: [{ points: east(CORNER) }, { points: east(MOVED), start }],
        },
      ).expect(200);
      return { saved, id };
    }

    const BEFORE = {
      East: [[null, east(CORNER)]],
      West: [[null, west(CORNER)]],
    };
    const AFTER = {
      East: [...BEFORE.East, [10, east(MOVED)]],
      West: [...BEFORE.West, [10, west(MOVED)]],
    };

    it("moves a shared corner of two regions in one history entry, exactly, and undoes both", async () => {
      const entries = () =>
        prisma.ledgerEntry.count({ where: { projectId, targetModel: "Map" } });
      const { saved } = await moveSharedCorner();
      // The map, three pins, two new regions, and the save of both.
      expect(await entries()).toBe(7);
      expect(shapesOf(await view())).toEqual(AFTER);

      await undo(saved.headers[HISTORY_HEADER]).expect(200);
      expect(shapesOf(await view())).toEqual(BEFORE);
    });

    it("draws a new region and changes another in one save", async () => {
      const id = await addRegion("West");

      const saved = await saveRegions(
        { id, color: "blue" },
        { name: "East", color: "teal", shapes: [{ points: TRIANGLE }] },
      ).expect(200);

      expect(
        (saved.body as MapRegion[]).map(({ name, color }) => [name, color]),
      ).toEqual([
        ["East", "teal"],
        ["West", "blue"],
      ]);
      await undo(saved.headers[HISTORY_HEADER]).expect(200);
      expect(drawn(await view()).regions).toEqual({ West: null });
    });

    it("saves nothing when one region was deleted, is on another map, or is refused", async () => {
      const id = await addRegion("West");
      const gone = await addRegion("Gone");
      await call("delete", `/maps/coast/regions/${gone}`).expect(200);
      await call("post", "/maps", { name: "Islands", imageId }).expect(201);
      const other = await call("patch", "/maps/islands/regions", {
        regions: [
          { name: "Atoll", color: "red", shapes: [{ points: TRIANGLE }] },
        ],
      }).expect(200);
      const elsewhere = (other.body as MapRegion[])[0]!.id;
      const change = { id, name: "Renamed" };

      const statuses = [];
      for (const second of [
        { id: gone, name: "X" },
        { id: elsewhere, name: "X" },
        { name: "East", color: "red" },
        { id, color: "blue" },
      ]) {
        statuses.push((await saveRegions(change, second)).status);
      }

      expect(statuses).toEqual([404, 404, 400, 400]);
      expect(drawn(await view()).regions).toEqual({ West: null });
      expect(
        await prisma.mapRegion.findUniqueOrThrow({ where: { id: elsewhere } }),
      ).toMatchObject({ name: "Atoll" });
    });

    it("hides both sides of a border that moves at a secret event, from players and the public, until it is shown", async () => {
      await moveSharedCorner({ secret: true });
      const player = await joinPlayer();

      for (const received of [await view(player), await publicView()]) {
        expect(shapesOf(received)).toEqual(BEFORE);
        expect(JSON.stringify(received)).not.toContain("Treaty");
      }

      const treaty = await prisma.timelineEvent.findFirstOrThrow({
        where: { projectId, name: "Treaty" },
      });
      await call("patch", `/timeline/${treaty.id}`, { secret: false }).expect(
        200,
      );
      for (const received of [await view(player), await publicView()]) {
        expect(shapesOf(received)).toEqual(AFTER);
      }
    });

    it("hides both sides of a border that moves after the story cutoff on the public wiki, with nothing that hints at it", async () => {
      await moveSharedCorner();
      const cutoff = { publicUntil: { date: "5", dateValue: 5 } };
      await call("put", "/timeline-config", cutoff).expect(200);
      const received = await publicView();

      expect(shapesOf(received)).toEqual(BEFORE);

      // The same response as if the later shapes had never been drawn.
      await saveRegions(
        ...(await view()).regions.map((region) => ({
          id: region.id,
          shapes: [{ id: region.shapes[0]!.id }],
        })),
      ).expect(200);
      const without = await publicView();
      expect(received).toEqual(without);
    });
  });

  describe("what a player and the public wiki receive", () => {
    /**
     * Cove's pin, a road, and a region on the secret layer "Caves", and the
     * region Marches on the open layer "Trade".
     */
    async function drawSecretLayer() {
      const caves = await addLayer("Caves", { secret: true });
      const trade = await addLayer("Trade", { shownAtFirst: false });
      await pin("cove", { layerId: caves });
      await addRoad("harbor", "cove");
      await addRoad("harbor", "inland", { layerId: caves });
      await addRegion("Reef", { layerId: caves });
      await addRegion("Marches", { layerId: trade });
      return caves;
    }

    const SHOWN = {
      layers: ["Trade"],
      pins: { Harbor: null, Inland: null },
      routes: {},
      regions: { Marches: "Trade" },
    };

    it("holds nothing of a secret layer: its name, its pins, roads on it or to its pins, and its regions", async () => {
      const caves = await drawSecretLayer();
      const player = await joinPlayer();

      for (const received of [await view(player), await publicView()]) {
        expect(drawn(received)).toEqual(SHOWN);
        // An open layer doesn't say that others can be secret.
        expect(received.layers).toEqual([
          { id: expect.any(String), name: "Trade", shownAtFirst: false },
        ]);
        expect(received.map.pinCount).toBe(2);
        expect(received.locations.map((place) => place.name)).toEqual([
          "Harbor",
          "Inland",
        ]);
        const text = JSON.stringify(received);
        expect(text).not.toContain(caves);
        expect(text).not.toContain("Caves");
        expect(text).not.toContain("Reef");
        expect(text).not.toContain("secret");
      }
    });

    it("holds no layer with nothing on it for them, which authors still get", async () => {
      await addLayer("Empty");
      const hidden = await addLayer("Smugglers");
      await call("patch", "/entities/cove", { secret: true }).expect(200);
      await pin("cove", { layerId: hidden });
      const player = await joinPlayer();

      expect(drawn(await view()).layers).toEqual(["Empty", "Smugglers"]);
      for (const received of [await view(player), await publicView()]) {
        expect(received.layers).toEqual([]);
      }
    });

    it("shows an author viewing the world as a player what the player receives", async () => {
      await drawSecretLayer();
      const player = await joinPlayer();

      const res = await call("get", "/maps/coast")
        .set(VIEW_AS_HEADER, player.memberId)
        .expect(200);

      expect(res.body).toEqual(await view(player));
    });

    it("counts only the pins they receive in the list of maps", async () => {
      await drawSecretLayer();
      const player = await joinPlayer();
      const counts = (body: { pinCount: number }[]) =>
        body.map((map) => map.pinCount);

      expect(counts((await call("get", "/maps").expect(200)).body)).toEqual([
        3,
      ]);
      expect(
        counts((await call("get", "/maps", undefined, player)).body),
      ).toEqual([2]);
      expect(counts((await wiki("/maps").expect(200)).body)).toEqual([2]);
    });

    it("leaves out a journey to or from a pin on a secret layer, and one whose own route is on it", async () => {
      const caves = await addLayer("Caves", { secret: true });
      await call("post", "/entities", {
        type: "CHARACTER",
        name: "Smuggler",
      }).expect(201);
      const journey = async (body: object) =>
        (
          await call("post", "/maps/coast/journeys", {
            travelerSlugs: ["smuggler"],
            waypoints: [],
            date: "1",
            ...body,
          }).expect(201)
        ).body as { eventId: string };
      const landing = await journey({
        fromSlug: "harbor",
        to: { slug: "cove" },
        dateValue: 1,
        endDateValue: 2,
      });
      const leaving = await journey({
        fromSlug: "cove",
        to: { slug: "inland" },
        dateValue: 3,
        endDateValue: 4,
      });
      const tunnel = await journey({
        fromSlug: "inland",
        to: { slug: "harbor" },
        dateValue: 5,
        endDateValue: 6,
        layerId: caves,
      });
      const open = await journey({
        fromSlug: "harbor",
        to: { slug: "inland" },
        dateValue: 7,
        endDateValue: 8,
      });
      await pin("cove", { layerId: caves });
      const player = await joinPlayer();
      const ids = (map: MapView) => map.events.map((event) => event.id);

      expect(ids(await view())).toEqual(
        [landing, leaving, tunnel, open].map((j) => j.eventId),
      );
      for (const received of [await view(player), await publicView()]) {
        expect(ids(received)).toEqual([open.eventId]);
        expect(received.routes.map((route) => route.eventId)).toEqual([
          open.eventId,
        ]);
        expect(
          new Set(received.visits.map((visit) => visit.source.id)),
        ).toEqual(new Set([open.eventId]));
      }
    });

    it("leaves out a region of a secret record until the record is shown", async () => {
      await call("post", "/entities", {
        type: "ORGANIZATION",
        name: "Night Court",
        secret: true,
      }).expect(201);
      await addRegion("Court lands", { entitySlug: "night-court" });
      const player = await joinPlayer();

      expect((await view(player)).regions).toEqual([]);
      expect((await publicView()).regions).toEqual([]);

      await call("patch", "/entities/night-court", { secret: false }).expect(
        200,
      );
      expect(drawn(await view(player)).regions).toEqual({
        "Court lands": null,
      });
      expect(drawn(await publicView()).regions).toEqual({
        "Court lands": null,
      });
    });

    it("leaves out a region that is on the map only from a secret event, or off it in every shape they get", async () => {
      const conquest = await addEvent("Conquest", 10, { secret: true });
      await addRegion("Conquered", {
        shapes: [
          { points: [] },
          { points: TRIANGLE, start: { eventId: conquest } },
        ],
      });
      const player = await joinPlayer();

      for (const received of [await view(player), await publicView()]) {
        expect(received.regions).toEqual([]);
        expect(JSON.stringify(received)).not.toMatch(/Conque/);
      }
    });

    it("leaves out a shape whose start the timeline can't place, which the author sees", async () => {
      const conquest = await addEvent("Conquest", 10);
      const later = [...TRIANGLE, { x: 0.1, y: 0.4 }];
      await addRegion("Marches", {
        shapes: [
          { points: TRIANGLE },
          { points: later, start: { eventId: conquest } },
        ],
      });
      // As a release that doesn't know shapes deletes the event.
      await prisma.timelineEvent.delete({ where: { id: conquest } });
      const player = await joinPlayer();

      const written = (await view()).regions[0]!.shapes;
      expect(written.map(({ at, points }) => [at, points])).toEqual([
        [null, TRIANGLE],
        [null, later],
      ]);
      expect(written[1]!.start).toMatchObject({ needsEvent: true });
      for (const received of [await view(player), await publicView()]) {
        expect(shapesOf(received)).toEqual({ Marches: [[null, TRIANGLE]] });
      }
    });

    it("names a region after the name its record goes by at the story cutoff", async () => {
      const founding = await addEvent("Founding", 1);
      const conquest = await addEvent("Conquest", 30);
      await call("post", "/entities", {
        type: "LOCATION",
        name: "New Empire",
        names: [
          {
            name: "Old Republic",
            start: { eventId: founding },
            end: { eventId: conquest },
          },
        ],
      }).expect(201);
      await addRegion("New Empire", { entitySlug: "new-empire" });
      await call("put", "/timeline-config", {
        publicUntil: { date: "10", dateValue: 10 },
      }).expect(200);

      const received = await publicView();

      expect(received.regions).toEqual([
        expect.objectContaining({
          name: "Old Republic",
          entity: expect.objectContaining({ name: "Old Republic" }),
        }),
      ]);
      expect(JSON.stringify(received)).not.toMatch(/new.empire/i);
    });

    it("doesn't tell a player whether a layer or region exists when they try to change it", async () => {
      const caves = await drawSecretLayer();
      const player = await joinPlayer();
      const tried = async (layerId: string) => {
        const res = await call(
          "patch",
          `/maps/coast/layers/${layerId}`,
          { name: "Mine" },
          player,
        );
        return [res.status, res.body.message];
      };

      const [status, message] = await tried(caves);

      expect(status).toBeGreaterThanOrEqual(400);
      expect([status, message]).toEqual(await tried("no-such-layer"));
      expect(await prisma.mapLayer.count({ where: { name: "Mine" } })).toBe(0);
    });

    it("shows a player who drew a secret layer as an author no trace of it in their history", async () => {
      const gm = await members.join(owner, slug, "AUTHOR", "Tomas");
      await call(
        "post",
        "/maps/coast/layers",
        { name: "Caves", secret: true },
        gm,
      ).expect(201);
      const entry = await prisma.ledgerEntry.findFirstOrThrow({
        where: { projectId, actorId: gm.userId, targetModel: "Map" },
      });
      await prisma.worldMember.update({
        where: { id: gm.memberId },
        data: { role: "PLAYER", isAdmin: false },
      });

      const list = await call("get", "/history", undefined, gm).expect(200);
      const single = await call("get", `/history/${entry.id}`, undefined, gm);
      const undone = await call(
        "post",
        `/history/${entry.id}/undo`,
        undefined,
        gm,
      );

      for (const res of [list, single, undone]) {
        expect(res.text).not.toContain("Caves");
      }
      expect(undone.status).toBeGreaterThanOrEqual(400);
      expect(await prisma.mapLayer.count()).toBe(1);
    });

    it("finds nothing by a secret layer's or its region's name in search", async () => {
      await drawSecretLayer();
      const player = await joinPlayer();

      for (const query of ["Caves", "Reef"]) {
        const found = await call(
          "get",
          `/search?q=${query}`,
          undefined,
          player,
        ).expect(200);
        // The response repeats at most the searched word.
        expect(JSON.stringify(found.body)).not.toMatch(/"name":"(Caves|Reef)"/);
        expect(JSON.stringify(found.body)).not.toContain("harbor to");
      }
    });

    it("shows what was on a secret layer once the layer is opened or deleted", async () => {
      const caves = await drawSecretLayer();
      const player = await joinPlayer();

      await call("patch", `/maps/coast/layers/${caves}`, {
        secret: false,
      }).expect(200);
      expect(drawn(await view(player))).toEqual({
        layers: ["Caves", "Trade"],
        pins: { Cove: "Caves", Harbor: null, Inland: null },
        routes: { "harbor to cove": null, "harbor to inland": "Caves" },
        regions: { Marches: "Trade", Reef: "Caves" },
      });

      await call("patch", `/maps/coast/layers/${caves}`, {
        secret: true,
      }).expect(200);
      expect(drawn(await view(player))).toEqual(SHOWN);

      await call("delete", `/maps/coast/layers/${caves}`).expect(200);
      const pins: MapPin[] = (await view(player)).pins;
      expect(pins.map((p) => p.name)).toEqual(["Cove", "Harbor", "Inland"]);
    });
  });

  it("deletes a world with its maps' layers and regions", async () => {
    const caves = await addLayer("Caves", { secret: true });
    await pin("cove", { layerId: caves });
    await addRegion("Reef", { layerId: caves, entitySlug: "cove" });

    await prisma.project.delete({ where: { id: projectId } });

    expect(await prisma.mapLayer.count()).toBe(0);
    expect(await prisma.mapRegion.count()).toBe(0);
    expect(await prisma.mapRegionShape.count()).toBe(0);
  });
});
