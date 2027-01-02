import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import { VIEW_AS_HEADER, type CommentThreadsResponse } from "@loreum/types";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { WORLD_READ_ONLY_MESSAGE } from "../billing/entitlements.service";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";
import {
  worldMembersFixture,
  type Member,
  type Session,
} from "../test/world-members";

describe("Comments", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let fixture: ReturnType<typeof worldMembersFixture>;

  let owner: Session;
  let gm: Member;
  let mira: Member;
  let tom: Member;
  let slug: string;
  let kaelId: string;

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
    const kael = await as(owner, "post", `/v1/projects/${slug}/entities`)
      .send({ type: "CHARACTER", name: "Kael" })
      .expect(201);
    kaelId = kael.body.id;
  });

  const as: ReturnType<typeof worldMembersFixture>["as"] = (...args) =>
    fixture.as(...args);
  const comments = (path = "") => `/v1/projects/${slug}/comments${path}`;
  const onKael = () =>
    comments(`?targetModel=Entity&targetId=${encodeURIComponent(kaelId)}`);

  async function comment(
    by: Session,
    body: string,
    extra: Record<string, unknown> = {},
  ): Promise<string> {
    const res = await as(by, "post", comments())
      .send({ targetModel: "Entity", targetId: kaelId, body, ...extra })
      .expect(201);
    return res.body.id;
  }

  /** Each thread as "writer: text", with its replies, as the viewer sees it. */
  async function threadsSeenBy(viewer: Session) {
    const res = await as(viewer, "get", onKael()).expect(200);
    return (res.body as CommentThreadsResponse).threads.map((t) => ({
      text: `${t.author.name}: ${t.body}`,
      audience: t.audience,
      replies: t.replies.map((r) => `${r.author.name}: ${r.body}`),
    }));
  }

  it("refuses a comment past 1,000 on one record, and not on another", async () => {
    const { id: projectId } = await prisma.project.findUniqueOrThrow({
      where: { slug },
    });
    await prisma.comment.createMany({
      data: Array.from({ length: 1_000 }, () => ({
        projectId,
        authorUserId: mira.userId,
        targetModel: "Entity",
        targetId: kaelId,
        body: "Who is he?",
      })),
    });

    const { body } = await as(tom, "post", comments())
      .send({ targetModel: "Entity", targetId: kaelId, body: "One more" })
      .expect(400);

    expect(body.message).toBe(
      "This record has 1,000 comments. Delete some before you add more.",
    );
    const vela = await as(owner, "post", `/v1/projects/${slug}/entities`)
      .send({ type: "CHARACTER", name: "Vela" })
      .expect(201);
    await as(tom, "post", comments())
      .send({ targetModel: "Entity", targetId: vela.body.id, body: "Hi" })
      .expect(201);
  });

  describe("To the GM only", () => {
    it("shows the comment and the GM's answer to its writer and the world's authors, and not to other players", async () => {
      const question = await comment(mira, "Does Kael know the duke?", {
        audience: "AUTHORS",
      });
      await comment(gm, "Not yet.", { parentId: question });

      const thread = [
        {
          text: "Mira: Does Kael know the duke?",
          audience: "AUTHORS",
          replies: ["Ravi: Not yet."],
        },
      ];
      expect(await threadsSeenBy(mira)).toEqual(thread);
      expect(await threadsSeenBy(gm)).toEqual(thread);
      expect(await threadsSeenBy(owner)).toEqual(thread);
      expect(await threadsSeenBy(tom)).toEqual([]);

      const recent = await as(tom, "get", comments("/recent")).expect(200);
      expect(recent.body).toEqual([]);
    });

    it("keeps a reply to a GM-only comment GM-only, whatever audience the reply asks for", async () => {
      const question = await comment(mira, "Is the vial poison?", {
        audience: "AUTHORS",
      });
      const res = await as(gm, "post", comments())
        .send({
          targetModel: "Entity",
          targetId: kaelId,
          body: "Yes.",
          audience: "TABLE",
          parentId: question,
        })
        .expect(201);

      expect(res.body.audience).toBe("AUTHORS");
      expect(await threadsSeenBy(tom)).toEqual([]);
    });

    it("doesn't let another player answer a GM-only comment they can't see", async () => {
      const question = await comment(mira, "A secret question", {
        audience: "AUTHORS",
      });

      await as(tom, "post", comments())
        .send({
          targetModel: "Entity",
          targetId: kaelId,
          body: "I see it",
          parentId: question,
        })
        .expect(404);
    });
  });

  it("shows comments to the table to every member", async () => {
    await comment(mira, "Kael's sword is chipped.");

    const thread = [
      {
        text: "Mira: Kael's sword is chipped.",
        audience: "TABLE",
        replies: [],
      },
    ];
    expect(await threadsSeenBy(tom)).toEqual(thread);
    expect(await threadsSeenBy(owner)).toEqual(thread);
  });

  describe("records the viewer can't read", () => {
    let duelId: string;

    beforeEach(async () => {
      await as(owner, "put", `/v1/projects/${slug}/timeline-config`)
        .send({ timelineMode: "custom" })
        .expect(200);
      await as(owner, "post", `/v1/projects/${slug}/timeline`)
        .send({ name: "The Feast", date: "1", dateValue: 1 })
        .expect(201);
      const duel = await as(owner, "post", `/v1/projects/${slug}/timeline`)
        .send({ name: "The Duel", date: "5", dateValue: 5 })
        .expect(201);
      duelId = duel.body.id;
      await as(owner, "post", comments())
        .send({ targetModel: "TimelineEvent", targetId: duelId, body: "Prep" })
        .expect(201);
      // The world's story cutoff hides events after year 2 from players.
      await as(owner, "put", `/v1/projects/${slug}/timeline-config`)
        .send({ publicUntil: { dateValue: 2 } })
        .expect(200);
    });

    it("answers a player as if the record didn't exist, and leaves its comments out of their recent comments", async () => {
      await as(
        mira,
        "get",
        comments(`?targetModel=TimelineEvent&targetId=${duelId}`),
      ).expect(404);
      await as(mira, "post", comments())
        .send({ targetModel: "TimelineEvent", targetId: duelId, body: "Hi" })
        .expect(404);

      const recent = await as(mira, "get", comments("/recent")).expect(200);
      expect(recent.body).toEqual([]);
    });

    it("still shows the comments to the world's authors", async () => {
      const res = await as(
        gm,
        "get",
        comments(`?targetModel=TimelineEvent&targetId=${duelId}`),
      ).expect(200);
      expect(
        (res.body as CommentThreadsResponse).threads.map((t) => t.body),
      ).toEqual(["Prep"]);
    });
  });

  it("refuses a comment on a record of another world", async () => {
    const other = await module
      .get(ProjectsService)
      .create(owner.userId, { name: "Elsewhere" });
    const stranger = await as(
      owner,
      "post",
      `/v1/projects/${other.slug}/entities`,
    )
      .send({ type: "CHARACTER", name: "Stranger" })
      .expect(201);

    await as(owner, "post", comments())
      .send({ targetModel: "Entity", targetId: stranger.body.id, body: "Hi" })
      .expect(404);
  });

  describe("the comment ability", () => {
    it("stops a player commenting once an admin turns it off, and keeps their reading", async () => {
      await comment(tom, "First!");
      await as(
        owner,
        "patch",
        `/v1/projects/${slug}/members/${mira.memberId}/abilities`,
      )
        .send({ comment: false })
        .expect(200);

      await as(mira, "post", comments())
        .send({ targetModel: "Entity", targetId: kaelId, body: "Hello" })
        .expect(403);
      const thread = await as(mira, "get", onKael()).expect(200);
      expect(thread.body.canComment).toBe(false);
      expect(thread.body.threads).toHaveLength(1);
      const me = await as(
        mira,
        "get",
        `/v1/projects/${slug}/members/me`,
      ).expect(200);
      expect(me.body.abilities).toEqual({
        comment: false,
        partyNotes: true,
        connectAi: false,
      });
    });

    it("can be switched only by the owner and GMs with admin rights", async () => {
      await as(owner, "patch", `/v1/projects/${slug}/members/${gm.memberId}`)
        .send({ isAdmin: false })
        .expect(200);

      await as(
        gm,
        "patch",
        `/v1/projects/${slug}/members/${mira.memberId}/abilities`,
      )
        .send({ comment: false })
        .expect(403);
      await as(
        tom,
        "patch",
        `/v1/projects/${slug}/members/${mira.memberId}/abilities`,
      )
        .send({ comment: false })
        .expect(403);
      await as(
        owner,
        "patch",
        `/v1/projects/${slug}/members/${gm.memberId}/abilities`,
      )
        .send({ comment: false })
        .expect(400);
    });
  });

  it("stops a read-only member commenting", async () => {
    await prisma.worldMember.update({
      where: { id: mira.memberId },
      // Tests run with billing off, where a plan-limit lock has no effect
      // (see memberStatusInEffect), so this member is read-only for another
      // reason.
      data: { status: "READ_ONLY", statusReason: null },
    });

    await as(mira, "post", comments())
      .send({ targetModel: "Entity", targetId: kaelId, body: "Hello" })
      .expect(403);
  });

  describe("in a world its owner's plan made read-only", () => {
    async function makeReadOnly() {
      await prisma.project.update({
        where: { slug },
        data: { readOnlySince: new Date("2026-12-01T00:00:00Z") },
      });
    }

    it("refuses new, edited, and deleted comments with the world's read-only message", async () => {
      const id = await comment(mira, "Before the lock");
      await makeReadOnly();
      process.env.BILLING_ENABLED = "true";
      try {
        const create = await as(owner, "post", comments())
          .send({ targetModel: "Entity", targetId: kaelId, body: "Hello" })
          .expect(403);
        const edit = await as(mira, "patch", comments(`/${id}`))
          .send({ body: "Changed" })
          .expect(403);
        const remove = await as(mira, "delete", comments(`/${id}`)).expect(403);
        const threads = await as(mira, "get", onKael()).expect(200);

        expect([
          create.body.message,
          edit.body.message,
          remove.body.message,
        ]).toEqual([
          WORLD_READ_ONLY_MESSAGE,
          WORLD_READ_ONLY_MESSAGE,
          WORLD_READ_ONLY_MESSAGE,
        ]);
        expect(threads.body.canComment).toBe(false);
      } finally {
        process.env.BILLING_ENABLED = "false";
      }
      expect(await threadsSeenBy(owner)).toEqual([
        { text: "Mira: Before the lock", audience: "TABLE", replies: [] },
      ]);
    });

    it("lets members comment while billing is off, as every other write does", async () => {
      await makeReadOnly();

      await as(mira, "post", comments())
        .send({ targetModel: "Entity", targetId: kaelId, body: "Hello" })
        .expect(201);
    });
  });

  it("keeps a removed player's comments, credited to them", async () => {
    await comment(mira, "I'll be back.");
    await as(
      owner,
      "delete",
      `/v1/projects/${slug}/members/${mira.memberId}`,
    ).expect(204);

    const res = await as(owner, "get", onKael()).expect(200);
    expect(res.body.threads.map((t: { author: unknown }) => t.author)).toEqual([
      { userId: mira.userId, name: "Mira", avatarUrl: null, role: null },
    ]);
  });

  describe("editing and deleting", () => {
    it("shows a GM viewing the world as a player what that player could do, and saves nothing", async () => {
      const miras = await comment(mira, "Can Kael know the duke?");
      const ravis = await comment(gm, "Roll for it");

      const res = await as(gm, "get", onKael())
        .set(VIEW_AS_HEADER, mira.memberId)
        .expect(200);
      const rights = (res.body as CommentThreadsResponse).threads.map((t) => ({
        id: t.id,
        canEdit: t.canEdit,
        canDelete: t.canDelete,
        canResolve: t.canResolve,
      }));
      const byId = new Map(rights.map((r) => [r.id, r]));
      expect(byId.get(miras)).toEqual({
        id: miras,
        canEdit: true,
        canDelete: true,
        canResolve: true,
      });
      expect(byId.get(ravis)).toEqual({
        id: ravis,
        canEdit: false,
        canDelete: false,
        canResolve: false,
      });

      await as(gm, "patch", comments(`/${miras}`))
        .set(VIEW_AS_HEADER, mira.memberId)
        .send({ body: "Changed" })
        .expect(403);
      expect((await threadsSeenBy(mira)).map((t) => t.text)).toContain(
        "Mira: Can Kael know the duke?",
      );
    });

    it("lets only the writer edit a comment", async () => {
      const id = await comment(mira, "Typo hre");

      await as(tom, "patch", comments(`/${id}`))
        .send({ body: "Not mine" })
        .expect(403);
      const res = await as(mira, "patch", comments(`/${id}`))
        .send({ body: "Typo here" })
        .expect(200);
      expect(res.body.body).toBe("Typo here");
      expect(res.body.editedAt).not.toBeNull();
    });

    it("lets the owner delete any comment, and keeps the head of a thread that has replies", async () => {
      const head = await comment(mira, "Rude remark");
      await comment(tom, "Agreed", { parentId: head });

      await as(tom, "delete", comments(`/${head}`)).expect(403);
      await as(owner, "delete", comments(`/${head}`)).expect(204);

      const res = await as(tom, "get", onKael()).expect(200);
      expect(
        res.body.threads.map(
          (t: CommentThreadsResponse["threads"][number]) => ({
            body: t.body,
            deleted: t.deleted,
            replies: t.replies.map((r) => r.body),
          }),
        ),
      ).toEqual([{ body: "", deleted: true, replies: ["Agreed"] }]);
    });

    it("lets the writer and the world's authors resolve a comment, and not other players", async () => {
      const id = await comment(mira, "Kael's age is wrong");

      await as(tom, "patch", comments(`/${id}`))
        .send({ resolved: true })
        .expect(403);
      const res = await as(gm, "patch", comments(`/${id}`))
        .send({ resolved: true })
        .expect(200);
      expect(res.body.resolved).toBe(true);
    });
  });
  it("lets an AI connection comment as the GM who made it, to the GM only", async () => {
    const { key } = await module
      .get(ApiKeysService)
      .create(
        (await prisma.project.findUniqueOrThrow({ where: { slug } })).id,
        gm.userId,
        {
          name: "ravi",
          permissions: "READ_WRITE",
        },
      );
    const client = new TestMcpClient(app, `/v1/mcp/${slug}`, key);

    const added = await client.run("add_comment", {
      kind: "entity",
      record: "kael",
      body: "Remember the scar.",
      audience: "AUTHORS",
    });
    expect(added.ok).toBe(true);

    expect(await threadsSeenBy(owner)).toEqual([
      { text: "Ravi: Remember the scar.", audience: "AUTHORS", replies: [] },
    ]);
    expect(await threadsSeenBy(mira)).toEqual([]);
  });

  describe("a player's AI connection", () => {
    async function playerConnection(player: Member): Promise<TestMcpClient> {
      await as(
        owner,
        "patch",
        `/v1/projects/${slug}/members/${player.memberId}/abilities`,
      )
        .send({ connectAi: true })
        .expect(200);
      const { key } = await module
        .get(ApiKeysService)
        .create(
          (await prisma.project.findUniqueOrThrow({ where: { slug } })).id,
          player.userId,
          { name: "mira", permissions: "READ_WRITE" },
        );
      return new TestMcpClient(app, `/v1/mcp/${slug}`, key);
    }

    it("offers the comment and note tools", async () => {
      const client = await playerConnection(mira);

      const tools = await client.listTools();

      expect(tools).toEqual(
        expect.arrayContaining([
          "list_comments",
          "add_comment",
          "update_comment",
          "delete_comment",
          "list_notes",
          "write_note",
          "delete_note",
        ]),
      );
    });

    it("comments on a record the player can see, as the player", async () => {
      const client = await playerConnection(mira);

      const added = await client.run("add_comment", {
        kind: "entity",
        record: "kael",
        body: "Kael owes Tom a favour.",
      });

      expect(added.ok).toBe(true);
      expect(await threadsSeenBy(tom)).toEqual([
        {
          text: "Mira: Kael owes Tom a favour.",
          audience: "TABLE",
          replies: [],
        },
      ]);
    });

    it("refuses a comment once an admin turns the player's commenting off", async () => {
      const client = await playerConnection(mira);
      await as(
        owner,
        "patch",
        `/v1/projects/${slug}/members/${mira.memberId}/abilities`,
      )
        .send({ comment: false })
        .expect(200);

      const added = await client.run("add_comment", {
        kind: "entity",
        record: "kael",
        body: "Hello",
      });

      expect(added.ok).toBe(false);
      expect(added.text).toContain(
        "The world's admins have turned off commenting for you.",
      );
      expect(await threadsSeenBy(owner)).toEqual([]);
    });
  });

  it("stops a GM who is made a player reading the GMs' answers to a question they asked as a GM", async () => {
    const question = await comment(gm, "Should the duke die?", {
      audience: "AUTHORS",
    });
    await comment(owner, "Not this session.", { parentId: question });
    await as(owner, "patch", `/v1/projects/${slug}/members/${gm.memberId}`)
      .send({ role: "PLAYER" })
      .expect(200);

    expect(await threadsSeenBy(gm)).toEqual([
      { text: "Ravi: Should the duke die?", audience: "AUTHORS", replies: [] },
    ]);
  });

  it("answers a comment on a hidden record like a comment that doesn't exist", async () => {
    await as(owner, "put", `/v1/projects/${slug}/timeline-config`)
      .send({ timelineMode: "custom" })
      .expect(200);
    const duel = await as(owner, "post", `/v1/projects/${slug}/timeline`)
      .send({ name: "The Duel", date: "5", dateValue: 5 })
      .expect(201);
    const hidden = await as(owner, "post", comments())
      .send({
        targetModel: "TimelineEvent",
        targetId: duel.body.id,
        body: "Prep",
      })
      .expect(201);
    await as(owner, "put", `/v1/projects/${slug}/timeline-config`)
      .send({ publicUntil: { dateValue: 2 } })
      .expect(200);

    const onHidden = await as(mira, "patch", comments(`/${hidden.body.id}`))
      .send({ resolved: true })
      .expect(404);
    const onMissing = await as(mira, "patch", comments("/no-such-comment"))
      .send({ resolved: true })
      .expect(404);
    expect(onHidden.body).toEqual(onMissing.body);
  });

  it("fills recent comments past many on records the player can't read", async () => {
    await as(owner, "put", `/v1/projects/${slug}/timeline-config`)
      .send({ timelineMode: "custom" })
      .expect(200);
    const duel = await as(owner, "post", `/v1/projects/${slug}/timeline`)
      .send({ name: "The Duel", date: "5", dateValue: 5 })
      .expect(201);
    await comment(tom, "Seen");
    const project = await prisma.project.findUniqueOrThrow({ where: { slug } });
    const later = Date.now() + 1000;
    await prisma.comment.createMany({
      data: Array.from({ length: 250 }, (_, i) => ({
        projectId: project.id,
        authorUserId: owner.userId,
        targetModel: "TimelineEvent",
        targetId: duel.body.id,
        body: `Prep ${i}`,
        createdAt: new Date(later + i),
      })),
    });
    await as(owner, "put", `/v1/projects/${slug}/timeline-config`)
      .send({ publicUntil: { dateValue: 2 } })
      .expect(200);

    const res = await as(mira, "get", comments("/recent?limit=1")).expect(200);
    expect(res.body.map((c: { body: string }) => c.body)).toEqual(["Seen"]);
  });

  it("refuses a reply in a thread whose first comment was deleted", async () => {
    const head = await comment(mira, "First");
    const reply = await comment(tom, "Second", { parentId: head });
    await as(mira, "delete", comments(`/${head}`)).expect(204);

    await as(owner, "post", comments())
      .send({
        targetModel: "Entity",
        targetId: kaelId,
        body: "Third",
        parentId: reply,
      })
      .expect(400);
  });

  it("answers a comment id from another world as not found", async () => {
    const other = await module
      .get(ProjectsService)
      .create(owner.userId, { name: "Elsewhere" });
    const stray = await prisma.comment.create({
      data: {
        projectId: other.id,
        authorUserId: owner.userId,
        targetModel: "Entity",
        targetId: kaelId,
        body: "Elsewhere",
      },
    });

    await as(owner, "patch", comments(`/${stray.id}`))
      .send({ body: "Moved" })
      .expect(404);
    await as(owner, "delete", comments(`/${stray.id}`)).expect(404);
  });

  it("lets a GM with admin rights delete someone else's comment", async () => {
    const id = await comment(mira, "Rude remark");

    await as(gm, "delete", comments(`/${id}`)).expect(204);

    const stored = await prisma.comment.findUniqueOrThrow({ where: { id } });
    expect(stored.deletedAt).not.toBeNull();
  });

  it("doesn't let a GM without admin rights delete someone else's comment", async () => {
    await as(owner, "patch", `/v1/projects/${slug}/members/${gm.memberId}`)
      .send({ isAdmin: false })
      .expect(200);
    const id = await comment(mira, "Mine");

    await as(gm, "delete", comments(`/${id}`)).expect(403);
  });
});
