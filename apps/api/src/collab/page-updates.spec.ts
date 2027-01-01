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
import {
  type CollabPageTicketRequest,
  type CollabTicketRequest,
} from "@loreum/types";
import type { WorldCalendar } from "@loreum/references";
import { newSectionId } from "@loreum/rich-text";
import { PrismaService } from "../prisma/prisma.service";
import { sectionMarker } from "../sections/section-text";
import { ProjectsService } from "../projects/projects.service";
import { collabTabs, createCollabApp, eventually } from "../test/collab";
import { cleanDatabase } from "../test/helpers";
import { TEST_CALENDAR } from "../test/invented-calendar";
import {
  worldMembersFixture,
  type Member,
  type Session,
} from "../test/world-members";
import { CollabBus } from "./collab-bus";
import { CollabRooms } from "./collab-rooms";
import { PageUpdates } from "./page-updates";
import { PageViews } from "./page-views";

const SECTION = newSectionId();

describe("Telling open pages to load again", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let fixture: ReturnType<typeof worldMembersFixture>;
  let tabs: ReturnType<typeof collabTabs>;

  let owner: Session;
  let author: Member;
  let player: Member;
  let slug: string;
  let projectId: string;
  let kael: { id: string; slug: string };
  let kaelPage: CollabPageTicketRequest;

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    process.env.BILLING_ENABLED = "false";
    process.env.SECRET_SECTIONS_ENABLED = "true";
    ({ app, prisma, module } = await createCollabApp({
      // Long, so that only announced changes are noticed in a test.
      accessCheckMs: 600_000,
      pageUpdateMs: 20,
    }));
    fixture = worldMembersFixture(app, prisma, module);
    tabs = collabTabs(app, fixture.as);
  });

  afterAll(async () => {
    delete process.env.COLLABORATION_ENABLED;
    delete process.env.CO_EDITING_ENABLED;
    delete process.env.SECRET_SECTIONS_ENABLED;
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    owner = await fixture.signIn("Dana");
    const project = await module
      .get(ProjectsService)
      .create(owner.userId, { name: "Saltmere", kind: "TABLETOP" });
    slug = project.slug;
    projectId = project.id;
    author = await fixture.join(owner, slug, "AUTHOR", "Ravi");
    player = await fixture.join(owner, slug, "PLAYER", "Mira");
    kael = await create("entities", { type: "CHARACTER", name: "Kael" });
    kaelPage = { page: { kind: "Entity", id: kael.id } };
  });

  afterEach(async () => {
    tabs.closeAll();
    // The next test empties the tables, which a page still being read locks.
    await module.get(PageUpdates, { strict: false })["reading"];
    vi.restoreAllMocks();
  });

  async function create(path: string, body: object) {
    const res = await fixture
      .as(owner, "post", `/v1/projects/${slug}/${path}`)
      .send(body)
      .expect(201);
    return res.body as { id: string; slug: string };
  }

  const change = (path: string, body: object) =>
    fixture
      .as(owner, "patch", `/v1/projects/${slug}/${path}`)
      .send(body)
      .expect(200);

  /**
   * What the server tells open pages because of `act`. It reads the player's
   * page once more after `act` is stored: a read it made earlier, such as for
   * the records of the test's setup, may not have seen the change.
   */
  async function toldBecauseOf(act: () => PromiseLike<unknown>) {
    const tell = vi.spyOn(module.get(CollabRooms, { strict: false }), "tell");
    await act();
    const read = vi.spyOn(module.get(PageViews, { strict: false }), "digest");
    module.get(PageUpdates, { strict: false }).worldChanged(projectId);
    await eventually(() => expect(read).toHaveBeenCalled());
    await Promise.all(read.mock.results.map(({ value }) => value));
    return tell.mock.calls.map(([, notice]) => notice);
  }

  describe("an author's page", () => {
    it("is told of a change by someone else", async () => {
      const ravi = await tabs.openPage(author, slug);

      await change(`entities/${kael.slug}`, { summary: "A sailor." });

      await eventually(() => expect(ravi.changes).toBe(2));
      expect(ravi.notices).toEqual([{ type: "changed" }, { type: "changed" }]);
    });

    it("is told again after the connection between the servers was lost", async () => {
      const ravi = await tabs.openPage(author, slug);
      const bus = module.get(CollabBus, { strict: false });

      for (const handler of bus["reconnectHandlers"]) handler();

      await eventually(() => expect(ravi.changes).toBe(2));
    });

    it("is not told of a change in another world", async () => {
      const elsewhere = await module
        .get(ProjectsService)
        .create(owner.userId, { name: "Elsewhere" });
      const there = await tabs.openPage(owner, elsewhere.slug);
      const here = await tabs.openPage(owner, slug);

      await change(`entities/${kael.slug}`, { summary: "A sailor." });

      await eventually(() => expect(here.changes).toBe(2));
      expect(there.changes).toBe(1);
    });
  });

  describe("a player's page", () => {
    it("is told when what the player reads there changes", async () => {
      const mira = await tabs.openPage(player, slug, kaelPage);

      await change(`entities/${kael.slug}`, { description: "Tall." });

      await eventually(() => expect(mira.changes).toBe(2));
      expect(mira.notices).toEqual([{ type: "changed" }, { type: "changed" }]);
    });

    it.each<[string, () => Promise<unknown>]>([
      [
        "a hidden record is made",
        () => create("entities", { type: "ITEM", name: "Knife", secret: true }),
      ],
      [
        "the character's secrets change",
        () => change(`entities/${kael.slug}`, { secrets: "He did it." }).then(),
      ],
      [
        "the voice notes, which only authors read, change",
        () =>
          change(`entities/${kael.slug}`, {
            character: { voiceNotes: "Clipped." },
          }).then(),
      ],
      [
        "the notes, which only authors read, change",
        () =>
          change(`entities/${kael.slug}`, {
            notes: `He lies.\n\n${sectionMarker(SECTION)}`,
            sections: [{ id: SECTION, field: "notes", body: "Hidden." }],
          }).then(),
      ],
      [
        "a secret section is added to the text",
        () =>
          change(`entities/${kael.slug}`, {
            description: sectionMarker(SECTION),
            sections: [{ id: SECTION, field: "description", body: "Hidden." }],
          }).then(),
      ],
      [
        "a text that was emptied gets a secret section",
        async () => {
          await change(`entities/${kael.slug}`, { description: "" });
          await change(`entities/${kael.slug}`, {
            description: sectionMarker(SECTION),
            sections: [{ id: SECTION, field: "description", body: "Hidden." }],
          });
        },
      ],
      [
        "another record changes",
        () => create("lore", { title: "Tides", content: "Open." }),
      ],
    ])("is told nothing when %s", async (_what, act) => {
      const mira = await tabs.openPage(player, slug, kaelPage);

      expect(await toldBecauseOf(act)).toEqual([]);

      // The room still works: what the player may read arrives.
      await change(`entities/${kael.slug}`, { summary: "A sailor." });
      await eventually(() => expect(mira.changes).toBe(2));
    });

    it("is told when the record is hidden from the player, and when it is shown again", async () => {
      const mira = await tabs.openPage(player, slug, kaelPage);

      await change(`entities/${kael.slug}`, { secret: true });
      await eventually(() => expect(mira.changes).toBe(2));
      await change(`entities/${kael.slug}`, { secret: false });
      await eventually(() => expect(mira.changes).toBe(3));
    });

    it.each<[CollabPageTicketRequest["page"], () => Promise<unknown>]>([
      [
        { kind: "Timeline" },
        () => create("timeline", { name: "The flood", date: "2000-01-01" }),
      ],
      [
        { kind: "Relationships" },
        async () => {
          const orrin = await create("entities", {
            type: "CHARACTER",
            name: "Orrin",
          });
          await create("relationships", {
            sourceEntitySlug: kael.slug,
            targetEntitySlug: orrin.slug,
            label: "rival",
            targetLabel: "rival",
          });
        },
      ],
    ])("is told of changes on the page %o", async (page, act) => {
      const mira = await tabs.openPage(player, slug, { page });

      await act();

      await eventually(() => expect(mira.changes).toBeGreaterThan(1));
    });

    it("reads the same twice when nothing changed", async () => {
      const views = module.get(PageViews, { strict: false });
      for (const page of [
        { kind: "Entity", id: kael.id },
        { kind: "Timeline", id: null },
        { kind: "Relationships", id: null },
      ] as const) {
        const digest = () => views.digest(projectId, player.userId, page);
        expect(await digest()).toEqual(await digest());
      }
    });

    it("reads a new moon on the timeline, and a new birth date in the family tree", async () => {
      const views = module.get(PageViews, { strict: false });
      const digests = () =>
        Promise.all(
          (["Timeline", "Relationships"] as const).map((kind) =>
            views.digest(projectId, player.userId, { kind, id: null }),
          ),
        );
      const wren = await create("entities", {
        type: "CHARACTER",
        name: "Wren",
      });
      await create("relationships", {
        sourceEntitySlug: kael.slug,
        targetEntitySlug: wren.slug,
        label: "Father of",
        targetLabel: "Daughter of",
      });
      const born = await create("timeline", {
        name: "The storm",
        date: "1980-03-01",
      });
      await change(`entities/${wren.slug}`, {
        statuses: [{ status: "Born", eventId: born.id }],
      });
      const setCalendar = (moons: WorldCalendar["moons"]) =>
        prisma.project.update({
          where: { id: projectId },
          data: {
            timelineMode: "custom",
            timelineCalendar: { ...TEST_CALENDAR, moons } as object,
          },
        });
      const setDate = (dateWritten: string) =>
        prisma.timelineEvent.update({
          where: { id: born.id },
          data: { dateValue: 1980, dateWritten },
        });
      await setCalendar([]);
      await setDate("1980/m1");
      const [timeline] = await digests();

      await setCalendar([
        {
          id: "o6",
          name: "Pale",
          color: "#cccccc",
          cycleDays: 25,
          fullOn: "1980/m1/5",
        },
      ]);
      const [moonlit, relationships] = await digests();
      await setDate("1980/m1/1");
      const [, dated] = await digests();

      expect(moonlit).not.toBe(timeline);
      expect(dated).not.toBe(relationships);
    });
  });

  describe("a player's page of the storyboard", () => {
    let arc: { id: string; slug: string };
    let work: { id: string; slug: string };
    let scene: { id: string };
    let later: { id: string };

    beforeEach(async () => {
      await prisma.project.update({
        where: { id: projectId },
        data: { publicUntilDate: "1500-01-01" },
      });
      await change("", { playersSeeStoryboard: true });
      const siege = await create("timeline", {
        name: "The siege",
        date: "1800-01-01",
      });
      arc = await create("storyboard/plotlines", { name: "The crossing" });
      work = await create("storyboard/works", {
        title: "Tides",
        chronologicalOrder: 1,
        releaseOrder: 1,
      });
      const chapter = await create(`storyboard/works/${work.slug}/chapters`, {
        title: "Departure",
        sequenceNumber: 1,
      });
      scene = await create("storyboard/scenes", {
        chapterId: chapter.id,
        sequenceNumber: 1,
        title: "Setting sail",
      });
      later = await create("storyboard/scenes", {
        chapterId: chapter.id,
        sequenceNumber: 2,
        title: "The siege begins",
        timelineEventId: siege.id,
      });
    });

    const storyboard: CollabPageTicketRequest = {
      page: { kind: "Storyboard" },
    };
    const workPage = (): CollabPageTicketRequest => ({
      page: { kind: "Work", id: work.id },
    });
    const plotlinePage = (): CollabPageTicketRequest => ({
      page: { kind: "Plotline", id: arc.id },
    });

    it.each<[string, () => CollabPageTicketRequest, () => Promise<unknown>]>([
      [
        "the storyboard",
        () => storyboard,
        () => change(`storyboard/scenes/${scene.id}`, { title: "Away" }).then(),
      ],
      [
        "a work",
        workPage,
        () =>
          change(`storyboard/scenes/${scene.id}`, {
            description: "Kael leaves.",
          }).then(),
      ],
      [
        "a plotline",
        plotlinePage,
        () =>
          create(`storyboard/plotlines/${arc.slug}/points`, {
            title: "Landfall",
            sequenceNumber: 1,
          }),
      ],
    ])("is told of a change that %s shows", async (_what, page, act) => {
      const mira = await tabs.openPage(player, slug, page());

      await act();

      await eventually(() => expect(mira.changes).toBeGreaterThan(1));
    });

    it.each<[string, object]>([
      ["the unpublished text", { content: "Rain fell." }],
      ["the style notes", { styleNotes: "Short sentences." }],
      ["the draft status", { draftStatus: "final" }],
    ])("is told nothing when %s of a scene changes", async (_what, body) => {
      await tabs.openPage(player, slug, storyboard);
      await tabs.openPage(player, slug, workPage());

      expect(
        await toldBecauseOf(() =>
          change(`storyboard/scenes/${scene.id}`, body).then(),
        ),
      ).toEqual([]);
    });

    it("is told nothing of a scene past the story cutoff", async () => {
      await tabs.openPage(player, slug, storyboard);
      await tabs.openPage(player, slug, workPage());

      expect(
        await toldBecauseOf(() =>
          change(`storyboard/scenes/${later.id}`, {
            title: "The walls fall",
          }).then(),
        ),
      ).toEqual([]);
    });

    it("is told when the storyboard closes, and can't be opened then", async () => {
      const mira = await tabs.openPage(player, slug, storyboard);

      await change("", { playersSeeStoryboard: false });

      await eventually(() => expect(mira.changes).toBe(2));
      for (const { page } of [storyboard, workPage(), plotlinePage()]) {
        await fixture
          .as(player, "post", `/v1/projects/${slug}/collab/page-tickets`)
          .send({ page })
          .expect(404);
      }
    });
  });

  describe("who may open a page's room", () => {
    const ask = (session: Session, body: object) =>
      fixture
        .as(session, "post", `/v1/projects/${slug}/collab/page-tickets`)
        .send(body);

    it("answers a player the same for a hidden record and one that doesn't exist", async () => {
      const hidden = await create("entities", {
        type: "CHARACTER",
        name: "The traitor",
        secret: true,
      });
      const answers = [];
      for (const id of [hidden.id, "no-such-record"]) {
        const res = await ask(player, { page: { kind: "Entity", id } });
        answers.push({ status: res.status, body: res.body });
      }

      expect(answers[0]!.status).toBe(404);
      expect(answers[1]).toEqual(answers[0]);
    });

    it("asks a player which page is open", async () => {
      await ask(player, {}).expect(400);
    });

    it.each([
      ["a kind of page there isn't", { page: { kind: "StyleGuide" } }],
      ["a record's page without its id", { page: { kind: "Entity" } }],
      ["an id that isn't one", { page: { kind: "Entity", id: "a/b" } }],
    ])("refuses %s", async (_what, body) => {
      await ask(owner, body).expect(400);
    });

    it("answers a stranger as if the world did not exist", async () => {
      const stranger = await fixture.signIn("Stranger");
      await ask(stranger, {}).expect(404);
    });

    it("refuses a player the room of a record", async () => {
      const record: CollabTicketRequest = { model: "Entity", id: kael.id };
      await fixture
        .as(player, "post", `/v1/projects/${slug}/collab/tickets`)
        .send(record)
        .expect(403);
    });

    it("makes the page of an author who became a player ask again", async () => {
      const ravi = await tabs.openPage(author, slug, kaelPage);

      await fixture
        .as(owner, "patch", `/v1/projects/${slug}/members/${author.memberId}`)
        .send({ role: "PLAYER" })
        .expect(200);

      expect(await ravi.tab.closed).toEqual({
        code: 4403,
        reason: "access changed",
      });
      await tabs.openPage(author, slug, kaelPage);
    });
  });

  describe("a record's room", () => {
    it("says who is editing the record", async () => {
      const record: CollabTicketRequest = { model: "Entity", id: kael.id };
      const dana = await tabs.join(owner, slug, record);
      const ravi = await tabs.join(author, slug, record);
      const editing = () =>
        dana.people.map(({ name, editing }) => [name, editing ?? false]);

      ravi.setEditing(true);
      await eventually(() =>
        expect(editing()).toEqual([
          ["Dana", false],
          ["Ravi", true],
        ]),
      );
      ravi.setEditing(false);
      await eventually(() =>
        expect(editing()).toEqual([
          ["Dana", false],
          ["Ravi", false],
        ]),
      );
    });
  });

  it("tells every member's app whether pages are told of changes", async () => {
    const told = async (session: Session) =>
      (await fixture.as(session, "get", `/v1/projects/${slug}`).expect(200))
        .body.liveUpdates;
    const on = [await told(owner), await told(player)];
    process.env.CO_EDITING_ENABLED = "false";
    const off = [await told(owner), await told(player)];
    process.env.CO_EDITING_ENABLED = "true";

    expect({ on, off }).toEqual({
      on: [true, true],
      off: [undefined, undefined],
    });
  });
});
