import {
  afterAll,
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
import { ApiKeysService } from "../api-keys/api-keys.service";
import { AccessChanges } from "../collab/access-changes";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";
import {
  worldMembersFixture,
  type Member,
  type Session,
} from "../test/world-members";

/**
 * The storyboard as a world's readers see it while "Readers can see the
 * storyboard" is on: what the public wiki shows. Everything they must not
 * see here is written with this word.
 */
const HIDDEN = "zqxhidden";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFElEQVR4nGM8ISfHAAZMEIqBgQEAEy4BCM4gtFgAAAAASUVORK5CYII=",
  "base64",
);

type Row = { id: string; slug: string };

describe("The storyboard for readers (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let fixture: ReturnType<typeof worldMembersFixture>;

  let owner: Session;
  let reader: Member;
  let projectId: string;
  let slug: string;
  let ids: Record<
    | "kael"
    | "harbor"
    | "storm"
    | "arc"
    | "landfall"
    | "tides"
    | "departure"
    | "setSail"
    | "logbook"
    | "entries"
    | "firstEntry",
    string
  >;
  /** The ids of everything a reader must not learn of. */
  let hiddenIds: string[];
  let pictures: { shown: string; unpublished: string };

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    process.env.BILLING_ENABLED = "false";
    process.env.QUESTS_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
    fixture = worldMembersFixture(app, prisma, module);
  });

  afterAll(async () => {
    delete process.env.COLLABORATION_ENABLED;
    delete process.env.QUESTS_ENABLED;
    await cleanDatabase(prisma);
    await app.close();
  });

  const world = (path: string) => `/v1/projects/${slug}${path}`;
  const get = (who: Session, path: string) =>
    fixture.as(who, "get", world(path));

  async function create(path: string, body: object): Promise<Row> {
    const res = await fixture.as(owner, "post", world(path)).send(body);
    expect({ path, status: res.status, body: res.body }).toMatchObject({
      status: 201,
    });
    return res.body as Row;
  }

  const change = (path: string, body: object) =>
    fixture.as(owner, "patch", world(path)).send(body).expect(200);

  const letReadersIn = (playersSeeStoryboard: boolean) =>
    change("", { playersSeeStoryboard });

  async function mcp(who: Session) {
    const { key } = await module
      .get(ApiKeysService)
      .create(projectId, who.userId, { name: "key", permissions: "READ_ONLY" });
    return new TestMcpClient(app, `/v1/mcp/${slug}`, key);
  }

  /** A map with the harbor and the secret cove pinned on it. */
  async function drawCoast(): Promise<string> {
    const pinned = await prisma.entity.findMany({
      where: { projectId, type: "LOCATION" },
    });
    const map = await prisma.map.create({
      data: {
        projectId,
        name: "Coast",
        slug: "coast",
        imageId: pictures.shown,
        width: 3,
        height: 2,
        placements: {
          create: pinned.map(({ id }) => ({
            entityId: id,
            x: id === ids.harbor ? 1 : 0,
            y: 1,
          })),
        },
      },
    });
    return map.id;
  }

  /** Tells the reader, and nobody else, about a secret record. */
  const reveal = (kind: "entity" | "event", id: string) =>
    change(`/knowledge/${kind}/${id}`, {
      set: [{ audience: "MEMBER", member: { id: reader.memberId } }],
    });

  async function upload(): Promise<string> {
    // Each upload is its own picture, though the bytes are the same.
    const res = await fixture
      .as(owner, "post", world("/images"))
      .attach("file", PNG, { filename: "p.png", contentType: "image/png" })
      .expect(201);
    return res.body.id as string;
  }

  beforeEach(async () => {
    await cleanDatabase(prisma);
    owner = await fixture.signIn("Dana");
    const project = await module
      .get(ProjectsService)
      .create(owner.userId, { name: "Saltmere" });
    ({ id: projectId, slug } = project);
    await prisma.project.update({
      where: { id: projectId },
      data: { publicUntilDate: "1500-01-01" },
    });
    reader = await fixture.join(owner, slug, "PLAYER", "Mira");
    await prisma.worldMember.update({
      where: { id: reader.memberId },
      data: { canConnectAi: true },
    });

    const kael = await create("/entities", { type: "CHARACTER", name: "Kael" });
    const harbor = await create("/entities", {
      type: "LOCATION",
      name: "Harbor",
    });
    const spy = await create("/entities", {
      type: "CHARACTER",
      name: `${HIDDEN} spy`,
      secret: true,
    });
    const cove = await create("/entities", {
      type: "LOCATION",
      name: `${HIDDEN} cove`,
      secret: true,
    });
    const storm = await create("/timeline", {
      name: "The storm",
      date: "1000-05-01",
    });
    const siege = await create("/timeline", {
      name: `${HIDDEN} siege`,
      date: "1800-01-01",
    });

    pictures = { shown: await upload(), unpublished: await upload() };

    const arc = await create("/storyboard/plotlines", {
      name: "The crossing",
      description: "Kael crosses the sea.",
      thematicStatement: "Home is a choice.",
    });
    const tides = await create("/storyboard/works", {
      title: "Tides",
      chronologicalOrder: 1,
      releaseOrder: 1,
      synopsis: `A voyage. ![Chart](image:${pictures.shown})`,
      status: "drafting",
    });
    const departure = await create(`/storyboard/works/${tides.slug}/chapters`, {
      title: "Departure",
      sequenceNumber: 1,
      notes: `${HIDDEN} chapter notes`,
    });
    const setSail = await create("/storyboard/scenes", {
      chapterId: departure.id,
      sequenceNumber: 1,
      title: "Setting sail",
      description: "Kael leaves the harbor.",
      content: `${HIDDEN} draft text ![Sketch](image:${pictures.unpublished})`,
      styleNotes: `${HIDDEN} style notes`,
      draftStatus: "revising",
      povCharacterSlug: "kael",
      characterSlugs: [spy.slug],
      locationSlugs: [harbor.slug, cove.slug],
      plotlineSlug: arc.slug,
      timelineEventId: storm.id,
    });
    const later = await create("/storyboard/scenes", {
      chapterId: departure.id,
      sequenceNumber: 2,
      title: `${HIDDEN} later scene`,
      description: `${HIDDEN} later summary`,
      locationSlugs: [harbor.slug],
      characterSlugs: [kael.slug],
      timelineEventId: siege.id,
    });
    const logbook = await create("/storyboard/works", {
      title: "Logbook",
      chronologicalOrder: 2,
      releaseOrder: 2,
    });
    await change(`/storyboard/works/${logbook.slug}`, {
      publishManuscript: true,
    });
    const entries = await create(`/storyboard/works/${logbook.slug}/chapters`, {
      title: "Entries",
      sequenceNumber: 1,
    });
    const firstEntry = await create("/storyboard/scenes", {
      chapterId: entries.id,
      sequenceNumber: 1,
      title: "First entry",
      content: "Fair winds today.",
      draftStatus: "final",
    });
    const points = `/storyboard/plotlines/${arc.slug}/points`;
    const landfall = await create(points, {
      sequenceNumber: 1,
      title: "Landfall",
      description: "They see land.",
      guidance: `${HIDDEN} guidance`,
      entitySlugs: ["kael", spy.slug],
      locationSlug: cove.slug,
      sceneId: setSail.id,
      timelineEventId: storm.id,
    });
    const laterPoint = await create(points, {
      sequenceNumber: 2,
      title: `${HIDDEN} twist`,
      sceneId: later.id,
    });
    const structure = await create("/storyboard/structures", {
      name: `${HIDDEN} structure`,
      plotlineSlug: arc.slug,
    });

    ids = {
      kael: kael.id,
      harbor: harbor.id,
      storm: storm.id,
      arc: arc.id,
      landfall: landfall.id,
      tides: tides.id,
      departure: departure.id,
      setSail: setSail.id,
      logbook: logbook.id,
      entries: entries.id,
      firstEntry: firstEntry.id,
    };
    hiddenIds = [
      spy.id,
      cove.id,
      siege.id,
      later.id,
      laterPoint.id,
      structure.id,
    ];
  });

  const kael = () => entityRef(ids.kael, "Kael", "CHARACTER");
  const harbor = () => entityRef(ids.harbor, "Harbor", "LOCATION");
  const entityRef = (id: string, name: string, type: string) => ({
    id,
    name,
    slug: name.toLowerCase(),
    type,
    summary: null,
    imageUrl: null,
    imageCrop: null,
  });

  /** The storyboard's pages, exactly as a reader gets them. */
  const expectedPages = () => ({
    storyboard: {
      plotlines: [
        {
          id: ids.arc,
          name: "The crossing",
          slug: "the-crossing",
          description: "Kael crosses the sea.",
          thematicStatement: "Home is a choice.",
          plotPoints: [
            {
              id: ids.landfall,
              title: "Landfall",
              label: null,
              description: "They see land.",
              sequenceNumber: 1,
              entities: [{ entity: kael() }],
            },
          ],
        },
      ],
      works: [
        {
          id: ids.tides,
          title: "Tides",
          slug: "tides",
          synopsis: `A voyage. ![Chart](image:${pictures.shown})`,
          status: "drafting",
          format: "NOVEL",
          chronologicalOrder: 1,
          releaseOrder: 1,
          chapters: [
            {
              id: ids.departure,
              title: "Departure",
              sequenceNumber: 1,
              scenes: [
                {
                  id: ids.setSail,
                  title: "Setting sail",
                  sequenceNumber: 1,
                  characters: [{ entity: kael() }],
                  location: harbor(),
                  locations: [harbor()],
                },
              ],
            },
          ],
        },
        {
          id: ids.logbook,
          title: "Logbook",
          slug: "logbook",
          synopsis: null,
          status: "concept",
          format: "NOVEL",
          chronologicalOrder: 2,
          releaseOrder: 2,
          chapters: [
            {
              id: ids.entries,
              title: "Entries",
              sequenceNumber: 1,
              scenes: [
                {
                  id: ids.firstEntry,
                  title: "First entry",
                  sequenceNumber: 1,
                  characters: [],
                  location: null,
                  locations: [],
                },
              ],
            },
          ],
        },
      ],
    },
    plotline: {
      id: ids.arc,
      name: "The crossing",
      slug: "the-crossing",
      description: "Kael crosses the sea.",
      thematicStatement: "Home is a choice.",
      parentPlotline: null,
      childPlotlines: [],
      plotPoints: [
        {
          id: ids.landfall,
          title: "Landfall",
          label: null,
          description: "They see land.",
          sequenceNumber: 1,
          entities: [{ entity: kael() }],
          location: null,
          scene: {
            id: ids.setSail,
            title: "Setting sail",
            sequenceNumber: 1,
            chapter: {
              id: ids.departure,
              title: "Departure",
              sequenceNumber: 1,
              work: { title: "Tides", slug: "tides", format: "NOVEL" },
            },
          },
          timelineEvent: {
            id: ids.storm,
            name: "The storm",
            date: "1000-05-01",
          },
        },
      ],
    },
    unpublishedWork: {
      id: ids.tides,
      title: "Tides",
      slug: "tides",
      synopsis: `A voyage. ![Chart](image:${pictures.shown})`,
      status: "drafting",
      format: "NOVEL",
      chronologicalOrder: 1,
      releaseOrder: 1,
      publishManuscript: false,
      chapters: [
        {
          id: ids.departure,
          title: "Departure",
          sequenceNumber: 1,
          scenes: [
            {
              id: ids.setSail,
              title: "Setting sail",
              sequenceNumber: 1,
              description: "Kael leaves the harbor.",
              characters: [
                {
                  isPov: true,
                  role: null,
                  entity: { ...kael(), displayName: null, age: null },
                },
              ],
              location: harbor(),
              locations: [harbor()],
              plotline: { name: "The crossing", slug: "the-crossing" },
              plotlines: [{ name: "The crossing", slug: "the-crossing" }],
              timelineEvent: {
                id: ids.storm,
                name: "The storm",
                date: "1000-05-01",
                dateValue: null,
                endDate: null,
                endDateValue: null,
                dateWritten: null,
                endDateWritten: null,
              },
            },
          ],
        },
      ],
    },
    publishedWork: {
      id: ids.logbook,
      title: "Logbook",
      slug: "logbook",
      synopsis: null,
      status: "concept",
      format: "NOVEL",
      chronologicalOrder: 2,
      releaseOrder: 2,
      publishManuscript: true,
      chapters: [
        {
          id: ids.entries,
          title: "Entries",
          sequenceNumber: 1,
          scenes: [
            {
              id: ids.firstEntry,
              title: "First entry",
              sequenceNumber: 1,
              description: null,
              characters: [],
              location: null,
              locations: [],
              plotline: null,
              plotlines: [],
              timelineEvent: null,
              content: "Fair winds today.",
              wordCount: 3,
            },
          ],
        },
      ],
    },
  });

  /** A page as an MCP tool sends it, which leaves out empty values. */
  const withoutNulls = (page: unknown): unknown =>
    JSON.parse(
      JSON.stringify(page, (_key, value: unknown) => value ?? undefined),
    );

  const PAGES = {
    storyboard: "/storyboard/reader",
    plotline: "/storyboard/reader/plotlines/the-crossing",
    unpublishedWork: "/storyboard/reader/works/tides",
    publishedWork: "/storyboard/reader/works/logbook",
  } as const;

  /** Each page's status and body. */
  async function pagesReadBy(who: Session, viewAs?: string) {
    const read = async (path: string) => {
      const req = get(who, path);
      if (viewAs) req.set("Loreum-View-As", viewAs);
      const { status, body } = await req;
      return { status, body: body as unknown };
    };
    return {
      storyboard: await read(PAGES.storyboard),
      plotline: await read(PAGES.plotline),
      unpublishedWork: await read(PAGES.unpublishedWork),
      publishedWork: await read(PAGES.publishedWork),
    };
  }

  const answered = (pages: ReturnType<typeof expectedPages>) =>
    Object.fromEntries(
      Object.entries(pages).map(([page, body]) => [
        page,
        { status: 200, body },
      ]),
    );

  const NOT_FOUND = {
    status: 404,
    body: { error: "Not Found", message: "Not found", statusCode: 404 },
  };

  it("shows a reader the plotlines, works, chapters, scene summaries, and published text, and nothing secret or later", async () => {
    await letReadersIn(true);

    expect(await pagesReadBy(reader)).toEqual(answered(expectedPages()));
  });

  it("shows an author who views the world as a reader the same", async () => {
    await letReadersIn(true);

    expect(await pagesReadBy(owner, reader.memberId)).toEqual(
      answered(expectedPages()),
    );
  });

  /** A work whose first scenes, and whole first chapter, come later. */
  async function ashes() {
    const siege = await create("/timeline", {
      name: `${HIDDEN} battle`,
      date: "1900-01-01",
    });
    const work = await create("/storyboard/works", {
      title: "Ashes",
      chronologicalOrder: 3,
      releaseOrder: 3,
    });
    const chapter = (title: string, sequenceNumber: number) =>
      create(`/storyboard/works/${work.slug}/chapters`, {
        title,
        sequenceNumber,
      });
    const fall = await chapter(`${HIDDEN} fall`, 1);
    const embers = await chapter("Embers", 2);
    const scene = (chapterId: string, body: object) =>
      create("/storyboard/scenes", { chapterId, ...body });
    await scene(fall.id, { sequenceNumber: 1, timelineEventId: siege.id });
    await scene(embers.id, { sequenceNumber: 1, timelineEventId: siege.id });
    const glow = await scene(embers.id, {
      sequenceNumber: 2,
      description: "[[Kael]] sees a light.",
    });
    await create(`/storyboard/plotlines/the-crossing/points`, {
      sequenceNumber: 3,
      title: "A light",
      sceneId: glow.id,
    });
    return { embers, glow };
  }

  it("leaves out a chapter whose scenes all come later, and numbers what is left without a gap", async () => {
    await letReadersIn(true);
    await change("", { visibility: "PUBLIC" });
    const { embers, glow } = await ashes();
    const connection = await mcp(reader);
    const wiki = async <T>(path: string) =>
      (
        await request(app.getHttpServer())
          .get(`/v1/worlds/${slug}${path}`)
          .expect(200)
      ).body as T;
    type Chapter = {
      id: string;
      title: string;
      sequenceNumber: number;
      scenes: { id: string; sequenceNumber: number }[];
    };
    const numbered = (chapters: Chapter[]) =>
      chapters.map(({ id, title, sequenceNumber, scenes }) => ({
        id,
        title,
        sequenceNumber,
        scenes: scenes.map((scene) => [scene.id, scene.sequenceNumber]),
      }));
    const expected = [
      {
        id: embers.id,
        title: "Embers",
        sequenceNumber: 1,
        scenes: [[glow.id, 1]],
      },
    ];
    const ofAshes = ({ works }: { works: { slug: string }[] }) =>
      works.find((work) => work.slug === "ashes") as unknown as {
        chapters: Chapter[];
      };
    const pages: { chapters: Chapter[] }[] = [
      await wiki("/works/ashes"),
      ofAshes(await wiki("/storyboard")),
      (await get(reader, "/storyboard/reader/works/ashes")).body,
      (
        await connection.call<{ chapters: Chapter[] }>("get_work", {
          workSlug: "ashes",
        })
      ).data,
    ];
    const plotline = await wiki<{
      plotPoints: {
        title: string;
        scene: { sequenceNumber: number; chapter: { sequenceNumber: number } };
      }[];
    }>("/plotlines/the-crossing");
    const light = plotline.plotPoints.find(({ title }) => title === "A light")!;
    const index =
      await wiki<{ id: string; title: string; label: string }[]>(
        "/search-index",
      );
    const entry = index.find(({ id }) => id === glow.id)!;
    const links = await get(
      reader,
      `/references/backlinks?targetModel=Entity&targetId=${ids.kael}`,
    ).expect(200);

    for (const { chapters } of pages) {
      expect(numbered(chapters)).toEqual(expected);
    }
    expect([
      light.scene.sequenceNumber,
      light.scene.chapter.sequenceNumber,
    ]).toEqual([1, 1]);
    expect([entry.title, entry.label]).toEqual(["Scene 1", "Ashes, chapter 1"]);
    expect(
      links.body.map(
        (link: { source: { title: string } }) => link.source.title,
      ),
    ).toEqual(["Scene 1"]);
    expect((await get(reader, `/search?q=${HIDDEN}`)).body.total).toBe(0);
  });

  it("gives no age or name from a secret event for the characters of its scene", async () => {
    await letReadersIn(true);
    await change("", { visibility: "PUBLIC" });
    const birth = await create("/timeline", {
      name: "A birth",
      date: "1170-01-01",
    });
    const tryst = await create("/timeline", {
      name: `${HIDDEN} tryst`,
      date: "1200-01-01",
      secret: true,
    });
    await create("/entities", {
      type: "CHARACTER",
      name: "Ada",
      statuses: [{ status: "Born", eventId: birth.id }],
      names: [
        {
          name: "Ada the Bold",
          start: { date: "1190-01-01" },
          end: { date: "1210-01-01" },
        },
      ],
    });
    const scene = await create("/storyboard/scenes", {
      chapterId: ids.departure,
      sequenceNumber: 3,
      title: "A meeting",
      povCharacterSlug: "ada",
      timelineEventId: tryst.id,
    });
    const shown = (page: { chapters: { scenes: { id: string }[] }[] }) =>
      page.chapters[0]!.scenes.find(({ id }) => id === scene.id);
    const wiki = await request(app.getHttpServer())
      .get(`/v1/worlds/${slug}/works/tides`)
      .expect(200);
    const workspace = await get(reader, PAGES.unpublishedWork).expect(200);

    for (const { body } of [wiki, workspace]) {
      expect(shown(body)).toMatchObject({
        timelineEvent: null,
        characters: [{ entity: { name: "Ada", displayName: null, age: null } }],
      });
    }
  });

  it("shows the same as the world's public wiki", async () => {
    await letReadersIn(true);
    await change("", { visibility: "PUBLIC" });
    const wiki = async (path: string) =>
      (
        await request(app.getHttpServer())
          .get(`/v1/worlds/${slug}${path}`)
          .expect(200)
      ).body as unknown;

    expect({
      storyboard: await wiki("/storyboard"),
      plotline: await wiki("/plotlines/the-crossing"),
      unpublishedWork: await wiki("/works/tides"),
      publishedWork: await wiki("/works/logbook"),
    }).toEqual(
      Object.fromEntries(
        Object.entries(await pagesReadBy(reader)).map(([page, { body }]) => [
          page,
          body,
        ]),
      ),
    );
  });

  it("is off in a new world, where every page is not found", async () => {
    const all = {
      storyboard: NOT_FOUND,
      plotline: NOT_FOUND,
      unpublishedWork: NOT_FOUND,
      publishedWork: NOT_FOUND,
    };

    expect(await pagesReadBy(reader)).toEqual(all);
    expect(await pagesReadBy(owner, reader.memberId)).toEqual(all);
  });

  it("closes on the next request after it is turned off", async () => {
    await letReadersIn(true);
    const connection = await mcp(reader);
    expect((await get(reader, PAGES.storyboard)).status).toBe(200);
    expect((await connection.call("get_storyboard")).ok).toBe(true);

    await letReadersIn(false);

    expect((await get(reader, PAGES.storyboard)).status).toBe(404);
    expect((await get(reader, "/search?q=sail&types=scene")).body).toEqual({
      query: "sail",
      results: [],
      total: 0,
      counts: {},
    });
    expect((await connection.call("get_storyboard")).ok).toBe(false);
  });

  it("keeps the authors' own storyboard from readers", async () => {
    await letReadersIn(true);

    for (const path of [
      "/storyboard",
      "/storyboard/plotlines",
      "/storyboard/plotlines/the-crossing",
      "/storyboard/works/tides",
      `/storyboard/scenes?chapterId=${ids.departure}`,
      `/storyboard/scenes/${ids.setSail}`,
      "/storyboard/structures",
    ]) {
      expect({ path, status: (await get(reader, path)).status }).toEqual({
        path,
        status: 403,
      });
    }
    await fixture
      .as(reader, "patch", world(`/storyboard/scenes/${ids.setSail}`))
      .send({ title: "Mine" })
      .expect(403);
  });

  it("answers the same for a work that is missing and a reader's own guess", async () => {
    await letReadersIn(true);

    const { status, body } = await get(
      reader,
      "/storyboard/reader/works/no-such-work",
    );

    expect({ status, body }).toEqual(NOT_FOUND);
  });

  it("keeps a secret character out of the story for a reader it was revealed to", async () => {
    await letReadersIn(true);
    const spy = await prisma.entity.findFirstOrThrow({
      where: { projectId, name: `${HIDDEN} spy` },
    });
    await prisma.characterAssignment.create({
      data: { projectId, entityId: spy.id, memberId: reader.memberId },
    });
    // The reader does see the record itself.
    await get(reader, `/entities/${spy.slug}`).expect(200);

    expect(await pagesReadBy(reader)).toEqual(answered(expectedPages()));
  });

  describe("search", () => {
    const found = async (who: Session, q: string) =>
      (await get(who, `/search?types=scene&q=${q}`).expect(200)).body as {
        results: object[];
        total: number;
        counts: object;
      };

    it("finds a scene by its title and shows its summary", async () => {
      await letReadersIn(true);

      expect(await found(reader, "sail")).toEqual({
        query: "sail",
        results: [
          {
            kind: "scene",
            id: ids.setSail,
            name: "Setting sail",
            detail: "Tides › Departure",
            parentSlug: "tides",
            excerpt: "Kael leaves the harbor.",
            marks: { name: [[8, 12]] },
          },
        ],
        total: 1,
        counts: { scene: 1 },
      });
    });

    it("finds a published text and not an unpublished one, or a later scene", async () => {
      await letReadersIn(true);

      expect(await found(reader, "winds")).toEqual({
        query: "winds",
        results: [
          {
            kind: "scene",
            id: ids.firstEntry,
            name: "First entry",
            detail: "Logbook › Entries",
            parentSlug: "logbook",
            excerpt: "Fair winds today.",
            marks: { excerpt: [[5, 10]] },
          },
        ],
        total: 1,
        counts: { scene: 1 },
      });
      expect(await found(reader, HIDDEN)).toEqual({
        query: HIDDEN,
        results: [],
        total: 0,
        counts: {},
      });
    });

    it("finds the rest of the story, without notes, guidance, or drafts", async () => {
      await letReadersIn(true);
      const kindsFor = async (q: string) =>
        (
          (await get(reader, `/search?q=${q}`).expect(200)).body as {
            counts: object;
          }
        ).counts;

      expect(await kindsFor("crossing")).toEqual({ plotline: 1 });
      expect(await kindsFor("landfall")).toEqual({ plot_point: 1 });
      expect(await kindsFor("departure")).toEqual({ chapter: 1 });
      expect(await kindsFor("tides")).toEqual({ work: 1 });
      expect(await kindsFor(HIDDEN)).toEqual({});
    });

    it("shows no unpublished text under a scene found by its title or listed", async () => {
      await letReadersIn(true);
      await change(`/storyboard/scenes/${ids.setSail}`, { description: null });
      const excerpts = async (q: string) =>
        (await found(reader, q)).results.map((result) => {
          const { name, excerpt } = result as { name: string; excerpt: string };
          return [name, excerpt];
        });

      expect(await excerpts("sail")).toEqual([["Setting sail", null]]);
      expect((await excerpts("")).sort()).toEqual([
        ["First entry", "Fair winds today."],
        ["Setting sail", null],
      ]);
    });

    it("finds no scene while the storyboard is closed to readers", async () => {
      expect(await found(reader, "sail")).toEqual({
        query: "sail",
        results: [],
        total: 0,
        counts: {},
      });
      expect(await found(reader, "winds")).toEqual({
        query: "winds",
        results: [],
        total: 0,
        counts: {},
      });
    });
  });

  it("lists scenes and plot points that mention a record only while readers may open them", async () => {
    await change(`/storyboard/scenes/${ids.setSail}`, {
      description: "[[Kael]] leaves the harbor.",
      content: `[[Kael]] and ${HIDDEN} draft text.`,
    });
    const mentions = async () =>
      (
        await get(
          reader,
          `/references/backlinks?targetModel=Entity&targetId=${ids.kael}`,
        ).expect(200)
      ).body as unknown;
    const closed = await mentions();

    await letReadersIn(true);

    expect(closed).toEqual([]);
    expect(await mentions()).toEqual([
      {
        source: {
          model: "Scene",
          id: ids.setSail,
          title: "Setting sail",
          slug: null,
          entityType: null,
          itemTypeSlug: null,
          parent: {
            model: "Work",
            id: ids.tides,
            title: "Tides",
            slug: "tides",
            format: "NOVEL",
          },
        },
        mentions: [
          { field: "description", snippet: "[[Kael]] leaves the harbor." },
        ],
      },
    ]);
  });

  it("shows the story's scenes on a map only while readers may open the storyboard", async () => {
    await drawCoast();
    const scenes = async () =>
      (await get(reader, "/maps/coast").expect(200)).body.scenes as {
        id: string;
        title: string;
        entityIds: string[];
      }[];
    const closed = await scenes();

    await letReadersIn(true);

    expect(closed).toEqual([]);
    expect(
      (await scenes()).map(({ id, title, entityIds }) => ({
        id,
        title,
        entityIds,
      })),
    ).toEqual([
      { id: ids.setSail, title: "Setting sail", entityIds: [ids.kael] },
    ]);
  });

  it("keeps places, characters, and events revealed to a reader out of the story's scenes on a map", async () => {
    await letReadersIn(true);
    const mapId = await drawCoast();
    const mutiny = await create("/timeline", {
      name: `${HIDDEN} mutiny`,
      date: "1100-01-01",
      secret: true,
    });
    const [spy, cove] = await Promise.all(
      [`${HIDDEN} spy`, `${HIDDEN} cove`].map((name) =>
        prisma.entity.findFirstOrThrow({ where: { projectId, name } }),
      ),
    );
    await create("/storyboard/scenes", {
      chapterId: ids.departure,
      sequenceNumber: 3,
      title: "Ashore",
      locationSlugs: [cove!.slug],
      characterSlugs: ["kael"],
      timelineEventId: ids.storm,
    });
    await create("/storyboard/scenes", {
      chapterId: ids.departure,
      sequenceNumber: 4,
      title: "Unrest",
      locationSlugs: ["harbor"],
      characterSlugs: ["kael"],
      timelineEventId: mutiny.id,
    });
    await reveal("entity", spy!.id);
    await reveal("entity", cove!.id);
    await reveal("event", mutiny.id);
    const connection = await mcp(reader);
    // The reader does see the records themselves.
    await get(reader, `/entities/${spy!.slug}`).expect(200);
    await get(reader, `/timeline/${mutiny.id}`).expect(200);

    const { body } = await get(reader, "/maps/coast").expect(200);
    const { data } = await connection.call("get_map", {
      mapSlug: "coast",
      at: 1001,
      within: 200,
      entitySlug: "kael",
    });

    // The storm is on 1 May 1000.
    const stormAt = expect.closeTo(1000.33, 2) as number;
    const summary = {
      id: mapId,
      slug: "coast",
      name: "Coast",
      imageId: pictures.shown,
      width: 3,
      height: 2,
      location: null,
      distanceAcross: null,
      distanceUnit: null,
      pinCount: 2,
    };
    const pin = (id: string, name: string, pinSlug: string, x: number) => ({
      entityId: id,
      name,
      slug: pinSlug,
      x,
      y: 1,
      waypoint: false,
      maps: [],
    });
    const covePin = pin(cove!.id, cove!.name, cove!.slug, 0);
    const harborPin = pin(ids.harbor, "Harbor", "harbor", 1);
    const setSail = { kind: "scene", id: ids.setSail };
    expect(body).toEqual({
      map: summary,
      calendar: {
        timelineMode: "standard",
        timelineStart: null,
        timelineEnd: null,
        timelineLabelPrefix: null,
        timelineLabelSuffix: null,
        timelineBeforeZeroPrefix: null,
        timelineBeforeZeroSuffix: null,
        timelineCalendar: null,
        timelineZeroSide: "after",
        mapRange: null,
      },
      range: {
        start: expect.closeTo(999.33, 2),
        end: expect.closeTo(1001.33, 2),
      },
      eras: [],
      layers: [],
      pins: [
        { ...harborPin, layerId: null },
        { ...covePin, layerId: null },
      ],
      routes: [],
      regions: [],
      events: [],
      scenes: [
        {
          id: ids.setSail,
          title: "Setting sail",
          at: stormAt,
          locationId: ids.harbor,
          work: { slug: "tides", title: "Tides" },
          entityIds: [ids.kael],
        },
      ],
      visits: [
        {
          entityId: ids.kael,
          locationId: ids.harbor,
          at: stormAt,
          source: setSail,
          journey: null,
        },
      ],
      travelers: [
        {
          id: ids.kael,
          slug: "kael",
          name: "Kael",
          type: "CHARACTER",
          deaths: [],
        },
      ],
      locations: [
        { id: ids.harbor, name: "Harbor", slug: "harbor" },
        { id: cove!.id, name: cove!.name, slug: cove!.slug },
      ],
    });
    const atHarbor = {
      location: "Harbor",
      locationSlug: "harbor",
      onThisMap: true,
    };
    expect(data).toEqual({
      map: withoutNulls(summary),
      layers: [],
      pins: [harborPin, covePin],
      regions: [],
      routes: [],
      journeys: [],
      eventCount: 0,
      sceneCount: 1,
      at: {
        position: 1001,
        positions: [
          {
            entity: "Kael",
            entitySlug: "kael",
            ...atHarbor,
            since: stormAt,
            because: { ...setSail, name: "Setting sail" },
            dead: false,
          },
        ],
        events: [],
        scenes: [
          {
            id: ids.setSail,
            title: "Setting sail",
            at: stormAt,
            work: "Tides",
            ...atHarbor,
          },
        ],
      },
      travel: {
        entity: "Kael",
        path: [
          {
            at: stormAt,
            ...atHarbor,
            because: { ...setSail, name: "Setting sail" },
          },
        ],
      },
    });
  });

  it("exports the setting with the world", async () => {
    await letReadersIn(true);

    const { body } = await get(owner, "/export").expect(200);

    expect(body.project.playersSeeStoryboard).toBe(true);
  });

  it("opens a picture of the story to a reader, except one in an unpublished text", async () => {
    const status = async (id: string) =>
      (await fixture.as(reader, "get", `/v1/images/${id}`)).status;
    const closed = await status(pictures.shown);

    await letReadersIn(true);

    expect({
      closed,
      shown: await status(pictures.shown),
      unpublished: await status(pictures.unpublished),
    }).toEqual({ closed: 404, shown: 200, unpublished: 404 });
  });

  it("keeps the history of the storyboard from a reader who wrote it as an author", async () => {
    await letReadersIn(true);
    await prisma.ledgerEntry.updateMany({
      where: { projectId },
      data: { actorUserId: reader.userId },
    });

    const { body } = await get(reader, "/history?limit=200").expect(200);
    const models = (body.entries as { targetModel: string }[]).map(
      (entry) => entry.targetModel,
    );

    // Kael, the harbor, and the storm; the other three records are hidden.
    expect(models.sort()).toEqual(["Entity", "Entity", "TimelineEvent"]);
  });

  describe("a reader's AI connection", () => {
    const STORY_TOOLS = [
      "get_storyboard",
      "get_plotline",
      "get_work",
      "get_scene_manuscript",
    ];

    it("reads the same story, and a published scene's text", async () => {
      await letReadersIn(true);
      const connection = await mcp(reader);
      const pages = expectedPages();
      const { chapters, ...logbook } = pages.publishedWork;

      expect((await connection.call("get_storyboard")).data).toEqual(
        withoutNulls(pages.storyboard),
      );
      expect(
        (
          await connection.call("get_plotline", {
            plotlineSlug: "the-crossing",
          })
        ).data,
      ).toEqual(withoutNulls(pages.plotline));
      expect(
        (await connection.call("get_work", { workSlug: "tides" })).data,
      ).toEqual(withoutNulls(pages.unpublishedWork));
      const [chapter] = chapters;
      const [scene] = chapter!.scenes;
      const entry: Partial<NonNullable<typeof scene>> = { ...scene };
      delete entry.content;
      delete entry.wordCount;
      expect(
        (await connection.call("get_work", { workSlug: "logbook" })).data,
      ).toEqual(
        withoutNulls({
          ...logbook,
          chapters: [{ ...chapter, scenes: [entry] }],
        }),
      );
      expect(
        (
          await connection.call("get_scene_manuscript", {
            sceneId: ids.firstEntry,
          })
        ).data,
      ).toEqual({
        sceneId: ids.firstEntry,
        title: "First entry",
        chapter: { id: ids.entries, title: "Entries" },
        work: { slug: "logbook", title: "Logbook" },
        wordCount: 3,
        totalCharacters: 17,
        offset: 0,
        text: "Fair winds today.",
      });
    });

    it("fetches a scene as the wiki shows it", async () => {
      await letReadersIn(true);
      const connection = await mcp(reader);

      const { data } = await connection.call<{ text: string }>("fetch", {
        id: `scene:${ids.setSail}`,
      });

      expect(data.text).toBe(
        "# Setting sail\n\nTides › Departure\nLocation: Harbor\nPlotline: The crossing\nCharacters: Kael (POV)\n## Summary\n\nKael leaves the harbor.\n",
      );
    });

    it("refuses an unpublished text and a later scene", async () => {
      await letReadersIn(true);
      const connection = await mcp(reader);
      const later = await prisma.scene.findFirstOrThrow({
        where: { projectId, title: `${HIDDEN} later scene` },
      });

      for (const [tool, args] of [
        ["get_scene_manuscript", { sceneId: ids.setSail }],
        ["get_scene_manuscript", { sceneId: later.id }],
        ["fetch", { id: `scene:${later.id}` }],
      ] as const) {
        const { ok, text } = await connection.call(tool, args);
        expect({ tool, ok }).toEqual({ tool, ok: false });
        expect(text).not.toContain(HIDDEN);
      }
    });

    it("has the storyboard's tools only while readers may open it", async () => {
      const connection = await mcp(reader);
      const offered = async () =>
        (await connection.listTools()).filter((tool) =>
          [...STORY_TOOLS, "list_scenes", "list_plot_structures"].includes(
            tool,
          ),
        );
      const closed = await offered();
      const fetched = await connection.call("fetch", {
        id: `scene:${ids.setSail}`,
      });

      await letReadersIn(true);

      expect({ closed, fetched: fetched.ok, open: await offered() }).toEqual({
        closed: [],
        fetched: false,
        open: STORY_TOOLS,
      });
    });

    it("counts the plotlines and works only while readers may open them", async () => {
      const connection = await mcp(reader);
      const counts = async () => {
        const { data } = await connection.call<{
          counts: { plotlines: number; works: number };
        }>("get_project");
        const { plotlines, works } = data.counts;
        return { plotlines, works };
      };
      const closed = await counts();

      await letReadersIn(true);

      expect({ closed, open: await counts() }).toEqual({
        closed: { plotlines: 0, works: 0 },
        open: { plotlines: 1, works: 2 },
      });
    });
  });

  it("gives no answer to a reader that names anything hidden", async () => {
    await letReadersIn(true);
    await drawCoast();
    // One of each kind that the reader sees, and one hidden from them.
    await create("/lore", {
      title: "Sea lore",
      content: "[[Kael]] and the tides.",
      tags: ["sea"],
    });
    await create("/lore", {
      title: `${HIDDEN} lore`,
      content: `${HIDDEN} words`,
      tags: [`${HIDDEN} tag`],
      secret: true,
    });
    // A story has no quests.
    await change("", { kind: "VIDEO_GAME" });
    await create("/quests", {
      name: "Reach the shore",
      shownToPlayers: true,
      chapterId: ids.departure,
    });
    await create("/quests", { name: `${HIDDEN} quest` });
    const answers: Record<string, string> = {};
    for (const path of [
      "",
      ...Object.values(PAGES),
      "/entities",
      "/entities/kael",
      "/entities/harbor",
      "/timeline",
      "/relationships",
      "/galaxy",
      "/maps",
      "/maps/coast",
      "/summary",
      "/lore",
      "/lore/sea-lore",
      "/quests",
      "/quests/reach-the-shore",
      "/tags",
      "/tags/sea",
      "/entities/kael/images",
      "/entities/harbor/images",
      "/history?limit=200",
      // Part of the word, since the answer repeats the query.
      `/search?q=${HIDDEN.slice(0, 5)}`,
      "/search?q=a",
      `/references/backlinks?targetModel=Entity&targetId=${ids.kael}`,
    ]) {
      const res = await get(reader, path);
      expect({ path, status: res.status }).toEqual({ path, status: 200 });
      answers[path] = res.text;
    }
    const connection = await mcp(reader);
    for (const [tool, args] of [
      ["get_storyboard", {}],
      ["get_plotline", { plotlineSlug: "the-crossing" }],
      ["get_work", { workSlug: "tides" }],
      ["get_scene_manuscript", { sceneId: ids.setSail }],
      ["search_project", { query: HIDDEN.slice(0, 5) }],
      ["search", { query: "sail" }],
      ["fetch", { id: `scene:${ids.setSail}` }],
      ["get_project", {}],
      ["list_maps", {}],
      ["get_map", { mapSlug: "coast", at: 1001, within: 1000 }],
      ["list_quests", {}],
      ["list_lore_articles", {}],
      ["list_tags", {}],
    ] as const) {
      answers[tool] = (await connection.call(tool, args)).text;
    }

    for (const [from, answer] of Object.entries(answers)) {
      const found = [HIDDEN, pictures.unpublished, ...hiddenIds].filter(
        (trace) => answer.includes(trace),
      );
      expect({ from, found }).toEqual({ from, found: [] });
    }
  });

  it("asks open pages to check again when the setting is sent, alone or with other changes", async () => {
    const publish = vi.spyOn(module.get(AccessChanges), "publish");

    await letReadersIn(true);
    await change("", { playersSeeStoryboard: false, description: "A sea." });
    await change("", { usePronouns: true });

    expect(publish.mock.calls).toEqual([[{ projectId }], [{ projectId }]]);
    publish.mockRestore();
  });

  it("refuses the setting from a reader and leaves it as it was", async () => {
    await fixture
      .as(reader, "patch", world(""))
      .send({ playersSeeStoryboard: true })
      .expect(403);

    const { body } = await get(reader, "").expect(200);
    expect(body.playersSeeStoryboard).toBe(false);
  });
});
