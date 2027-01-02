import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import {
  VIEW_AS_HEADER,
  type MemberNotesResponse,
  type MemberNoteView,
} from "@loreum/types";
import { PrismaService } from "../prisma/prisma.service";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { WORLD_READ_ONLY_MESSAGE } from "../billing/entitlements.service";
import { ProjectsService } from "../projects/projects.service";
import { TestMcpClient } from "../test/mcp-client";
import { cleanDatabase, createTestApp } from "../test/helpers";
import {
  worldMembersFixture,
  type Member,
  type Session,
} from "../test/world-members";

describe("Notes", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let fixture: ReturnType<typeof worldMembersFixture>;

  let owner: Session;
  let gm: Member;
  let mira: Member;
  let tom: Member;
  let slug: string;
  let feastId: string;
  let duelId: string;

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    process.env.BILLING_ENABLED = "false";
    ({ app, prisma, module } = await createTestApp());
    fixture = worldMembersFixture(app, prisma, module);
  });

  afterAll(async () => {
    delete process.env.COLLABORATION_ENABLED;
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    owner = await fixture.signIn("Dana");
    const project = await module
      .get(ProjectsService)
      .create(owner.userId, { name: "Saltmere", kind: "TABLETOP" });
    slug = project.slug;
    gm = await fixture.join(owner, slug, "AUTHOR", "Ravi");
    mira = await fixture.join(owner, slug, "PLAYER", "Mira");
    tom = await fixture.join(owner, slug, "PLAYER", "Tom");
    await as(owner, "put", `/v1/projects/${slug}/timeline-config`)
      .send({ timelineMode: "custom" })
      .expect(200);
    const feast = await as(owner, "post", `/v1/projects/${slug}/timeline`)
      .send({
        name: "The Feast",
        date: "1",
        dateValue: 1,
        description: "A feast.",
      })
      .expect(201);
    feastId = feast.body.id;
    const duel = await as(owner, "post", `/v1/projects/${slug}/timeline`)
      .send({ name: "The Duel", date: "5", dateValue: 5 })
      .expect(201);
    duelId = duel.body.id;
  });

  const as: ReturnType<typeof worldMembersFixture>["as"] = (...args) =>
    fixture.as(...args);
  const notes = (path = "") => `/v1/projects/${slug}/notes${path}`;

  async function write(
    by: Session,
    title: string,
    extra: Record<string, unknown> = {},
  ): Promise<MemberNoteView> {
    const res = await as(by, "post", notes())
      .send({ title, body: `${title} body`, ...extra })
      .expect(201);
    return res.body;
  }

  async function titlesSeenBy(viewer: Session): Promise<string[]> {
    const res = await as(viewer, "get", notes()).expect(200);
    return (res.body as MemberNotesResponse).notes.map((n) => n.title).sort();
  }

  describe("who reads a note", () => {
    beforeEach(async () => {
      await write(mira, "Mira private");
      await write(mira, "Mira to the GM", { audience: "GM" });
      await write(mira, "Mira to the party", { audience: "PARTY" });
      await write(owner, "Dana private");
    });

    it("shows a player their own notes and the party's", async () => {
      expect(await titlesSeenBy(mira)).toEqual([
        "Mira private",
        "Mira to the GM",
        "Mira to the party",
      ]);
      expect(await titlesSeenBy(tom)).toEqual(["Mira to the party"]);
    });

    it("never shows a player's private note to the owner or a GM", async () => {
      expect(await titlesSeenBy(owner)).toEqual([
        "Dana private",
        "Mira to the GM",
        "Mira to the party",
      ]);
      expect(await titlesSeenBy(gm)).toEqual([
        "Mira to the GM",
        "Mira to the party",
      ]);

      const hidden = await prisma.memberNote.findFirstOrThrow({
        where: { title: "Mira private" },
      });
      await as(owner, "get", notes(`/${hidden.id}`)).expect(404);
      await as(owner, "delete", notes(`/${hidden.id}`)).expect(404);
      await as(gm, "patch", notes(`/${hidden.id}`))
        .send({ title: "Read it" })
        .expect(404);
    });

    it("leaves other members' private notes out of the owner's full export", async () => {
      const res = await as(owner, "get", `/v1/projects/${slug}/export`).expect(
        200,
      );
      expect(
        (res.body.memberNotes as { title: string }[])
          .map((n) => n.title)
          .sort(),
      ).toEqual(["Dana private", "Mira to the GM", "Mira to the party"]);
    });

    it("exports a player's own notes and nobody else's", async () => {
      await write(tom, "Tom private");

      const res = await as(mira, "get", notes("/export")).expect(200);
      expect(res.headers["content-disposition"]).toBe(
        `attachment; filename="${slug}-notes.json"; filename*=UTF-8''${slug}-notes.json`,
      );
      expect(
        (res.body.notes as { title: string; audience: string }[]).map((n) => [
          n.title,
          n.audience,
        ]),
      ).toEqual([
        ["Mira private", "PRIVATE"],
        ["Mira to the GM", "GM"],
        ["Mira to the party", "PARTY"],
      ]);
    });
  });

  describe("party notes", () => {
    async function storedBody(noteId: string): Promise<string> {
      const stored = await prisma.memberNote.findUniqueOrThrow({
        where: { id: noteId },
      });
      return stored.body;
    }

    it("refuses another player's edit of a party note and leaves it unchanged", async () => {
      const note = await write(mira, "Mira's theory", { audience: "PARTY" });

      const res = await as(tom, "patch", notes(`/${note.id}`))
        .send({ body: "Tom's theory", baseUpdatedAt: note.updatedAt })
        .expect(403);

      expect(res.body.message).toBe("Only the note's writer can change it.");
      expect(await storedBody(note.id)).toBe("Mira's theory body");
      const seen = await as(tom, "get", notes(`/${note.id}`)).expect(200);
      expect(seen.body).toMatchObject({ canEdit: false, canDelete: false });
    });

    it("lets the writer edit their party note", async () => {
      const note = await write(mira, "Mira's theory", { audience: "PARTY" });

      const res = await as(mira, "patch", notes(`/${note.id}`))
        .send({ body: "Revised", baseUpdatedAt: note.updatedAt })
        .expect(200);

      expect(res.body).toMatchObject({
        body: "Revised",
        lastEditedBy: null,
        canEdit: true,
        canDelete: true,
      });
    });

    it("refuses an edit of a player's party note by a GM without admin rights", async () => {
      await as(owner, "patch", `/v1/projects/${slug}/members/${gm.memberId}`)
        .send({ isAdmin: false })
        .expect(200);
      const note = await write(mira, "Mira's theory", { audience: "PARTY" });

      await as(gm, "patch", notes(`/${note.id}`))
        .send({ body: "GM's version" })
        .expect(403);

      expect(await storedBody(note.id)).toBe("Mira's theory body");
    });

    it("lets the owner and a GM with admin rights delete a player's party note without editing it", async () => {
      const first = await write(mira, "First", { audience: "PARTY" });
      const second = await write(mira, "Second", { audience: "PARTY" });

      const seenByOwner = await as(owner, "get", notes(`/${first.id}`)).expect(
        200,
      );
      expect(seenByOwner.body).toMatchObject({
        canEdit: false,
        canDelete: true,
      });
      await as(owner, "delete", notes(`/${first.id}`)).expect(204);
      await as(gm, "delete", notes(`/${second.id}`)).expect(204);

      expect(await titlesSeenBy(mira)).toEqual([]);
    });

    it("shows a GM viewing the world as a player what that player could edit and delete", async () => {
      const miras = await write(mira, "Mira's", { audience: "PARTY" });
      const ravis = await write(gm, "Ravi's", { audience: "PARTY" });
      const seenAsMira = async (id: string) => {
        const res = await as(gm, "get", notes(`/${id}`))
          .set(VIEW_AS_HEADER, mira.memberId)
          .expect(200);
        return { canEdit: res.body.canEdit, canDelete: res.body.canDelete };
      };

      expect(await seenAsMira(miras.id)).toEqual({
        canEdit: true,
        canDelete: true,
      });
      expect(await seenAsMira(ravis.id)).toEqual({
        canEdit: false,
        canDelete: false,
      });
    });

    it("lets another player edit a party session note and credits their edit", async () => {
      const note = await write(mira, "Session one", {
        audience: "PARTY",
        timelineEventId: feastId,
      });

      const res = await as(tom, "patch", notes(`/${note.id}`))
        .send({ body: "We met the duke.", baseUpdatedAt: note.updatedAt })
        .expect(200);

      expect(res.body.author.name).toBe("Mira");
      expect(res.body.lastEditedBy.name).toBe("Tom");
      expect(res.body.body).toBe("We met the duke.");
    });

    it("refuses an edit made to an older copy of the note", async () => {
      const note = await write(mira, "Session one", {
        audience: "PARTY",
        timelineEventId: feastId,
      });
      await as(tom, "patch", notes(`/${note.id}`))
        .send({ body: "Tom's version", baseUpdatedAt: note.updatedAt })
        .expect(200);

      await as(mira, "patch", notes(`/${note.id}`))
        .send({ body: "Mira's version", baseUpdatedAt: note.updatedAt })
        .expect(409);
      const saved = await as(mira, "get", notes(`/${note.id}`)).expect(200);
      expect(saved.body.body).toBe("Tom's version");
    });

    it("lets only the writer change who reads a note", async () => {
      const note = await write(mira, "Session one", { audience: "PARTY" });

      await as(tom, "patch", notes(`/${note.id}`))
        .send({ audience: "PRIVATE" })
        .expect(403);
    });

    it("stops a player writing party notes once an admin turns it off, and keeps their private notes", async () => {
      const shared = await write(tom, "Tom's party note", {
        audience: "PARTY",
        timelineEventId: feastId,
      });
      await as(
        owner,
        "patch",
        `/v1/projects/${slug}/members/${mira.memberId}/abilities`,
      )
        .send({ partyNotes: false })
        .expect(200);

      await as(mira, "post", notes())
        .send({ title: "Party", body: "", audience: "PARTY" })
        .expect(403);
      await as(mira, "patch", notes(`/${shared.id}`))
        .send({ body: "Changed" })
        .expect(403);
      const mine = await write(mira, "Still mine");
      await as(mira, "patch", notes(`/${mine.id}`))
        .send({ audience: "PARTY" })
        .expect(403);
      expect(await titlesSeenBy(mira)).toEqual([
        "Still mine",
        "Tom's party note",
      ]);
    });
  });

  it("stops a read-only member writing notes", async () => {
    await prisma.worldMember.update({
      where: { id: mira.memberId },
      // Tests run with billing off, where a plan-limit lock has no effect
      // (see memberStatusInEffect), so this member is read-only for another
      // reason.
      data: { status: "READ_ONLY", statusReason: null },
    });

    await as(mira, "post", notes())
      .send({ title: "Anything", body: "" })
      .expect(403);
  });

  describe("in a world its owner's plan made read-only", () => {
    async function makeReadOnly() {
      await prisma.project.update({
        where: { slug },
        data: { readOnlySince: new Date("2026-12-01T00:00:00Z") },
      });
    }

    it("refuses new, edited, and deleted notes with the world's read-only message", async () => {
      const note = await write(mira, "Before the lock");
      await makeReadOnly();
      process.env.BILLING_ENABLED = "true";
      try {
        const create = await as(owner, "post", notes())
          .send({ title: "Anything", body: "" })
          .expect(403);
        const edit = await as(mira, "patch", notes(`/${note.id}`))
          .send({ body: "Changed" })
          .expect(403);
        const remove = await as(mira, "delete", notes(`/${note.id}`)).expect(
          403,
        );
        const list = await as(mira, "get", notes()).expect(200);

        expect([
          create.body.message,
          edit.body.message,
          remove.body.message,
        ]).toEqual([
          WORLD_READ_ONLY_MESSAGE,
          WORLD_READ_ONLY_MESSAGE,
          WORLD_READ_ONLY_MESSAGE,
        ]);
        expect(list.body.canWrite).toBe(false);
        expect(list.body.canWriteParty).toBe(false);
      } finally {
        process.env.BILLING_ENABLED = "false";
      }
      expect(await titlesSeenBy(mira)).toEqual(["Before the lock"]);
    });

    it("lets members write notes while billing is off, as every other write does", async () => {
      await makeReadOnly();

      await as(mira, "post", notes())
        .send({ title: "Anything", body: "" })
        .expect(201);
    });
  });

  it("keeps a removed player's notes: shared ones credited to them, private ones for when they return", async () => {
    await write(mira, "Mira private");
    await write(mira, "Mira to the party", { audience: "PARTY" });
    await as(
      owner,
      "delete",
      `/v1/projects/${slug}/members/${mira.memberId}`,
    ).expect(204);

    const seen = await as(owner, "get", notes()).expect(200);
    expect(
      (seen.body as MemberNotesResponse).notes.map((n) => [n.title, n.author]),
    ).toEqual([
      [
        "Mira to the party",
        { userId: mira.userId, name: "Mira", avatarUrl: null, role: null },
      ],
    ]);
    await as(mira, "get", notes()).expect(404);

    const link = await as(owner, "post", `/v1/projects/${slug}/members/invites`)
      .send({ role: "PLAYER", email: mira.email, expiresInDays: 7 })
      .expect(201);
    const token = new URL(link.body.url).pathname.split("/").pop()!;
    await as(mira, "post", `/v1/invites/${token}/accept`).expect(201);
    expect(await titlesSeenBy(mira)).toEqual([
      "Mira private",
      "Mira to the party",
    ]);
  });

  describe("session notes", () => {
    it("names the event for readers who can see it, and refuses one about an event the player can't read", async () => {
      await as(owner, "put", `/v1/projects/${slug}/timeline-config`)
        .send({ publicUntil: { dateValue: 2 } })
        .expect(200);

      const note = await write(mira, "Feast night", {
        audience: "PARTY",
        timelineEventId: feastId,
        sessionDate: "2026-12-12",
      });
      expect(note.event).toEqual({
        model: "TimelineEvent",
        id: feastId,
        name: "The Feast",
        slug: null,
        entityType: null,
      });
      expect(note.sessionDate).toBe("2026-12-12");

      await as(mira, "post", notes())
        .send({ title: "Duel", body: "", timelineEventId: duelId })
        .expect(404);
      const prep = await write(gm, "Duel prep", {
        audience: "PARTY",
        timelineEventId: duelId,
      });
      const seen = await as(tom, "get", notes(`/${prep.id}`)).expect(200);
      expect(seen.body.event).toBeNull();
      expect(seen.body.isSessionNote).toBe(true);
    });

    it("lets a GM add a session note to the event's description, once, as a recorded edit", async () => {
      const note = await write(mira, "Feast night", {
        audience: "PARTY",
        timelineEventId: feastId,
      });

      await as(mira, "post", notes(`/${note.id}/add-to-world`))
        .send({ to: "event" })
        .expect(403);
      const res = await as(gm, "post", notes(`/${note.id}/add-to-world`))
        .send({ to: "event" })
        .expect(201);

      expect(res.body.addedToWorld).toEqual({
        model: "TimelineEvent",
        id: feastId,
        name: "The Feast",
        slug: null,
        entityType: null,
      });
      const event = await prisma.timelineEvent.findUniqueOrThrow({
        where: { id: feastId },
      });
      expect(event.description).toBe(
        "A feast.\n\n## Feast night\n\nFeast night body",
      );
      const entry = await prisma.ledgerEntry.findFirstOrThrow({
        where: {
          targetModel: "TimelineEvent",
          targetId: feastId,
          operation: "UPDATE",
        },
      });
      expect(entry.actorUserId).toBe(gm.userId);

      await as(gm, "post", notes(`/${note.id}/add-to-world`))
        .send({ to: "lore" })
        .expect(409);
    });

    it("leaves the marker of a secret section out of a note added to the world", async () => {
      const note = await write(mira, "Feast night", {
        audience: "PARTY",
        timelineEventId: feastId,
        body: "We ate.\n\n<!-- loreum:section feastsecret0000000000000 -->\n\nWe left.",
      });

      await as(gm, "post", notes(`/${note.id}/add-to-world`))
        .send({ to: "event" })
        .expect(201);

      const event = await prisma.timelineEvent.findUniqueOrThrow({
        where: { id: feastId },
      });
      expect(event.description).toBe(
        "A feast.\n\n## Feast night\n\nWe ate.\n\nWe left.",
      );
    });

    it("lets a GM add a session note as a new lore article about the event", async () => {
      const note = await write(gm, "The duke's toast", {
        audience: "GM",
        timelineEventId: feastId,
      });

      const res = await as(owner, "post", notes(`/${note.id}/add-to-world`))
        .send({ to: "lore" })
        .expect(201);

      const article = await prisma.loreArticle.findFirstOrThrow({
        where: { title: "The duke's toast" },
      });
      expect(article).toMatchObject({
        content: "The duke's toast body",
        timelineEventId: feastId,
      });
      expect(res.body.addedToWorld).toMatchObject({
        model: "LoreArticle",
        id: article.id,
        slug: article.slug,
      });
    });
  });
  describe("undoing Add to the world", () => {
    async function undoCopy(model: string, id: string) {
      const entry = await prisma.ledgerEntry.findFirstOrThrow({
        where: { targetModel: model, targetId: id },
        orderBy: { sequence: "desc" },
      });
      await as(gm, "post", `/v1/projects/${slug}/history/${entry.id}/undo`)
        .send({})
        .expect(200);
    }

    it("makes a note added as a lore article addable again", async () => {
      const note = await write(gm, "The toast", {
        audience: "GM",
        timelineEventId: feastId,
      });
      const added = await as(gm, "post", notes(`/${note.id}/add-to-world`))
        .send({ to: "lore" })
        .expect(201);
      await undoCopy("LoreArticle", added.body.addedToWorld.id);

      const after = await as(gm, "get", notes(`/${note.id}`)).expect(200);
      expect(after.body).toMatchObject({
        isAddedToWorld: false,
        addedToWorld: null,
        canAddToWorld: true,
      });
      await as(gm, "post", notes(`/${note.id}/add-to-world`))
        .send({ to: "lore" })
        .expect(201);
    });

    it("makes a note added to an event's description addable again", async () => {
      const note = await write(gm, "The toast", {
        audience: "GM",
        timelineEventId: feastId,
      });
      await as(gm, "post", notes(`/${note.id}/add-to-world`))
        .send({ to: "event" })
        .expect(201);
      await undoCopy("TimelineEvent", feastId);

      const event = await prisma.timelineEvent.findUniqueOrThrow({
        where: { id: feastId },
      });
      expect(event.description).toBe("A feast.");
      const after = await as(gm, "get", notes(`/${note.id}`)).expect(200);
      expect(after.body.isAddedToWorld).toBe(false);
      await as(gm, "post", notes(`/${note.id}/add-to-world`))
        .send({ to: "event" })
        .expect(201);
    });
  });

  describe("a note's session", () => {
    it("lets another party member edit the text and keeps the event", async () => {
      const note = await write(mira, "Feast night", {
        audience: "PARTY",
        timelineEventId: feastId,
        sessionDate: "2026-12-12",
      });

      await as(tom, "patch", notes(`/${note.id}`))
        .send({ timelineEventId: null })
        .expect(403);
      await as(tom, "patch", notes(`/${note.id}`))
        .send({ sessionDate: "2026-12-13" })
        .expect(403);
      const res = await as(tom, "patch", notes(`/${note.id}`))
        .send({
          body: "Edited",
          timelineEventId: feastId,
          sessionDate: "2026-12-12",
        })
        .expect(200);
      expect(res.body).toMatchObject({
        body: "Edited",
        event: { id: feastId },
        sessionDate: "2026-12-12",
      });
    });

    it("doesn't let the writer clear an event they can no longer read", async () => {
      const note = await write(mira, "Feast night", {
        audience: "PARTY",
        timelineEventId: feastId,
      });
      await as(owner, "put", `/v1/projects/${slug}/timeline-config`)
        .send({ publicUntil: { dateValue: 0 } })
        .expect(200);

      await as(mira, "patch", notes(`/${note.id}`))
        .send({ timelineEventId: null })
        .expect(404);
      const stored = await prisma.memberNote.findUniqueOrThrow({
        where: { id: note.id },
      });
      expect(stored.timelineEventId).toBe(feastId);
    });

    it("answers a filter by an event the player can't read as not found", async () => {
      await as(owner, "put", `/v1/projects/${slug}/timeline-config`)
        .send({ publicUntil: { dateValue: 2 } })
        .expect(200);

      await as(mira, "get", notes(`?eventId=${duelId}`)).expect(404);
    });
  });

  it("shows a note to the GM only to its writer, the owner, and the GMs", async () => {
    const note = await write(mira, "For the GM", { audience: "GM" });

    await as(mira, "get", notes(`/${note.id}`)).expect(200);
    await as(owner, "get", notes(`/${note.id}`)).expect(200);
    await as(gm, "get", notes(`/${note.id}`)).expect(200);
    await as(tom, "get", notes(`/${note.id}`)).expect(404);
  });

  it("answers a note id from another world as not found", async () => {
    const other = await module
      .get(ProjectsService)
      .create(owner.userId, { name: "Elsewhere" });
    const stray = await prisma.memberNote.create({
      data: {
        projectId: other.id,
        authorUserId: owner.userId,
        audience: "PARTY",
        title: "Elsewhere",
        body: "",
      },
    });

    await as(owner, "get", notes(`/${stray.id}`)).expect(404);
    await as(owner, "patch", notes(`/${stray.id}`))
      .send({ title: "Moved" })
      .expect(404);
    await as(owner, "delete", notes(`/${stray.id}`)).expect(404);
  });

  it("doesn't let a GM without admin rights delete another member's party note", async () => {
    await as(owner, "patch", `/v1/projects/${slug}/members/${gm.memberId}`)
      .send({ isAdmin: false })
      .expect(200);
    const note = await write(mira, "Shared", { audience: "PARTY" });

    await as(gm, "delete", notes(`/${note.id}`)).expect(403);
  });

  it("deletes a deleted account's private notes and keeps its shared ones", async () => {
    await write(mira, "Mira private");
    await write(mira, "Mira to the party", { audience: "PARTY" });
    await prisma.user.delete({ where: { id: mira.userId } });

    const left = await prisma.memberNote.findMany({ select: { title: true } });
    expect(left).toEqual([{ title: "Mira to the party" }]);
    const seen = await as(owner, "get", notes()).expect(200);
    expect(seen.body.notes[0].author).toEqual({
      userId: null,
      name: "Former member",
      avatarUrl: null,
      role: null,
    });
  });

  describe("how many notes there can be", () => {
    const store = (by: Session, count: number, body = "") =>
      prisma.project
        .findUniqueOrThrow({ where: { slug } })
        .then(({ id: projectId }) =>
          prisma.memberNote.createMany({
            data: Array.from({ length: count }, (_, n) => ({
              projectId,
              authorUserId: by.userId,
              audience: "PARTY" as const,
              title: `Note ${n}`,
              body,
              updatedAt: new Date(Date.UTC(2027, 0, 1, 0, 0, n)),
            })),
          }),
        );

    it("lists notes a page at a time, without their texts", async () => {
      await store(mira, 3, "A long tale.");
      const page = async (query: string) => {
        const { body } = await as(tom, "get", notes(query)).expect(200);
        for (const note of body.notes) expect(note).not.toHaveProperty("body");
        return [body.total, body.notes.map((n: MemberNoteView) => n.title)];
      };

      expect(await page("?limit=2")).toEqual([3, ["Note 2", "Note 1"]]);
      expect(await page("?limit=2&offset=2")).toEqual([3, ["Note 0"]]);
      await as(tom, "get", notes("?limit=101")).expect(400);
      await as(tom, "get", notes("?offset=-1")).expect(400);
    });

    it("lists 50 notes unless it is asked for another number", async () => {
      await store(mira, 51);
      const { body } = await as(tom, "get", notes()).expect(200);
      expect(body.notes).toHaveLength(50);
      expect(body.total).toBe(51);
    });

    it("refuses a member's note past 1,000 in one world, and nobody else's", async () => {
      await store(mira, 1_000);
      const { body } = await as(mira, "post", notes())
        .send({ title: "One more", body: "" })
        .expect(400);
      expect(body.message).toBe(
        "You have 1,000 notes in this world. Delete one before you add more.",
      );
      await write(tom, "Tom's first");

      const last = await prisma.memberNote.findFirstOrThrow({
        where: { title: "Note 0" },
      });
      await as(mira, "delete", notes(`/${last.id}`)).expect(204);
      await write(mira, "One more");
    });

    it("exports every one of a member's notes with its text", async () => {
      await store(mira, 120, "A tale.");
      const { body } = await as(mira, "get", notes("/export")).expect(200);
      expect(body).toMatchObject({ format: "loreum-notes", version: 1 });
      expect(body.notes).toHaveLength(120);
      expect(new Set(body.notes.map((n: MemberNoteView) => n.title)).size).toBe(
        120,
      );
      expect(body.notes[119].body).toBe("A tale.");
    });

    it("exports an empty list for a member without notes", async () => {
      const { body } = await as(mira, "get", notes("/export")).expect(200);
      expect(body.notes).toEqual([]);
    });

    it("exports the notes of a world whose address isn't in Latin letters", async () => {
      await write(mira, "Mira private");
      await prisma.project.update({
        where: { slug },
        data: { slug: "塩の海" },
      });
      const res = await as(
        mira,
        "get",
        `/v1/projects/${encodeURIComponent("塩の海")}/notes/export`,
      ).expect(200);
      expect(res.headers["content-disposition"]).toBe(
        `attachment; filename="___-notes.json"; filename*=UTF-8''${encodeURIComponent("塩の海-notes.json")}`,
      );
      expect(res.body.notes).toHaveLength(1);
    });
  });

  it("gives an AI app the list of notes, and one note with its text", async () => {
    const note = await write(gm, "Prep", { audience: "GM" });
    const { key } = await module
      .get(ApiKeysService)
      .create(
        (await prisma.project.findUniqueOrThrow({ where: { slug } })).id,
        gm.userId,
        { name: "ravi", permissions: "READ_ONLY" },
      );
    const mcp = new TestMcpClient(app, `/v1/mcp/${slug}`, key);

    const listed = await mcp.run("list_notes", {});
    expect(listed.data).toMatchObject({ total: 1, notes: [{ id: note.id }] });
    expect(JSON.stringify(listed.data)).not.toContain("Prep body");
    const one = await mcp.run("list_notes", { noteId: note.id });
    expect(one.data).toMatchObject({
      notes: [{ id: note.id, body: "Prep body" }],
    });
  });

  it("refuses an MCP change made to an older copy of the note", async () => {
    const note = await write(gm, "Prep", { audience: "GM" });
    await as(gm, "patch", notes(`/${note.id}`))
      .send({ body: "Newer" })
      .expect(200);
    const { key } = await module
      .get(ApiKeysService)
      .create(
        (await prisma.project.findUniqueOrThrow({ where: { slug } })).id,
        gm.userId,
        { name: "ravi", permissions: "READ_WRITE" },
      );

    const res = await new TestMcpClient(app, `/v1/mcp/${slug}`, key).run(
      "write_note",
      { noteId: note.id, body: "Older", baseUpdatedAt: note.updatedAt },
    );

    expect(res.ok).toBe(false);
    const stored = await prisma.memberNote.findUniqueOrThrow({
      where: { id: note.id },
    });
    expect(stored.body).toBe("Newer");
  });
});
