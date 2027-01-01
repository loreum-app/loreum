import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { EventEmitter2 } from "@nestjs/event-emitter";
import request from "supertest";
import {
  KNOWLEDGE_NOTE_MAX,
  type Knowledge,
  type KnowledgeChange,
  type KnowledgeGrantInput,
} from "@loreum/types";
import type { Prisma } from "../../generated/prisma/client";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { HISTORY_ENTRY_HEADER } from "../audit/history-entry-header";
import {
  WORLD_RECORD_REVEALED_EVENT,
  type WorldRecordRevealed,
} from "../notifications/world-activity";
import { PrismaService } from "../prisma/prisma.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";
import { worldMembersFixture } from "../test/world-members";

/*
 * Who knows what: what grants show and don't show a player, the players'
 * present, and the routes and tools that change them. The canary leak test
 * (world-access/canary-leak.spec.ts) checks the same rules on every route.
 */

type Session = { cookie: string; csrfToken: string; userId: string };

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFElEQVR4nGM8ISfHAAZMEIqBgQEAEy4BCM4gtFgAAAAASUVORK5CYII=",
  "base64",
);

describe("Who knows what (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let owner: Session;
  let mira: Session;
  let tomas: Session;
  let projectId: string;
  /** Mira plays Kael and Tomas plays Sena. */
  let miraId: string;
  let tomasId: string;
  let kaelId: string;
  let senaId: string;
  /** A secret lore article. */
  let loreId: string;
  /** Three events in story order. */
  let council: string;
  let siege: string;
  let feast: string;

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    process.env.QUESTS_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    delete process.env.COLLABORATION_ENABLED;
    delete process.env.QUESTS_ENABLED;
    await cleanDatabase(prisma);
    await app.close();
  });

  function as(
    session: Session | null,
    method: "get" | "post" | "patch" | "put" | "delete",
    path: string,
  ) {
    const req = request(app.getHttpServer())[method](path);
    return session
      ? req.set("Cookie", session.cookie).set("x-csrf-token", session.csrfToken)
      : req;
  }
  const world = (path: string) => `/v1/projects/saltmere${path}`;

  async function make(path: string, body: object): Promise<string> {
    const res = await as(owner, "post", world(path)).send(body);
    if (res.status !== 201) throw new Error(`${path}: ${res.text}`);
    return res.body.id as string;
  }

  const makeEvent = (name: string, date: string, more: object = {}) =>
    make("/timeline", { name, date, ...more });

  /** Changes who knows something and returns the answer. */
  async function changeKnowledge(
    kind: string,
    id: string,
    change: KnowledgeChange,
  ): Promise<{ knowledge: Knowledge; entryId: string | undefined }> {
    const res = await as(
      owner,
      "patch",
      world(`/knowledge/${kind}/${id}`),
    ).send(change);
    if (res.status !== 200) throw new Error(`${res.status} ${res.text}`);
    return {
      knowledge: res.body as Knowledge,
      entryId: res.headers[HISTORY_ENTRY_HEADER.toLowerCase()],
    };
  }

  const setKnowledge = (
    kind: string,
    id: string,
    set: KnowledgeGrantInput[],
    secret = true,
  ) => changeKnowledge(kind, id, { secret, set });

  const getKnowledge = async (kind: string, id: string): Promise<Knowledge> =>
    (await as(owner, "get", world(`/knowledge/${kind}/${id}`)).expect(200))
      .body;

  const undo = (entryId: string | undefined) =>
    as(owner, "post", world(`/history/${entryId}/undo`)).expect((res) => {
      if (res.status >= 300) throw new Error(`undo: ${res.status} ${res.text}`);
    });

  /** Undoes the newest change to a record, for routes that don't name it. */
  const undoLatest = async (targetId: string) => {
    const { id } = await prisma.ledgerEntry.findFirstOrThrow({
      where: { projectId, targetId },
      orderBy: { sequence: "desc" },
    });
    await undo(id);
  };

  const playersNow = (body: object) =>
    as(owner, "patch", world("/players-now")).send(body);

  const toKael = (more: Partial<KnowledgeGrantInput> = {}) => ({
    audience: "CHARACTER" as const,
    character: { id: kaelId },
    ...more,
  });

  const loreStatus = async (who: Session) =>
    (await as(who, "get", world("/lore/the-betrayal"))).status;

  beforeEach(async () => {
    await cleanDatabase(prisma);
    const signIn = async (email: string): Promise<Session> => {
      const auth = await createAuthenticatedUser(prisma, module, { email });
      return {
        cookie: auth.cookie,
        csrfToken: auth.csrfToken,
        userId: auth.user.id,
      };
    };
    owner = await signIn("gm@example.com");
    mira = await signIn("mira@example.com");
    tomas = await signIn("tomas@example.com");
    const created = await as(owner, "post", "/v1/projects")
      .send({ name: "Saltmere" })
      .expect(201);
    projectId = created.body.id;
    await prisma.project.update({
      where: { id: projectId },
      data: { visibility: "PUBLIC", kind: "TABLETOP" },
    });
    kaelId = await make("/entities", { type: "CHARACTER", name: "Kael" });
    senaId = await make("/entities", { type: "CHARACTER", name: "Sena" });
    loreId = await make("/lore", {
      title: "The Betrayal",
      content: "The duke sold the city.",
      secret: true,
    });
    council = await makeEvent("Council", "1100-01-01");
    siege = await makeEvent("Siege", "1200-01-01");
    feast = await makeEvent("Feast", "1300-01-01");
    const join = async (session: Session, entityId: string) => {
      const { id } = await prisma.worldMember.create({
        data: {
          projectId,
          userId: session.userId,
          role: "PLAYER",
          canConnectAi: true,
        },
      });
      await prisma.characterAssignment.create({
        data: { projectId, entityId, memberId: id },
      });
      return id;
    };
    miraId = await join(mira, kaelId);
    tomasId = await join(tomas, senaId);
  });

  describe("whom a reveal reaches", () => {
    it("shows what a character knows to that character's player only", async () => {
      await setKnowledge("lore", loreId, [toKael()]);

      const read = await as(mira, "get", world("/lore/the-betrayal")).expect(
        200,
      );
      expect(read.body.content).toBe("The duke sold the city.");
      expect(read.body).not.toHaveProperty("secret");
      expect(await loreStatus(tomas)).toBe(404);
      await as(
        null,
        "get",
        "/v1/public/worlds/saltmere/lore/the-betrayal",
      ).expect(404);
    });

    it("shows what one player knows to that player only", async () => {
      await setKnowledge("lore", loreId, [
        { audience: "MEMBER", member: { id: tomasId } },
      ]);

      expect(await loreStatus(tomas)).toBe(200);
      expect(await loreStatus(mira)).toBe(404);
    });

    it("shows what all players know to every player and never to the public", async () => {
      await setKnowledge("lore", loreId, [{ audience: "ALL_PLAYERS" }]);

      expect(await loreStatus(mira)).toBe(200);
      expect(await loreStatus(tomas)).toBe(200);
      const wiki = await as(null, "get", "/v1/public/worlds/saltmere/lore");
      expect(wiki.text).not.toContain("Betrayal");
    });

    it("hides what a character knows from a player who no longer plays it", async () => {
      await setKnowledge("lore", loreId, [toKael()]);
      expect(await loreStatus(mira)).toBe(200);

      await as(owner, "put", world(`/members/${miraId}/characters`))
        .send({ entityIds: [] })
        .expect(200);
      expect(await loreStatus(mira)).toBe(404);

      await as(owner, "put", world(`/members/${tomasId}/characters`))
        .send({ entityIds: [senaId, kaelId] })
        .expect(200);
      expect(await loreStatus(tomas)).toBe(200);
    });

    it("forgets what a player knew when they are removed, and doesn't bring it back with an undo", async () => {
      const both = await setKnowledge("lore", loreId, [
        toKael(),
        { audience: "MEMBER", member: { id: tomasId } },
      ]);
      expect(both.knowledge.grants).toHaveLength(2);
      const cleared = await changeKnowledge("lore", loreId, {
        remove: [toKael(), { audience: "MEMBER", member: { id: tomasId } }],
      });

      await as(owner, "delete", world(`/members/${tomasId}`)).expect(204);
      await undo(cleared.entryId);

      const { grants } = await getKnowledge("lore", loreId);
      expect(grants.map((grant) => grant.audience)).toEqual(["CHARACTER"]);
    });

    it("doesn't bring back what a player knew before they were removed and invited again", async () => {
      const members = worldMembersFixture(app, prisma, module);
      const sela = await members.join(
        { ...owner, email: "gm@example.com" },
        "saltmere",
        "PLAYER",
        "Sela",
      );
      const toSela = {
        audience: "MEMBER" as const,
        member: { id: sela.memberId },
      };
      await setKnowledge("lore", loreId, [toKael(), toSela]);
      const cleared = await changeKnowledge("lore", loreId, {
        remove: [toKael(), toSela],
      });

      await as(owner, "delete", world(`/members/${sela.memberId}`)).expect(204);
      const link = await as(owner, "post", world("/members/invites"))
        .send({ role: "PLAYER", email: sela.email, expiresInDays: 7 })
        .expect(201);
      const token = new URL(link.body.url).pathname.split("/").pop()!;
      await as(sela, "post", `/v1/invites/${token}/accept`).expect(201);
      await undo(cleared.entryId);

      const undone = await getKnowledge("lore", loreId);
      expect(undone.grants.map((grant) => grant.audience)).toEqual([
        "CHARACTER",
      ]);

      // What they are told after coming back is restored as for anyone.
      await setKnowledge("lore", loreId, [toSela]);
      const again = await changeKnowledge("lore", loreId, {
        remove: [toSela],
      });
      await undo(again.entryId);
      expect(await loreStatus(sela)).toBe(200);
    });

    it("deletes a player's own grants when they are removed, and still undoes the save that made them", async () => {
      const saved = await setKnowledge(
        "lore",
        loreId,
        [{ audience: "MEMBER", member: { id: tomasId } }],
        false,
      );

      await as(owner, "delete", world(`/members/${tomasId}`)).expect(204);
      expect((await getKnowledge("lore", loreId)).grants).toEqual([]);

      await undo(saved.entryId);
      expect(await getKnowledge("lore", loreId)).toEqual({
        secret: true,
        grants: [],
      });
    });
  });

  describe("what a reveal shows", () => {
    it("keeps the secrets field of a revealed record with the authors", async () => {
      const duke = await make("/entities", {
        type: "CHARACTER",
        name: "Duke Orrin",
        secrets: "He is the king's son.",
        secret: true,
      });
      await setKnowledge("entity", duke, [toKael()]);

      const read = await as(mira, "get", world("/entities/duke-orrin")).expect(
        200,
      );

      expect(read.text).not.toContain("king's son");
    });

    it("leaves what the story cutoff hides hidden", async () => {
      await prisma.project.update({
        where: { id: projectId },
        data: { publicUntilDate: "1250-01-01" },
      });
      await setKnowledge("event", feast, [toKael()]);

      await as(mira, "get", world(`/timeline/${feast}`)).expect(404);
    });

    it("shows a relationship only once both of its ends are shown", async () => {
      const duke = await make("/entities", {
        type: "CHARACTER",
        name: "Duke Orrin",
        secret: true,
      });
      const bond = await make("/relationships", {
        sourceEntitySlug: "kael",
        targetEntitySlug: "duke-orrin",
        label: "Son of",
        targetLabel: "Father of",
        secret: true,
      });
      const seen = async () =>
        (await as(mira, "get", world("/relationships")).expect(200)).body.map(
          (r: { label: string }) => r.label,
        );

      await setKnowledge("relationship", bond, [toKael()]);
      expect(await seen()).toEqual([]);

      await setKnowledge("entity", duke, [toKael()]);
      expect(await seen()).toEqual(["Son of"]);
    });

    it("shows what a revealed secret event hid with it, except what is secret itself", async () => {
      const ambush = await makeEvent("Ambush", "1150-01-01", { secret: true });
      await prisma.entityStatus.createMany({
        data: [
          { entityId: senaId, status: "Wounded", position: 0, eventId: ambush },
          {
            entityId: senaId,
            status: "Poisoned",
            secret: true,
            position: 1,
            eventId: ambush,
          },
        ],
      });
      const sena = async () =>
        (await as(mira, "get", world("/entities/sena")).expect(200)).text;
      expect(await sena()).not.toContain("Wounded");

      await setKnowledge("event", ambush, [toKael()]);

      const text = await sena();
      expect(text).toContain("Wounded");
      expect(text).not.toContain("Poisoned");
    });

    it("shows a revealed other name and finds the character by it, for its reader only", async () => {
      const { id } = await prisma.entityName.create({
        data: {
          entityId: senaId,
          name: "The Gray Knife",
          slug: "the-gray-knife",
          secret: true,
          position: 0,
        },
      });
      await setKnowledge("name", id, [toKael()]);

      const found = async (who: Session) =>
        (
          await as(who, "get", world("/entities?q=Gray%20Knife")).expect(200)
        ).body.map((entity: { slug: string }) => entity.slug);
      expect(await found(mira)).toEqual(["sena"]);
      const miraReads = await as(mira, "get", world("/entities/sena"));
      expect(miraReads.text).toContain("The Gray Knife");
      expect(
        (await as(mira, "get", world("/entities/the-gray-knife"))).status,
      ).not.toBe(404);

      // Tomas plays Kael no more than he did, and Sena's own secret name is
      // kept from her player.
      expect(await found(tomas)).toEqual([]);
      const tomasReads = await as(tomas, "get", world("/entities/sena"));
      expect(tomasReads.text).not.toContain("Gray Knife");
    });

    it("shows a hidden quest's open part to those who know it and its flowchart to nobody", async () => {
      const quest = await make("/quests", {
        name: "Free the Prince",
        summary: "He is held in the mill.",
        notes: "The mill is empty.",
      });
      await setKnowledge("quest", quest, [toKael()]);

      const read = await as(
        mira,
        "get",
        world("/quests/free-the-prince"),
      ).expect(200);
      expect(read.body.summary).toBe("He is held in the mill.");
      expect(read.body).not.toHaveProperty("notes");
      expect(read.body).not.toHaveProperty("nodes");
      await as(tomas, "get", world("/quests/free-the-prince")).expect(404);
      expect((await getKnowledge("quest", quest)).secret).toBe(true);
    });

    it("shows nothing of a hidden record for a grant about one of its sections", async () => {
      await prisma.textSection.create({
        data: {
          id: "s".repeat(20),
          projectId,
          loreArticleId: loreId,
          field: "content",
          body: "He was paid in salt.",
        },
      });

      const { knowledge } = await setKnowledge("section", "s".repeat(20), [
        toKael(),
      ]);

      expect(knowledge).toMatchObject({
        secret: true,
        grants: [{ character: { name: "Kael" }, active: true }],
      });
      expect(await loreStatus(mira)).toBe(404);
    });

    it("keeps who knew a record while it is public, for when it is secret again", async () => {
      await setKnowledge("lore", loreId, [toKael()]);

      await as(owner, "patch", world("/lore/the-betrayal"))
        .send({ secret: false })
        .expect(200);
      expect(await loreStatus(tomas)).toBe(200);
      await as(owner, "patch", world("/lore/the-betrayal"))
        .send({ secret: true })
        .expect(200);

      expect(await loreStatus(mira)).toBe(200);
      expect(await loreStatus(tomas)).toBe(404);
    });

    it("opens a revealed record's picture to its reader only", async () => {
      await prisma.project.update({
        where: { id: projectId },
        data: { visibility: "PRIVATE" },
      });
      const duke = await make("/entities", {
        type: "CHARACTER",
        name: "Duke Orrin",
        secret: true,
      });
      const image = await as(owner, "post", world("/images"))
        .attach("file", PNG, { filename: "p.png", contentType: "image/png" })
        .expect(201);
      await as(owner, "post", world("/entities/duke-orrin/images"))
        .send({ imageId: image.body.id })
        .expect(201);
      await setKnowledge("entity", duke, [
        toKael({ from: { eventId: siege } }),
      ]);
      const picture = `/v1/images/${image.body.id}`;

      await as(mira, "get", picture).expect(200);
      await as(tomas, "get", picture).expect(404);

      // An author's preview at an event reads it from the cookie.
      const statusAt = async (at: string) => {
        const started = await as(
          owner,
          "put",
          world(`/members/${miraId}/preview?at=${at}`),
        ).expect(204);
        const cookie = (started.headers["set-cookie"] as unknown as string[])
          .map((c) => c.split(";")[0])
          .join("; ");
        return (
          await request(app.getHttpServer())
            .get(picture)
            .set("Cookie", `${owner.cookie}; ${cookie}`)
        ).status;
      };
      expect(await statusAt(council)).toBe(404);
      expect(await statusAt(feast)).toBe(200);
    });
  });

  describe("the players' present", () => {
    it("holds a reveal back until it reaches the event, and again when it moves back", async () => {
      await setKnowledge("lore", loreId, [
        toKael({ from: { eventId: siege } }),
      ]);
      expect(await loreStatus(mira)).toBe(200);

      await playersNow({ eventId: council }).expect(200);
      expect(await loreStatus(mira)).toBe(404);
      expect((await getKnowledge("lore", loreId)).grants[0]!.active).toBe(
        false,
      );

      const moved = await playersNow({ eventId: siege }).expect(200);
      expect(await loreStatus(mira)).toBe(200);

      await undo(moved.headers[HISTORY_ENTRY_HEADER.toLowerCase()]);
      expect(await loreStatus(mira)).toBe(404);

      await playersNow({ date: "1250-06-01" }).expect(200);
      expect(await loreStatus(mira)).toBe(200);
    });

    it("is cleared by a null event and kept out of players' reads", async () => {
      await playersNow({ eventId: council }).expect(200);
      const read = await as(mira, "get", world("")).expect(200);
      expect(read.text).not.toContain("playersNow");
      expect(
        (await as(owner, "get", world("")).expect(200)).body,
      ).toMatchObject({ playersNowEventId: council });

      const cleared = await playersNow({ eventId: null }).expect(200);

      expect(cleared.body).toEqual({
        playersNowSet: false,
        playersNowEventId: null,
        playersNowDate: null,
        playersNowValue: null,
        playersNowWritten: null,
      });
    });

    it("keeps the date of its event when the event is deleted, and links it again on undo", async () => {
      await playersNow({ eventId: siege }).expect(200);
      await setKnowledge("lore", loreId, [
        toKael({ from: { eventId: siege } }),
      ]);
      const stored = () =>
        prisma.project.findUniqueOrThrow({
          where: { id: projectId },
          select: { playersNowEventId: true, playersNowDate: true },
        });

      const deleted = await as(
        owner,
        "delete",
        world(`/timeline/${siege}`),
      ).expect((res) => expect(res.status).toBeLessThan(300));

      expect(await stored()).toEqual({
        playersNowEventId: null,
        playersNowDate: "1200-01-01",
      });
      expect((await getKnowledge("lore", loreId)).grants[0]).toMatchObject({
        from: { eventId: null, label: "1200-01-01", date: "1200-01-01" },
        active: true,
      });

      await undo(deleted.headers[HISTORY_ENTRY_HEADER.toLowerCase()]);

      expect((await stored()).playersNowEventId).toBe(siege);
      expect((await getKnowledge("lore", loreId)).grants[0]!.from).toEqual({
        eventId: siege,
        label: "Siege",
        date: "1200-01-01",
        dateWritten: null,
      });
    });

    it.each([
      ["an event of another world", { eventId: "nowhere" }],
      ["a date that isn't ISO", { date: "last spring" }],
      ["both an event and a date", { eventId: "x", date: "1200-01-01" }],
      ["neither", {}],
    ])("refuses %s", async (_what, body) => {
      await playersNow(body).expect(400);
    });

    it("takes numbers as dates in a custom calendar", async () => {
      await prisma.project.update({
        where: { id: projectId },
        data: { timelineMode: "custom", timelineLabelSuffix: "AF" },
      });
      await setKnowledge("lore", loreId, [toKael({ from: { date: "40" } })]);

      await playersNow({ date: "soon" }).expect(400);
      await playersNow({ date: "39.5" }).expect(200);
      expect(await loreStatus(mira)).toBe(404);
      await playersNow({ date: "40" }).expect(200);
      expect(await loreStatus(mira)).toBe(200);

      const { grants } = await getKnowledge("lore", loreId);
      expect(grants[0]!.from).toMatchObject({ eventId: null, date: "40" });
      expect(grants[0]!.from!.label).toContain("AF");
    });
  });

  describe("a start or a players' present whose event is gone", () => {
    /** What 0.14 does when it deletes an event: it copies no date. */
    const deleteAsOldRelease = (eventId: string) =>
      prisma.$executeRaw`DELETE FROM "timeline_events" WHERE "id" = ${eventId}`;
    const LOST = { eventId: null, label: "a deleted event", date: null };
    const theGrant = async () =>
      (await getKnowledge("lore", loreId)).grants[0]!;
    const present = async () =>
      (await as(owner, "get", world("")).expect(200)).body;
    const LOST_PRESENT = {
      playersNowSet: true,
      playersNowEventId: null,
      playersNowDate: null,
      playersNowValue: null,
      playersNowWritten: null,
    };

    it.each([
      ["no players' present", null],
      ["a players' present after it", "feast"],
    ])("never starts a reveal, with %s", async (_when, now) => {
      await setKnowledge("lore", loreId, [
        toKael({ from: { eventId: siege } }),
      ]);
      if (now) await playersNow({ eventId: feast }).expect(200);

      await deleteAsOldRelease(siege);

      expect(await loreStatus(mira)).toBe(404);
      expect(await theGrant()).toMatchObject({ from: LOST, active: false });
      const known = await as(
        owner,
        "get",
        world(`/knowledge/characters/${kaelId}`),
      ).expect(200);
      expect(known.body).toMatchObject([{ from: LOST, active: false }]);
    });

    it("never starts a reveal when the players' present was the same event", async () => {
      await setKnowledge("lore", loreId, [
        toKael({ from: { eventId: siege } }),
      ]);
      await playersNow({ eventId: siege }).expect(200);

      await deleteAsOldRelease(siege);

      expect(await loreStatus(mira)).toBe(404);
    });

    it("holds back every reveal with a start, and no other, once the players' present is lost", async () => {
      await setKnowledge("lore", loreId, [
        toKael({ from: { eventId: council } }),
        { audience: "MEMBER", member: { id: tomasId } },
      ]);
      await playersNow({ eventId: siege }).expect(200);

      await deleteAsOldRelease(siege);

      expect(await loreStatus(mira)).toBe(404);
      expect(await loreStatus(tomas)).toBe(200);
      expect(await present()).toMatchObject(LOST_PRESENT);
      const read = await as(mira, "get", world("")).expect(200);
      expect(read.text).not.toContain("playersNow");

      const cleared = await playersNow({ eventId: null }).expect(200);
      expect(cleared.body).toEqual({ ...LOST_PRESENT, playersNowSet: false });
      expect(await loreStatus(mira)).toBe(200);
      await undo(cleared.headers[HISTORY_ENTRY_HEADER.toLowerCase()]);
      expect(await present()).toMatchObject(LOST_PRESENT);
      expect(await loreStatus(mira)).toBe(404);
    });

    it("keeps a lost start that a save sends back, until an author corrects it", async () => {
      await setKnowledge("lore", loreId, [
        toKael({ from: { eventId: siege } }),
      ]);
      await deleteAsOldRelease(siege);

      await setKnowledge("lore", loreId, [
        toKael({ from: (await theGrant()).from, note: "Overheard." }),
      ]);
      expect(await theGrant()).toMatchObject({
        from: LOST,
        active: false,
        note: "Overheard.",
      });

      await setKnowledge("lore", loreId, [
        toKael({ from: { eventId: council } }),
      ]);
      expect(await loreStatus(mira)).toBe(200);
      expect(await theGrant()).toMatchObject({
        from: { eventId: council },
        active: true,
      });
    });

    it("refuses a start without an event or a date where none was lost", async () => {
      const send = () =>
        as(owner, "patch", world(`/knowledge/lore/${loreId}`)).send({
          set: [toKael({ from: { eventId: null, date: null } })],
        });
      await send().expect(400);
      expect((await getKnowledge("lore", loreId)).grants).toEqual([]);

      await setKnowledge("lore", loreId, [
        toKael({ from: { eventId: feast } }),
      ]);
      await send().expect(400);
      expect((await theGrant()).from).toMatchObject({ eventId: feast });
    });

    it("stays closed when a deleted event's date can't be compared, and links both again on undo", async () => {
      const dream = await makeEvent("Dream", "1150-01-01");
      await setKnowledge("lore", loreId, [
        toKael({ from: { eventId: dream } }),
      ]);
      await playersNow({ eventId: dream }).expect(200);
      // The API takes ISO dates only; older worlds have other text here.
      await prisma.timelineEvent.update({
        where: { id: dream },
        data: { date: "long ago" },
      });

      const deleted = await as(
        owner,
        "delete",
        world(`/timeline/${dream}`),
      ).expect((res) => expect(res.status).toBeLessThan(300));

      expect(await loreStatus(mira)).toBe(404);
      expect(await theGrant()).toMatchObject({
        from: { eventId: null, date: "long ago" },
        active: false,
      });

      await undo(deleted.headers[HISTORY_ENTRY_HEADER.toLowerCase()]);
      expect(await theGrant()).toMatchObject({
        from: { eventId: dream },
        active: true,
      });
      expect(await present()).toMatchObject({ playersNowEventId: dream });
      expect(await loreStatus(mira)).toBe(200);
    });

    it("refuses to undo the creation of an event a reveal or the players' present starts from", async () => {
      await setKnowledge("lore", loreId, [
        toKael({ from: { eventId: feast } }),
      ]);
      const { id } = await prisma.ledgerEntry.findFirstOrThrow({
        where: { projectId, targetId: feast, operation: "CREATE" },
      });
      const refused = () =>
        as(owner, "post", world(`/history/${id}/undo`)).expect(409);

      await refused();
      await setKnowledge("lore", loreId, [toKael()]);
      await playersNow({ eventId: feast }).expect(200);
      await refused();
    });

    it("restores a deleted record's lost start as lost", async () => {
      // A secret record would come back known to nobody.
      await setKnowledge(
        "lore",
        loreId,
        [toKael({ from: { eventId: siege } })],
        false,
      );
      await deleteAsOldRelease(siege);
      await as(owner, "delete", world("/lore/the-betrayal")).expect((res) =>
        expect(res.status).toBeLessThan(300),
      );

      await undoLatest(loreId);

      expect(await theGrant()).toMatchObject({ from: LOST, active: false });
      await changeKnowledge("lore", loreId, { secret: true });
      expect(await loreStatus(mira)).toBe(404);
    });
  });

  describe("viewing as a player at an event", () => {
    const preview = (headers: Record<string, string>) =>
      as(owner, "get", world("/lore/the-betrayal")).set(headers);

    it("shows what the player will know then, and changes nothing", async () => {
      await setKnowledge("lore", loreId, [
        toKael({ from: { eventId: siege } }),
      ]);
      await playersNow({ eventId: council }).expect(200);
      const at = async (event: string) =>
        (
          await preview({
            "Loreum-View-As": miraId,
            "x-loreum-view-as-at": event,
          })
        ).status;

      expect(await at(council)).toBe(404);
      expect(await at(feast)).toBe(200);
      expect((await preview({ "Loreum-View-As": miraId })).status).toBe(404);
      expect(await loreStatus(mira)).toBe(404);
    });

    it("refuses an event of another world, an event without a player, and a player's own request", async () => {
      await preview({
        "Loreum-View-As": miraId,
        "x-loreum-view-as-at": "nowhere",
      }).expect(404);
      await preview({ "x-loreum-view-as-at": council }).expect(400);
      await as(mira, "get", world("/lore"))
        .set("Loreum-View-As", miraId)
        .set("x-loreum-view-as-at", feast)
        .expect(403);
    });
  });

  describe("saving who knows something", () => {
    it("answers with everyone who knows it, by recipient", async () => {
      const { knowledge } = await setKnowledge("lore", loreId, [
        { audience: "MEMBER", member: { id: tomasId } },
        toKael({ from: { eventId: siege }, note: " Overheard the duke. " }),
        { audience: "ALL_PLAYERS", from: { eventId: feast } },
      ]);

      const id = expect.any(String);
      expect(knowledge).toEqual({
        secret: true,
        grants: [
          {
            id,
            audience: "ALL_PLAYERS",
            character: null,
            member: null,
            from: {
              eventId: feast,
              label: "Feast",
              date: "1300-01-01",
              dateWritten: null,
            },
            active: true,
            note: null,
          },
          {
            id,
            audience: "CHARACTER",
            character: { id: kaelId, name: "Kael", slug: "kael" },
            member: null,
            from: {
              eventId: siege,
              label: "Siege",
              date: "1200-01-01",
              dateWritten: null,
            },
            active: true,
            note: "Overheard the duke.",
          },
          {
            id,
            audience: "MEMBER",
            character: null,
            member: { id: tomasId, name: expect.any(String) },
            from: null,
            active: true,
            note: null,
          },
        ],
      });
      expect(await getKnowledge("lore", loreId)).toEqual(knowledge);
    });

    it("records one history entry for the secret flag and the reveals, and none when nothing changes", async () => {
      const entries = () =>
        prisma.ledgerEntry.count({
          where: { projectId, targetModel: "LoreArticle", targetId: loreId },
        });
      const before = await entries();

      const saved = await setKnowledge("lore", loreId, [toKael()], false);
      expect(await entries()).toBe(before + 1);
      const again = await as(
        owner,
        "patch",
        world(`/knowledge/lore/${loreId}`),
      ).send({ secret: false, set: saved.knowledge.grants });

      expect(again.body).toEqual(saved.knowledge);
      expect(again.headers).not.toHaveProperty(
        HISTORY_ENTRY_HEADER.toLowerCase(),
      );
      expect(await entries()).toBe(before + 1);
    });

    it("names the reveal in the authors' history", async () => {
      await setKnowledge("lore", loreId, [
        toKael({ from: { eventId: siege }, note: "Overheard." }),
      ]);

      const history = await as(
        owner,
        "get",
        world(`/history?targetModel=LoreArticle&targetId=${loreId}`),
      ).expect(200);

      expect(JSON.stringify(history.body.entries[0])).toContain(
        "to Kael from Siege (Overheard.)",
      );
    });

    it("hides the record again when a reveal is undone", async () => {
      const revealed = await setKnowledge("lore", loreId, [toKael()]);
      expect(await loreStatus(mira)).toBe(200);

      await undo(revealed.entryId);

      expect(await loreStatus(mira)).toBe(404);
      expect((await getKnowledge("lore", loreId)).grants).toEqual([]);
    });

    it("keeps the reveals of an other name when an edit that added another one is undone", async () => {
      await as(owner, "patch", world("/entities/sena"))
        .send({ names: [{ name: "The Gray Knife", secret: true }] })
        .expect(200);
      const name = await prisma.entityName.findFirstOrThrow({
        where: { entityId: senaId },
      });
      await setKnowledge("name", name.id, [toKael()]);
      await as(owner, "patch", world("/entities/sena"))
        .send({
          names: [
            { name: "Sen" },
            { id: name.id, name: "The Gray Knife", secret: true },
          ],
        })
        .expect(200);

      await undoLatest(senaId);

      const { grants } = await getKnowledge("name", name.id);
      expect(grants.map((grant) => grant.character?.name)).toEqual(["Kael"]);
    });

    it("brings back a deleted secret record known to nobody when the deletion is undone", async () => {
      await setKnowledge("lore", loreId, [toKael({ note: "Overheard." })]);
      await as(owner, "delete", world("/lore/the-betrayal")).expect((res) =>
        expect(res.status).toBeLessThan(300),
      );
      expect(await prisma.knowledgeGrant.count()).toBe(0);

      await undoLatest(loreId);

      expect((await getKnowledge("lore", loreId)).grants).toEqual([]);
      expect(await loreStatus(mira)).toBe(404);
    });

    describe("when sharing changed since", () => {
      const playKael = (entityIds: string[]) =>
        as(owner, "put", world(`/members/${miraId}/characters`))
          .send({ entityIds })
          .expect(200);
      const deleteKael = () =>
        as(owner, "delete", world("/entities/kael")).expect((res) => {
          if (res.status >= 300) throw new Error(res.text);
        });

      it("refuses to undo an edit made before a reveal was taken back, until that is undone", async () => {
        await setKnowledge("lore", loreId, [{ audience: "ALL_PLAYERS" }]);
        const edited = await as(owner, "patch", world("/lore/the-betrayal"))
          .send({ content: "The duke is innocent." })
          .expect(200);
        const { id: edit } = await prisma.ledgerEntry.findFirstOrThrow({
          where: { projectId, targetId: edited.body.id },
          orderBy: { sequence: "desc" },
        });
        await changeKnowledge("lore", loreId, {
          remove: [{ audience: "ALL_PLAYERS" }],
        });

        await as(owner, "post", world(`/history/${edit}/undo`)).expect(409);

        expect(await loreStatus(mira)).toBe(404);
      });

      it("doesn't bring back with a deleted character a reveal that was undone meanwhile", async () => {
        const reveal = await setKnowledge("lore", loreId, [toKael()]);
        expect(await loreStatus(mira)).toBe(200);
        await deleteKael();
        await undo(reveal.entryId);

        const { id: deletion } = await prisma.ledgerEntry.findFirstOrThrow({
          where: { projectId, targetId: kaelId },
          orderBy: { sequence: "desc" },
        });
        const undone = await undo(deletion);
        await playKael([kaelId]);

        expect(undone.body.notices).toEqual([
          'Not shared again: the lore article "The Betrayal", because sharing it was undone since the deletion.',
        ]);
        expect(await loreStatus(mira)).toBe(404);
        expect((await getKnowledge("lore", loreId)).grants).toEqual([]);
      });

      it("brings back with a deleted character what it knew when only other changes were undone", async () => {
        await as(owner, "patch", world("/lore/the-betrayal"))
          .send({ content: "The duke is innocent." })
          .expect(200);
        const reveal = await setKnowledge("lore", loreId, [toKael()]);
        await as(owner, "patch", world("/lore/the-betrayal"))
          .send({ tags: ["betrayal"] })
          .expect(200);
        const { id: edit } = await prisma.ledgerEntry.findFirstOrThrow({
          where: { projectId, targetId: loreId },
          orderBy: { sequence: "desc" },
        });
        expect(edit).not.toBe(reveal.entryId);
        await deleteKael();
        const deleted = await prisma.ledgerEntry.findFirstOrThrow({
          where: { projectId, targetId: kaelId },
          orderBy: { sequence: "desc" },
        });
        // One made after the delete, and the edit made before it.
        const later = await setKnowledge("lore", loreId, [
          { audience: "MEMBER", member: { id: tomasId } },
        ]);
        await undo(later.entryId);
        await undo(edit);

        await undo(deleted.id);
        await playKael([kaelId]);

        expect(await loreStatus(mira)).toBe(200);
      });

      /**
       * Undoes a delete and, once the undo has begun to write the record
       * back, runs `meanwhile`. A record with the same address, which another
       * transaction adds and never commits, holds the undo at that point.
       */
      async function undoWhile(
        deletedId: string,
        add: (tx: Prisma.TransactionClient) => Promise<unknown>,
        meanwhile: () => Promise<unknown>,
      ) {
        const { id } = await prisma.ledgerEntry.findFirstOrThrow({
          where: { projectId, targetId: deletedId, operation: "DELETE" },
        });
        const waiting = async () => {
          const [row] = await prisma.$queryRaw<{ count: bigint }[]>`
            SELECT count(*) FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`;
          return Number(row!.count);
        };
        let undone!: Promise<unknown>;
        let changed!: Promise<unknown>;
        await expect(
          prisma.$transaction(
            async (tx) => {
              await add(tx);
              undone = undo(id).then((res) => res);
              await expect.poll(waiting, { timeout: 5_000 }).toBe(1);
              let done = false;
              changed = meanwhile().then(() => (done = true));
              await expect
                .poll(async () => done || (await waiting()) === 2, {
                  timeout: 5_000,
                })
                .toBe(true);
              throw new Error("never saved");
            },
            { timeout: 20_000 },
          ),
        ).rejects.toThrow("never saved");
        await Promise.all([undone, changed]);
      }

      it("doesn't bring back a reveal that is undone while the character's deletion is being undone", async () => {
        const reveal = await setKnowledge("lore", loreId, [toKael()]);
        await deleteKael();

        await undoWhile(
          kaelId,
          (tx) =>
            tx.entity.create({
              data: { projectId, type: "ITEM", name: "Kael", slug: "kael" },
            }),
          async () => undo(reveal.entryId),
        );

        expect((await getKnowledge("lore", loreId)).grants).toEqual([]);
      });

      it("doesn't bring back what a player knew when they are removed while a deletion is being undone", async () => {
        await setKnowledge("lore", loreId, [
          toKael(),
          { audience: "MEMBER", member: { id: tomasId } },
        ]);
        // The undo of a delete leaves a secret article shared with nobody. An
        // open one gets its grants back, which count once it is secret again.
        await as(owner, "patch", world("/lore/the-betrayal"))
          .send({ secret: false })
          .expect(200);
        await as(owner, "delete", world("/lore/the-betrayal")).expect((res) =>
          expect(res.status).toBeLessThan(300),
        );

        await undoWhile(
          loreId,
          (tx) =>
            tx.loreArticle.create({
              data: {
                projectId,
                title: "The Betrayal",
                slug: "the-betrayal",
                content: "",
              },
            }),
          async () =>
            as(owner, "delete", world(`/members/${tomasId}`)).expect(204),
        );

        const grants = await prisma.knowledgeGrant.findMany({
          where: { projectId },
        });
        expect(grants.map((grant) => grant.audience)).toEqual(["CHARACTER"]);
      });
    });

    it("brings back what a deleted character knew, but not who knew the character and its relationships, when the deletion is undone", async () => {
      const bond = await make("/relationships", {
        sourceEntitySlug: "kael",
        targetEntitySlug: "sena",
        label: "Spies on",
        targetLabel: "Watched by",
        secret: true,
      });
      await setKnowledge("lore", loreId, [toKael()]);
      await setKnowledge("relationship", bond, [{ audience: "ALL_PLAYERS" }]);
      await setKnowledge("entity", kaelId, [toKael()]);
      await as(owner, "delete", world("/entities/kael")).expect((res) =>
        expect(res.status).toBeLessThan(300),
      );
      expect((await getKnowledge("lore", loreId)).grants).toEqual([]);

      await undoLatest(kaelId);

      expect((await getKnowledge("lore", loreId)).grants).toMatchObject([
        { character: { id: kaelId } },
      ]);
      expect((await getKnowledge("relationship", bond)).grants).toEqual([]);
      expect((await getKnowledge("entity", kaelId)).grants).toEqual([]);
    });

    it.each<[string, () => KnowledgeGrantInput[]]>([
      ["the same character twice", () => [toKael(), toKael()]],
      [
        "a character that isn't in this world",
        () => [{ audience: "CHARACTER", character: { id: "nobody" } }],
      ],
      [
        "a player who isn't in this world",
        () => [{ audience: "MEMBER", member: { id: "nobody" } }],
      ],
      ["a recipient without its id", () => [{ audience: "CHARACTER" }]],
      [
        "all players with a character named",
        () => [{ audience: "ALL_PLAYERS", character: { id: kaelId } }],
      ],
      [
        "an event that isn't in this world",
        () => [toKael({ from: { eventId: "nowhere" } })],
      ],
      [
        "a date that isn't ISO",
        () => [toKael({ from: { date: "last spring" } })],
      ],
    ])("refuses %s and saves nothing", async (_what, grants) => {
      await as(owner, "patch", world(`/knowledge/lore/${loreId}`))
        .send({ secret: false, set: grants() })
        .expect(400);

      expect(await getKnowledge("lore", loreId)).toEqual({
        secret: true,
        grants: [],
      });
    });

    it("keeps what another author revealed or took back since the first one read it", async () => {
      await setKnowledge("lore", loreId, [
        toKael(),
        { audience: "MEMBER", member: { id: tomasId } },
      ]);

      await changeKnowledge("lore", loreId, { remove: [toKael()] });
      await changeKnowledge("lore", loreId, {
        set: [{ audience: "CHARACTER", character: { id: senaId } }],
      });

      const { grants } = await getKnowledge("lore", loreId);
      expect(
        grants.map((grant) => grant.character?.name ?? grant.member?.id),
      ).toEqual(["Sena", tomasId]);
    });

    it("ignores taking it back from someone who doesn't know it", async () => {
      const { knowledge, entryId } = await changeKnowledge("lore", loreId, {
        remove: [toKael(), { audience: "ALL_PLAYERS" }],
      });

      expect(knowledge).toEqual({ secret: true, grants: [] });
      expect(entryId).toBeUndefined();
    });

    it("refuses a recipient both added and removed", async () => {
      await as(owner, "patch", world(`/knowledge/lore/${loreId}`))
        .send({ set: [toKael()], remove: [toKael()] })
        .expect(400);
    });

    it("refuses a new note over the limit, and keeps a longer one saved before it", async () => {
      const long = "n".repeat(KNOWLEDGE_NOTE_MAX + 1);
      const save = (note: string) =>
        as(owner, "patch", world(`/knowledge/lore/${loreId}`)).send({
          set: [toKael({ from: { eventId: siege }, note })],
        });
      await save("n".repeat(KNOWLEDGE_NOTE_MAX)).expect(200);
      await save(long).expect(400);
      await prisma.knowledgeGrant.updateMany({ data: { note: long } });

      const kept = await save(long).expect(200);
      await save(`${long}n`).expect(400);

      expect(kept.body.grants[0].note).toBe(long);
    });

    it("answers 404 for a record of another world and 400 for an unknown kind", async () => {
      const other = await as(owner, "post", "/v1/projects")
        .send({ name: "Elsewhere" })
        .expect(201);
      const path = `/v1/projects/${other.body.slug}/knowledge`;

      await as(owner, "get", `${path}/lore/${loreId}`).expect(404);
      await as(owner, "patch", `${path}/lore/${loreId}`)
        .send({ secret: false })
        .expect(404);
      await as(owner, "get", `${path}/scene/${loreId}`).expect(400);
    });

    it("is for authors only, and leaves no trace in a player's history", async () => {
      await setKnowledge("lore", loreId, [toKael({ note: "Overheard." })]);
      await setKnowledge("entity", kaelId, [toKael({ note: "Dreamt it." })]);

      for (const path of [
        `/knowledge/lore/${loreId}`,
        `/knowledge/characters/${kaelId}`,
      ]) {
        await as(mira, "get", world(path)).expect(403);
      }
      await as(mira, "patch", world(`/knowledge/lore/${loreId}`))
        .send({ secret: false })
        .expect(403);
      await as(mira, "patch", world("/players-now"))
        .send({ eventId: feast })
        .expect(403);
      await as(mira, "patch", world("/entities/kael"))
        .send({ summary: "A sailor." })
        .expect(200);
      const history = await as(mira, "get", world("/history")).expect(200);
      expect(history.body.entries).toHaveLength(1);
      expect(history.text).not.toMatch(/Overheard|Dreamt|knownBy|reveal/i);
    });
  });

  describe("saving a record with who knows it", () => {
    const grantsOf = async (kind: string, id: string) =>
      (await getKnowledge(kind, id)).grants.map(
        (grant) => grant.character?.name ?? grant.member?.id ?? "all players",
      );
    const foreign = async (audience: "CHARACTER" | "MEMBER") => {
      const other = await as(owner, "post", "/v1/projects")
        .send({ name: "Elsewhere" })
        .expect(201);
      if (audience === "MEMBER") {
        const member = await prisma.worldMember.create({
          data: {
            projectId: other.body.id,
            userId: mira.userId,
            role: "PLAYER",
          },
        });
        return { audience, member: { id: member.id } };
      }
      const character = await as(
        owner,
        "post",
        `/v1/projects/${other.body.slug}/entities`,
      )
        .send({ type: "CHARACTER", name: "Stranger" })
        .expect(201);
      return { audience, character: { id: character.body.id as string } };
    };
    const knowledge = () => ({ set: [toKael({ note: "Overheard." })] });

    /** How to create and then change each kind of record that takes it. */
    const RECORDS: [string, string, object, (id: string) => string, object][] =
      [
        [
          "entity",
          "/entities",
          { type: "CHARACTER", name: "Duke Orrin" },
          () => "/entities/duke-orrin",
          { summary: "A liar." },
        ],
        [
          "lore",
          "/lore",
          { title: "The Oath", content: "Sworn in salt." },
          () => "/lore/the-oath",
          { content: "Never sworn." },
        ],
        [
          "event",
          "/timeline",
          { name: "Ambush", date: "1150-01-01" },
          (id) => `/timeline/${id}`,
          { description: "At the ford." },
        ],
        [
          "era",
          "/timeline/eras",
          { name: "The Silence", startDate: 1100, endDate: 1200 },
          () => "/timeline/eras/the-silence",
          { description: "Nobody spoke." },
        ],
        [
          "relationship",
          "/relationships",
          {
            sourceEntitySlug: "kael",
            targetEntitySlug: "sena",
            label: "Spies on",
            targetLabel: "Watched by",
          },
          (id) => `/relationships/${id}`,
          { description: "For the duke." },
        ],
      ];

    it.each(RECORDS)(
      "creates and changes an %s and who knows it, in one history entry each that undoes both",
      async (kind, path, body, address, change) => {
        const id = await make(path, {
          ...body,
          secret: true,
          knowledge: knowledge(),
        });
        const entries = () =>
          prisma.ledgerEntry.count({ where: { projectId, targetId: id } });
        const created = await getKnowledge(kind, id);
        const createEntries = await entries();

        await as(owner, "patch", world(address(id)))
          .send({
            ...change,
            knowledge: {
              set: [{ audience: "MEMBER", member: { id: tomasId } }],
              remove: [toKael()],
            },
          })
          .expect(200);
        const changed = await grantsOf(kind, id);
        const changeEntries = await entries();
        await undoLatest(id);

        expect(created).toMatchObject({
          secret: true,
          grants: [{ character: { name: "Kael" }, note: "Overheard." }],
        });
        expect([createEntries, changeEntries]).toEqual([1, 2]);
        expect(changed).toEqual([tomasId]);
        // The article gets its earlier text back; the others had none.
        expect(await grantsOf(kind, id)).toEqual(
          kind === "lore" ? [] : ["Kael"],
        );
        const [field, value] = Object.entries(change)[0]!;
        const read = await as(owner, "get", world(address(id)));
        if (read.status === 200) expect(read.body[field]).not.toBe(value);
      },
    );

    it.each(RECORDS)(
      "saves nothing of an %s that names a character of another world",
      async (kind, path, body, address, change) => {
        const stranger = await foreign("CHARACTER");
        const count = () => prisma.ledgerEntry.count({ where: { projectId } });
        const before = await count();
        await as(owner, "post", world(path))
          .send({ ...body, knowledge: { set: [stranger] } })
          .expect(400);
        expect(await count()).toBe(before);

        const id = await make(path, body);
        const made = await count();
        await as(owner, "patch", world(address(id)))
          .send({ ...change, knowledge: { set: [toKael(), stranger] } })
          .expect(400);

        expect(await count()).toBe(made);
        expect(await grantsOf(kind, id)).toEqual([]);
      },
    );

    it("saves nothing that names a player of another world", async () => {
      const stranger = await foreign("MEMBER");

      await as(owner, "patch", world("/lore/the-betrayal"))
        .send({ content: "New words.", knowledge: { set: [stranger] } })
        .expect(400);

      const article = await as(owner, "get", world("/lore/the-betrayal"));
      expect(article.body.content).toBe("The duke sold the city.");
    });

    it("saves who knows new other names and status changes with a new entity", async () => {
      const id = await make("/entities", {
        type: "CHARACTER",
        name: "Duke Orrin",
        names: [
          { name: "Orrin the Kind" },
          { name: "The Salt King", secret: true, knowledge: knowledge() },
        ],
        statuses: [
          { status: "Wounded", eventId: council },
          {
            status: "Cursed",
            eventId: siege,
            secret: true,
            knowledge: { set: [{ audience: "ALL_PLAYERS" }] },
          },
        ],
      });

      const [names, statuses] = await Promise.all([
        prisma.entityName.findMany({
          where: { entityId: id },
          orderBy: { position: "asc" },
        }),
        prisma.entityStatus.findMany({
          where: { entityId: id },
          orderBy: { position: "asc" },
        }),
      ]);
      expect(await grantsOf("name", names[0]!.id)).toEqual([]);
      expect(await grantsOf("name", names[1]!.id)).toEqual(["Kael"]);
      expect(await grantsOf("status", statuses[0]!.id)).toEqual([]);
      expect(await grantsOf("status", statuses[1]!.id)).toEqual([
        "all players",
      ]);
    });

    it.each(["full lists", "patches"])(
      "changes who knows an entity's names and status changes with %s, and one undo reverses it all",
      async (how) => {
        await as(owner, "patch", world("/entities/sena"))
          .send({
            names: [
              { name: "The Gray Knife", secret: true, knowledge: knowledge() },
              { name: "Sen" },
            ],
            statuses: [
              {
                status: "Cursed",
                eventId: siege,
                secret: true,
                knowledge: knowledge(),
              },
            ],
          })
          .expect(200);
        const name = await prisma.entityName.findFirstOrThrow({
          where: { name: "The Gray Knife" },
        });
        const status = await prisma.entityStatus.findFirstOrThrow();
        const change = {
          set: [{ audience: "ALL_PLAYERS" }],
          remove: [toKael()],
        };

        await as(owner, "patch", world("/entities/sena"))
          .send(
            how === "patches"
              ? {
                  namesPatch: {
                    add: [
                      {
                        name: "Sister Salt",
                        secret: true,
                        knowledge: knowledge(),
                      },
                    ],
                    update: [{ id: name.id, knowledge: change }],
                  },
                  statusesPatch: {
                    update: [{ id: status.id, knowledge: change }],
                  },
                }
              : {
                  names: [
                    { name: "Sen" },
                    {
                      id: name.id,
                      name: name.name,
                      secret: true,
                      knowledge: change,
                    },
                    {
                      name: "Sister Salt",
                      secret: true,
                      knowledge: knowledge(),
                    },
                  ],
                  statuses: [
                    {
                      id: status.id,
                      status: "Cursed",
                      secret: true,
                      knowledge: change,
                    },
                  ],
                },
          )
          .expect(200);

        const added = await prisma.entityName.findFirstOrThrow({
          where: { name: "Sister Salt" },
        });
        expect(await grantsOf("name", name.id)).toEqual(["all players"]);
        expect(await grantsOf("name", added.id)).toEqual(["Kael"]);
        expect(await grantsOf("status", status.id)).toEqual(["all players"]);

        await undoLatest(senaId);

        expect(await grantsOf("name", name.id)).toEqual(["Kael"]);
        expect(await grantsOf("status", status.id)).toEqual(["Kael"]);
        expect(await prisma.knowledgeGrant.count()).toBe(2);
      },
    );

    it.each<[string, object]>([
      ["the character", { knowledge: { set: [] } }],
      ["a name", { names: [{ name: "Kay", knowledge: { set: [] } }] }],
      [
        "an added name",
        { namesPatch: { add: [{ name: "Kay", knowledge: {} }] } },
      ],
    ])(
      "refuses a player who says who knows %s, as any other author field",
      async (_what, body) => {
        const refused = await as(mira, "patch", world("/entities/kael"))
          .send({ summary: "A sailor.", ...body })
          .expect(403);
        const secret = await as(mira, "patch", world("/entities/kael"))
          .send({ secret: true })
          .expect(403);

        const answer = (text: string) =>
          text.replace(/change .*;/, "change it;");
        expect(answer(refused.body.message)).toBe(answer(secret.body.message));
        const kael = await prisma.entity.findUniqueOrThrow({
          where: { id: kaelId },
        });
        expect(kael.summary).toBeNull();
      },
    );
  });

  describe("telling players what was revealed to them", () => {
    let reveals: WorldRecordRevealed[];
    const listen = (reveal: WorldRecordRevealed) => void reveals.push(reveal);

    beforeEach(() => {
      reveals = [];
      module.get(EventEmitter2).on(WORLD_RECORD_REVEALED_EVENT, listen);
      return () =>
        module.get(EventEmitter2).off(WORLD_RECORD_REVEALED_EVENT, listen);
    });

    const reveal = (
      recordId: string,
      sessions: Session[],
      revealedIds = [recordId],
    ): WorldRecordRevealed => ({
      projectId,
      recipientUserIds: expect.toSatisfy(
        (ids: string[]) =>
          JSON.stringify([...ids].sort()) ===
          JSON.stringify(sessions.map((s) => s.userId).sort()),
      ),
      actorUserId: owner.userId,
      recordIds: [recordId],
      revealedIds,
    });

    it("names the player a record was revealed to, once", async () => {
      await setKnowledge("lore", loreId, [toKael()]);
      await setKnowledge("lore", loreId, [toKael({ note: "Overheard." })]);
      await changeKnowledge("lore", loreId, {
        set: [{ audience: "MEMBER", member: { id: miraId } }],
      });

      expect(reveals).toEqual([reveal(loreId, [mira])]);
    });

    it("names every player for all players, and nobody for a record that isn't secret", async () => {
      await setKnowledge("event", siege, [{ audience: "ALL_PLAYERS" }], false);
      await setKnowledge("lore", loreId, [{ audience: "ALL_PLAYERS" }]);

      expect(reveals).toEqual([reveal(loreId, [mira, tomas])]);
    });

    it("waits until the players' present or an earlier start reaches the reveal", async () => {
      await playersNow({ eventId: council }).expect(200);
      await setKnowledge("lore", loreId, [
        toKael({ from: { eventId: feast } }),
      ]);
      expect(reveals).toEqual([]);
      await playersNow({ eventId: siege }).expect(200);
      expect(reveals).toEqual([]);

      await setKnowledge("lore", loreId, [
        toKael({ from: { eventId: siege } }),
      ]);
      expect(reveals).toEqual([reveal(loreId, [mira])]);

      await playersNow({ eventId: council }).expect(200);
      await playersNow({ eventId: feast }).expect(200);
      expect(reveals).toEqual([reveal(loreId, [mira]), reveal(loreId, [mira])]);
    });

    it("announces a record that is no longer secret and a quest shown to players", async () => {
      const quest = await make("/quests", { name: "Free the Prince" });
      await as(owner, "patch", world("/quests/free-the-prince"))
        .send({ shownToPlayers: true })
        .expect(200);
      await as(owner, "patch", world("/lore/the-betrayal"))
        .send({ secret: false })
        .expect(200);

      expect(reveals).toEqual([
        reveal(quest, [mira, tomas]),
        reveal(loreId, [mira, tomas]),
      ]);
    });

    it("says nothing about ordinary writing, hiding, and deleting", async () => {
      await make("/lore", { title: "Tides", content: "They rise." });
      await makeEvent("Harvest", "1150-01-01");
      await as(owner, "patch", world("/entities/sena"))
        .send({ summary: "A knife.", names: [{ name: "Sen" }] })
        .expect(200);
      await as(owner, "patch", world("/entities/sena"))
        .send({ secret: true })
        .expect(200);
      await as(owner, "delete", world("/lore/the-betrayal"));

      expect(reveals).toEqual([]);
    });

    it("announces a new secret record saved with who knows it", async () => {
      const id = await make("/lore", {
        title: "The Oath",
        content: "Sworn in salt.",
        secret: true,
        knowledge: { set: [toKael()] },
      });

      expect(reveals).toEqual([reveal(id, [mira])]);
    });

    it("names the record a name, a status change, or a section belongs to, and waits while it is hidden", async () => {
      await as(owner, "patch", world("/entities/sena"))
        .send({
          names: [
            {
              name: "The Gray Knife",
              secret: true,
              knowledge: { set: [toKael()] },
            },
          ],
        })
        .expect(200);
      const name = await prisma.entityName.findFirstOrThrow();
      expect(reveals).toEqual([reveal(senaId, [mira], [name.id])]);
      reveals = [];
      await as(owner, "patch", world("/entities/sena"))
        .send({
          statuses: [
            {
              status: "Cursed",
              eventId: siege,
              secret: true,
              knowledge: { set: [toKael()] },
            },
          ],
        })
        .expect(200);
      const status = await prisma.entityStatus.findFirstOrThrow();
      expect(reveals).toEqual([reveal(senaId, [mira], [status.id])]);
      reveals = [];

      const sectionId = "s".repeat(20);
      await prisma.textSection.create({
        data: {
          id: sectionId,
          projectId,
          loreArticleId: loreId,
          field: "content",
          body: "He was paid in salt.",
        },
      });
      await setKnowledge("section", sectionId, [toKael()]);
      expect(reveals).toEqual([]);
      await setKnowledge("lore", loreId, [{ audience: "ALL_PLAYERS" }]);

      expect(reveals).toEqual([reveal(loreId, [mira, tomas])]);
      reveals = [];
      await setKnowledge("section", sectionId, [
        { audience: "MEMBER", member: { id: tomasId } },
      ]);
      expect(reveals).toEqual([reveal(loreId, [tomas], [sectionId])]);
    });

    it("says nothing about a relationship until both of its ends are shown", async () => {
      const duke = await make("/entities", {
        type: "CHARACTER",
        name: "Duke Orrin",
        secret: true,
      });
      const bond = await make("/relationships", {
        sourceEntitySlug: "kael",
        targetEntitySlug: "duke-orrin",
        label: "Son of",
        targetLabel: "Father of",
        secret: true,
        knowledge: { set: [toKael()] },
      });
      expect(reveals).toEqual([]);

      await setKnowledge("entity", duke, [toKael()]);

      expect(reveals).toEqual([
        {
          ...reveal(duke, [mira], [duke, bond].sort()),
          recordIds: [duke, bond].sort(),
        },
      ]);
    });

    it("says nothing about a save that is refused", async () => {
      await as(owner, "patch", world("/lore/the-betrayal"))
        .send({
          secret: false,
          knowledge: {
            set: [{ audience: "CHARACTER", character: { id: "nobody" } }],
          },
        })
        .expect(400);

      expect(reveals).toEqual([]);
    });

    it("announces changes made together over MCP once", async () => {
      const { key } = await module
        .get(ApiKeysService)
        .create(projectId, owner.userId, {
          name: "ai",
          permissions: "READ_WRITE",
        });
      const client = new TestMcpClient(app, "/v1/mcp/saltmere", key);
      await client.initialize();

      const res = await client.call("knowledge", {
        change: [
          {
            kind: "lore",
            target: "the-betrayal",
            reveal: [{ characterSlug: "kael", from: { eventId: siege } }],
          },
        ],
        players_now: { eventId: siege },
      });

      expect(res.ok, res.text).toBe(true);
      expect(reveals).toEqual([reveal(loreId, [mira])]);
    });
  });

  it("lists what a character knows in story order", async () => {
    const quest = await make("/quests", { name: "Free the Prince" });
    const { id: status } = await prisma.entityStatus.create({
      data: { entityId: senaId, status: "Cursed", secret: true, position: 0 },
    });
    await setKnowledge("quest", quest, [toKael({ from: { eventId: feast } })]);
    await setKnowledge("status", status, [
      toKael({ from: { eventId: council } }),
    ]);
    await setKnowledge("lore", loreId, [toKael({ note: "Was there." })]);
    await setKnowledge("event", siege, [{ audience: "ALL_PLAYERS" }]);
    await playersNow({ eventId: siege }).expect(200);

    const res = await as(
      owner,
      "get",
      world(`/knowledge/characters/${kaelId}`),
    ).expect(200);

    expect(res.body).toEqual([
      {
        kind: "lore",
        id: loreId,
        label: "The Betrayal",
        record: {
          model: "LoreArticle",
          name: "The Betrayal",
          slug: "the-betrayal",
          entityType: null,
          itemTypeSlug: null,
        },
        from: null,
        active: true,
        note: "Was there.",
      },
      {
        kind: "status",
        id: status,
        label: "Cursed",
        record: {
          model: "Entity",
          name: "Sena",
          slug: "sena",
          entityType: "CHARACTER",
          itemTypeSlug: null,
        },
        from: {
          eventId: council,
          label: "Council",
          date: "1100-01-01",
          dateWritten: null,
        },
        active: true,
        note: null,
      },
      {
        kind: "quest",
        id: quest,
        label: "Free the Prince",
        record: {
          model: "Quest",
          name: "Free the Prince",
          slug: "free-the-prince",
          entityType: null,
          itemTypeSlug: null,
        },
        from: {
          eventId: feast,
          label: "Feast",
          date: "1300-01-01",
          dateWritten: null,
        },
        active: false,
        note: null,
      },
    ]);
  });

  it("exports who knows what and the players' present", async () => {
    await setKnowledge("lore", loreId, [toKael({ note: "Overheard." })]);
    await playersNow({ eventId: siege }).expect(200);

    const res = await as(owner, "get", world("/export")).expect(200);

    const exported = JSON.parse(res.text) as Record<string, unknown>;
    expect(exported.project).toMatchObject({ playersNowEventId: siege });
    expect(exported.knowledgeGrants).toMatchObject([
      { loreArticleId: loreId, characterId: kaelId, note: "Overheard." },
    ]);
  });

  describe("over MCP", () => {
    async function connect(session: Session) {
      const { key } = await module
        .get(ApiKeysService)
        .create(projectId, session.userId, {
          name: "ai",
          permissions: "READ_WRITE",
        });
      const client = new TestMcpClient(app, "/v1/mcp/saltmere", key);
      await client.initialize();
      return client;
    }

    it("reveals to one character without touching the others, and moves the players' present", async () => {
      const client = await connect(owner);
      await setKnowledge("lore", loreId, [
        { audience: "MEMBER", member: { id: tomasId } },
        toKael({ from: { eventId: council }, note: "Overheard." }),
      ]);

      const res = await client.call<{ historyEntryId: string }>("knowledge", {
        change: [
          {
            kind: "lore",
            target: "the-betrayal",
            reveal: [
              { characterSlug: "kael", from: { eventId: siege } },
              { characterSlug: "sena" },
            ],
            hide: [{ memberId: tomasId }],
          },
        ],
        players_now: { eventId: council },
      });

      expect(res.ok, res.text).toBe(true);
      const read = await client.call<{
        grants: object[];
        players: { name: string; characters: object[] }[];
      }>("get_knowledge", { kind: "lore", target: "the-betrayal" });
      expect(read.data.grants).toMatchObject([
        {
          character: { slug: "kael" },
          from: { eventId: siege },
          active: false,
          note: "Overheard.",
        },
        { character: { slug: "sena" }, active: true },
      ]);
      expect(read.data.players.map((player) => player.characters)).toEqual([
        [{ name: "Kael", slug: "kael" }],
        [{ name: "Sena", slug: "sena" }],
      ]);
      const overview = await client.call<{ timeline: object }>("get_project");
      expect(overview.data.timeline).toMatchObject({
        playersNow: { eventId: council, label: "Council" },
      });

      await undo(res.data.historyEntryId);
      expect(
        (await getKnowledge("lore", loreId)).grants.map((g) => g.audience),
      ).toEqual(["CHARACTER", "MEMBER"]);
    });

    it("tells a character's knowledge to an author and offers a player none of the tools", async () => {
      await setKnowledge("lore", loreId, [toKael()]);
      const author = await connect(owner);
      const player = await connect(mira);

      const known = await author.call<{ label: string }[]>(
        "get_character_knowledge",
        { characterSlug: "kael" },
      );

      expect(known.data.map((item) => item.label)).toEqual(["The Betrayal"]);
      const offered = await player.listTools();
      expect(offered).not.toContain("get_knowledge");
      expect(offered).not.toContain("get_character_knowledge");
      expect(offered).not.toContain("knowledge");
      const article = await player.call("get_lore_article", {
        articleSlug: "the-betrayal",
      });
      expect(article.ok, article.text).toBe(true);
    });

    it("ignores hiding something from someone it isn't revealed to", async () => {
      const client = await connect(owner);

      const res = await client.call("knowledge", {
        change: [
          {
            kind: "lore",
            target: "the-betrayal",
            hide: [{ characterSlug: "kael" }],
          },
        ],
      });

      expect(res.ok, res.text).toBe(true);
      expect((await getKnowledge("lore", loreId)).grants).toEqual([]);
    });
  });
});
