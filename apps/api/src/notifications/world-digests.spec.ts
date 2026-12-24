import type { INestApplication } from "@nestjs/common";
import { getQueueToken } from "@nestjs/bullmq";
import type { TestingModule } from "@nestjs/testing";
import type { Job, Queue } from "bullmq";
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
import { ApiKeysService } from "../api-keys/api-keys.service";
import { Clock } from "../common/clock";
import {
  OutboundMail,
  type OutgoingMessage,
  type SendOutcome,
} from "../mail/outbound-mail";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import {
  type Member,
  type Session,
  worldMembersFixture,
} from "../test/world-members";
import { WorldVisits } from "../world-access/world-visits";
import {
  type DigestMessage,
  WorldDigests,
  type WorldDigestsJob,
} from "./world-digests";

const MINUTE = 60_000;

describe("Emails about worlds", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let fixture: ReturnType<typeof worldMembersFixture>;
  let digests: WorldDigests;

  let owner: Session;
  let mira: Member;
  let slug: string;
  let projectId: string;
  let kaelId: string;

  /** Minutes the clock runs ahead of the real time. */
  let ahead = 0;
  let sent: OutgoingMessage[];
  let outcome: SendOutcome;
  /** What the code under test queued; the real queue gets nothing. */
  let queued: {
    name: string;
    data: unknown;
    options: { jobId?: string; delay?: number };
  }[];

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
    fixture = worldMembersFixture(app, prisma, module);
    digests = module.get(WorldDigests);
  });

  afterAll(async () => {
    delete process.env.COLLABORATION_ENABLED;
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    ahead = 0;
    sent = [];
    queued = [];
    outcome = { status: "SENT", providerMessageId: "id" };
    vi.spyOn(module.get(Clock), "now").mockImplementation(
      () => new Date(Date.now() + ahead * MINUTE),
    );
    vi.spyOn(module.get(OutboundMail), "send").mockImplementation(
      async (message) => {
        sent.push(message);
        return outcome;
      },
    );
    vi.spyOn(
      module.get<Queue>(getQueueToken("notifications")),
      "add",
    ).mockImplementation(async (name, data, options) => {
      queued.push({ name, data, options: options ?? {} });
      return {} as Job;
    });

    owner = await fixture.signIn("Dana");
    const project = await module
      .get(ProjectsService)
      .create(owner.userId, { name: "Saltmere", kind: "TABLETOP" });
    ({ slug, id: projectId } = project);
    kaelId = await addEntity("Kael");
    mira = await fixture.join(owner, slug, "PLAYER", "Mira");
    await module.get(WorldVisits).flush();
    queued = [];
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function addEntity(name: string, fields: object = {}): Promise<string> {
    const { body } = await fixture
      .as(owner, "post", `/v1/projects/${slug}/entities`)
      .send({ type: "CHARACTER", name, ...fields })
      .expect(201);
    return body.id as string;
  }

  /** Changes an entity as the owner, the way the workspace does. */
  async function edit(entitySlug: string, fields: object) {
    await fixture
      .as(owner, "patch", `/v1/projects/${slug}/entities/${entitySlug}`)
      .send(fields)
      .expect(200);
  }

  async function comment(
    writer: Session,
    fields: { parentId?: string; audience?: string; targetId?: string } = {},
  ): Promise<string> {
    const { body } = await fixture
      .as(writer, "post", `/v1/projects/${slug}/comments`)
      .send({
        targetModel: "Entity",
        targetId: kaelId,
        body: "The harbor bell rang twice",
        ...fields,
      })
      .expect(201);
    return body.id as string;
  }

  const setLevel = (userId: string, level: "ALL" | "REPLIES" | "NONE") =>
    prisma.notificationSetting.upsert({
      where: { userId_projectId: { userId, projectId } },
      create: { userId, projectId, level },
      update: { level },
    });

  /** The emails a look at the world queues, by the person they are for. */
  async function look(): Promise<Map<string, Job<DigestMessage>>> {
    queued = [];
    const job: WorldDigestsJob = {
      projectId,
      since: new Date(Date.now() - 10 * MINUTE).toISOString(),
    };
    await digests.look(job);
    return new Map(
      queued
        .filter((one) => one.name === "send-email")
        .map((one) => {
          const data = one.data as DigestMessage;
          return [data.digest.userId, asJob(data)];
        }),
    );
  }

  /** A job whose data changes the way BullMQ's does. */
  function asJob(data: DigestMessage): Job<DigestMessage> {
    const job = {
      data,
      updateData: async (next: DigestMessage) => {
        job.data = next;
      },
    };
    return job as unknown as Job<DigestMessage>;
  }

  /** Looks at the world and sends what was queued. */
  async function emailEveryone() {
    for (const job of (await look()).values()) await digests.send(job);
  }

  const linesOf = (message: OutgoingMessage | undefined) =>
    message?.text.split("\n").filter((line) => line.startsWith("- "));
  const emailTo = (person: Session) =>
    sent.find((message) => message.to.includes(person.email));

  it("emails the owner about a player's comment with the world's name, counts, and links only", async () => {
    await comment(mira);
    ahead = 10;

    await emailEveryone();

    expect(sent).toHaveLength(1);
    const [message] = sent;
    const token = /\/unsubscribe\/(\S+)/.exec(message!.text)![1];
    expect(message).toEqual({
      kind: "WORLD_DIGEST",
      periodKey: null,
      to: [owner.email],
      subject: "New in Saltmere on Loreum",
      text: [
        "New in Saltmere:",
        "- 1 comment",
        `Open the world: http://localhost:3020/projects/${slug}`,
        "Loreum sends at most one of these an hour for each world, and only about what happened since you last opened it.",
        "Choose what you're emailed about: http://localhost:3020/account#email-notifications",
        `Turn off emails about this world: http://localhost:3020/unsubscribe/${token}`,
      ].join("\n\n"),
      listUnsubscribeUrl: `http://localhost:3021/v1/unsubscribe/${token}`,
      idempotencyKey: expect.any(String),
    });
  });

  it("emails nobody about their own comments and changes", async () => {
    await setLevel(mira.userId, "ALL");
    await comment(owner);
    await edit("kael", { summary: "A ferryman" });
    await prisma.worldVisit.deleteMany({ where: { userId: owner.userId } });
    ahead = 10;

    await emailEveryone();

    expect(emailTo(owner)).toBeUndefined();
  });

  it("tells the owner how many changes others made since they last opened the world", async () => {
    const change = (minutes: number, actorUserId: string | null) => ({
      projectId,
      operation: "UPDATE" as const,
      targetModel: "Entity",
      targetId: kaelId,
      actorType: "user",
      actorId: "someone",
      actorUserId,
      createdAt: new Date(Date.now() + minutes * MINUTE),
    });
    await prisma.ledgerEntry.createMany({
      data: [
        change(-30, mira.userId),
        // One action that changed two records.
        { ...change(1, mira.userId), operationId: "rename" },
        { ...change(1, mira.userId), operationId: "rename" },
        change(2, "another-gm"),
        change(3, owner.userId),
        change(3, null),
      ],
    });
    ahead = 10;

    await emailEveryone();

    expect(linesOf(emailTo(owner))).toEqual(["- 2 changes by 2 people"]);
  });

  describe("about a text whose saves extend one history entry", () => {
    /** Such an entry about Kael's description, in minutes from now. */
    const sitting = (
      opened: number,
      lastChanged: number,
      writers: string[],
    ) => ({
      projectId,
      operation: "UPDATE" as const,
      targetModel: "Entity",
      targetId: kaelId,
      beforeData: { name: "Kael", description: "Old." },
      afterData: { name: "Kael", description: "New." },
      actorType: "user",
      actorId: writers[0]!,
      actorUserId: writers[0]!,
      contributorUserIds: writers,
      createdAt: new Date(Date.now() + opened * MINUTE),
      sittingOpenedAt: new Date(Date.now() + opened * MINUTE),
      lastChangedAt: new Date(Date.now() + lastChanged * MINUTE),
    });

    it("tells an author who opened the entry that others joined in", async () => {
      await prisma.ledgerEntry.create({
        data: sitting(1, 2, [owner.userId, "ravi", "vela"]),
      });
      ahead = 10;

      await emailEveryone();

      expect(linesOf(emailTo(owner))).toEqual(["- 1 change by 2 people"]);
    });

    it("counts one that began before the person last opened the world and went on after", async () => {
      await setLevel(mira.userId, "ALL");
      await prisma.ledgerEntry.create({
        data: sitting(-200, 2, ["ravi", mira.userId]),
      });
      ahead = 10;

      await emailEveryone();

      expect(linesOf(emailTo(owner))).toEqual(["- 1 change by 2 people"]);
      expect(linesOf(emailTo(mira))).toEqual(["- 1 change by 1 person"]);
    });

    it("tells nobody of one that ended before they opened the world, or that they wrote alone", async () => {
      await setLevel(mira.userId, "ALL");
      await prisma.ledgerEntry.createMany({
        data: [sitting(-200, -20, ["ravi"]), sitting(1, 2, [owner.userId])],
      });
      await setLevel(owner.userId, "ALL");
      ahead = 10;

      await emailEveryone();

      expect(emailTo(owner)).toBeUndefined();
      expect(linesOf(emailTo(mira))).toEqual(["- 1 change by 1 person"]);
    });

    it("counts one once, after its latest save, however many looks there are", async () => {
      const { id } = await prisma.ledgerEntry.create({
        data: sitting(1, 9, ["ravi"]),
      });
      ahead = 10;
      // Saved a minute ago: a later look counts it.
      await emailEveryone();
      expect(sent).toEqual([]);

      ahead = 20;
      await emailEveryone();
      ahead = 100;
      await emailEveryone();
      expect(sent.map(linesOf)).toEqual([["- 1 change by 1 person"]]);

      await prisma.ledgerEntry.update({
        where: { id },
        data: { lastChangedAt: new Date(Date.now() + 90 * MINUTE) },
      });
      await emailEveryone();
      expect(sent.map(linesOf)).toEqual([
        ["- 1 change by 1 person"],
        ["- 1 change by 1 person"],
      ]);
    });
  });

  describe("at most one email an hour", () => {
    it("sends one email when two processes run the same person's job at once", async () => {
      await comment(mira);
      ahead = 10;
      const job = (await look()).get(owner.userId)!;

      await Promise.allSettled([
        digests.send(asJob(job.data)),
        digests.send(asJob(job.data)),
        digests.send(asJob(job.data)),
      ]);

      expect(sent).toHaveLength(1);
    });

    it("sends nothing when a job runs again after its email went out", async () => {
      await comment(mira);
      ahead = 10;
      const job = (await look()).get(owner.userId)!;
      await digests.send(job);

      await digests.send(asJob(job.data)).catch(() => undefined);

      expect(sent).toHaveLength(1);
    });

    it("waits for the next hour before trying a failed email again", async () => {
      await comment(mira);
      ahead = 10;
      const job = (await look()).get(owner.userId)!;
      outcome = { status: "FAILED", error: "SMTP send failed (ETIMEDOUT)" };
      await expect(digests.send(job)).rejects.toThrow("ETIMEDOUT");
      outcome = { status: "SENT", providerMessageId: "id" };

      ahead = 40;
      await expect(digests.send(job)).rejects.toThrow("within the hour");
      expect(sent).toHaveLength(1);

      ahead = 75;
      await digests.send(job);
      expect(sent.map(linesOf)).toEqual([["- 1 comment"], ["- 1 comment"]]);
    });

    it("holds activity within the hour for a later email that counts only what is new", async () => {
      await comment(mira);
      ahead = 10;
      await emailEveryone();
      const lastEmailedAt = new Date(Date.now() + 10 * MINUTE);
      await prisma.comment.createMany({
        data: [20, 21].map((minutes) => ({
          projectId,
          authorUserId: mira.userId,
          authorRole: "PLAYER",
          targetModel: "Entity",
          targetId: kaelId,
          body: "Later",
          createdAt: new Date(Date.now() + minutes * MINUTE),
        })),
      });

      ahead = 30;
      expect((await look()).size).toBe(0);
      const [later] = queued;
      expect(later?.name).toBe("world-digests");
      const runsAt = Date.now() + 30 * MINUTE + later!.options.delay!;
      expect(runsAt).toBeGreaterThan(lastEmailedAt.getTime() + 61 * MINUTE);

      ahead = 80;
      await emailEveryone();
      expect(sent.map(linesOf)).toEqual([["- 1 comment"], ["- 2 comments"]]);
    });

    it("drops a job when another one has emailed the person since it was queued", async () => {
      await comment(mira);
      ahead = 10;
      const job = (await look()).get(owner.userId)!;
      await prisma.notificationSetting.create({
        data: {
          userId: owner.userId,
          projectId,
          lastEmailedAt: new Date(Date.now() - 90 * MINUTE),
        },
      });

      await digests.send(job);

      expect(sent).toEqual([]);
    });
  });

  it("goes through the real queue: the worker sends the email and frees its id", async () => {
    vi.mocked(
      module.get<Queue>(getQueueToken("notifications")).add,
    ).mockRestore();
    const queue = module.get<Queue>(getQueueToken("notifications"));
    await comment(mira);
    ahead = 10;

    await queue.add("world-digests", {
      projectId,
      since: new Date(Date.now() - 10 * MINUTE).toISOString(),
    } satisfies WorldDigestsJob);

    await vi.waitFor(() => expect(sent).toHaveLength(1), { timeout: 10_000 });
    expect(linesOf(sent[0])).toEqual(["- 1 comment"]);
    const id = `world-digest-${owner.userId}-${projectId}`;
    await vi.waitFor(async () =>
      expect(await queue.getJob(id)).toBeUndefined(),
    );
  });

  it("queues one look at a world for all the activity in the same stretch of time", async () => {
    vi.spyOn(module.get(Clock), "now").mockReturnValue(
      new Date("2027-02-01T10:01:00Z"),
    );
    await digests.worldChanged(projectId);
    await digests.worldChanged(projectId);

    const ids = queued.map((job) => job.options.jobId);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(1);
  });

  it("queues a look at the world after a comment and after a change", async () => {
    await comment(mira);
    await vi.waitFor(() => expect(queued).toHaveLength(1));
    await edit("kael", { summary: "A ferryman" });
    await vi.waitFor(() => expect(queued).toHaveLength(2));

    expect(queued.map((job) => [job.name, job.data])).toEqual([
      ["world-digests", expect.objectContaining({ projectId })],
      ["world-digests", expect.objectContaining({ projectId })],
    ]);
  });

  describe("what a player is told", () => {
    it("by default only replies in threads they wrote in", async () => {
      const question = await comment(mira);
      await comment(owner);
      await comment(owner, { parentId: question });
      await edit("kael", { summary: "A ferryman" });
      ahead = 10;

      await emailEveryone();

      expect(linesOf(emailTo(mira))).toEqual([
        "- 1 reply in threads you wrote in",
      ]);
    });

    it("nothing about a reply on a record hidden before the email goes out", async () => {
      const question = await comment(mira);
      await comment(owner, { parentId: question });
      ahead = 10;
      const job = (await look()).get(mira.userId)!;
      await edit("kael", { secret: true });

      await digests.send(job);

      expect(emailTo(mira)).toBeUndefined();
    });

    it("nothing about comments for the GM only that they can't read", async () => {
      await setLevel(mira.userId, "ALL");
      const tom = await fixture.join(owner, slug, "PLAYER", "Tom");
      const question = await comment(tom, { audience: "AUTHORS" });
      await comment(owner, { parentId: question });
      await prisma.worldVisit.deleteMany();
      ahead = 10;

      await emailEveryone();

      expect(emailTo(mira)).toBeUndefined();
      expect(linesOf(emailTo(tom))).toEqual([
        "- 1 reply in threads you wrote in",
      ]);
    });

    it("nothing about secret records and secret parts of a record, with everything turned on", async () => {
      await setLevel(mira.userId, "ALL");
      await addEntity("Vess", { secret: true });
      await edit("vess", { summary: "A spy" });
      await edit("kael", { secrets: "Works for Vess" });
      await edit("kael", { names: [{ name: "The Drowned", secret: true }] });
      ahead = 10;

      await emailEveryone();

      expect(emailTo(mira)).toBeUndefined();
    });

    it("the changes they can see, with everything turned on", async () => {
      await setLevel(mira.userId, "ALL");
      await addEntity("Orrin");
      await addEntity("Vess", { secret: true });
      await edit("kael", { description: "Rows at night" });
      ahead = 10;

      await emailEveryone();

      expect(linesOf(emailTo(mira))).toEqual(["- 2 changes by 1 person"]);
    });

    it("records shared with them that they can still see, each once", async () => {
      const vessId = await addEntity("Vess", { secret: true });
      for (const recordIds of [[kaelId], [kaelId, vessId]]) {
        await digests.recordRevealed({
          projectId,
          recipientUserIds: [mira.userId, owner.userId],
          actorUserId: owner.userId,
          recordIds,
          revealedIds: recordIds,
        });
      }
      ahead = 10;

      await emailEveryone();

      expect(sent.map((message) => message.to)).toEqual([[mira.email]]);
      expect(linesOf(emailTo(mira))).toEqual(["- 1 record shared with you"]);
    });
  });

  describe("something shared with a player", () => {
    const sectionId = "h".repeat(24);
    const know = (kind: string, id: string, change: object) =>
      fixture
        .as(owner, "patch", `/v1/projects/${slug}/knowledge/${kind}/${id}`)
        .send(change)
        .expect(200);
    const toMira = () => ({
      audience: "MEMBER",
      member: { id: mira.memberId },
    });

    /** Kael with a secret name, a secret status, and a secret section. */
    async function secretParts(): Promise<[kind: string, id: string][]> {
      process.env.SECRET_SECTIONS_ENABLED = "true";
      const { body: event } = await fixture
        .as(owner, "post", `/v1/projects/${slug}/timeline`)
        .send({ name: "Siege", date: "1200-01-01" })
        .expect(201);
      await edit("kael", {
        names: [{ name: "The Gray Knife", secret: true }],
        statuses: [{ status: "Cursed", eventId: event.id, secret: true }],
        description: `<!-- loreum:section ${sectionId} -->`,
        sections: [
          { id: sectionId, field: "description", body: "The lost heir." },
        ],
      });
      delete process.env.SECRET_SECTIONS_ENABLED;
      const name = await prisma.entityName.findFirstOrThrow();
      const status = await prisma.entityStatus.findFirstOrThrow();
      return [
        ["section", sectionId],
        ["name", name.id],
        ["status", status.id],
      ];
    }

    /** What Mira is emailed after `change`, once the reveals are kept. */
    async function emailed(reveals: number, change = async () => {}) {
      await vi.waitFor(async () =>
        expect(
          await prisma.notification.count({ where: { userId: mira.userId } }),
        ).toBe(reveals),
      );
      await change();
      ahead = 10;
      await emailEveryone();
      return linesOf(emailTo(mira));
    }

    it("counts its record once, however many parts of it were shared", async () => {
      const parts = await secretParts();
      for (const [kind, id] of parts) {
        await know(kind, id, { set: [toMira()] });
      }

      expect(await emailed(3)).toEqual(["- 1 record shared with you"]);
    });

    it("isn't counted when it was taken back before the email", async () => {
      const parts = await secretParts();
      for (const [kind, id] of parts) {
        await know(kind, id, { set: [toMira()] });
      }

      expect(
        await emailed(3, async () => {
          for (const [kind, id] of parts) {
            await know(kind, id, { remove: [toMira()] });
          }
        }),
      ).toBeUndefined();
    });

    it("isn't counted when it was deleted before the email", async () => {
      const [, name] = await secretParts();
      await know(...name!, { set: [toMira()] });

      expect(
        await emailed(1, () => edit("kael", { names: [] })),
      ).toBeUndefined();
    });

    it("counts a reveal kept without what was shared by its records", async () => {
      await prisma.notification.create({
        data: {
          userId: mira.userId,
          type: "record_revealed",
          title: "Shared with you",
          message: "",
          data: { projectId, recordIds: [kaelId] },
        },
      });

      expect(await emailed(1)).toEqual(["- 1 record shared with you"]);
    });
  });

  describe("replies in a thread several people wrote in", () => {
    let tom: Member;
    let question: string;

    beforeEach(async () => {
      tom = await fixture.join(owner, slug, "PLAYER", "Tom");
      question = await comment(mira);
    });

    /** Emails everyone as if nobody had opened the world since. */
    async function emailWithoutVisits() {
      await module.get(WorldVisits).flush();
      await prisma.worldVisit.deleteMany();
      ahead = 10;
      await emailEveryone();
    }

    const remove = (writer: Session, id: string) =>
      fixture
        .as(writer, "delete", `/v1/projects/${slug}/comments/${id}`)
        .expect(204);

    it("count for each writer from their own first comment on", async () => {
      await comment(owner, { parentId: question });
      await comment(tom, { parentId: question });
      await comment(owner, { parentId: question });

      await emailWithoutVisits();

      expect(linesOf(emailTo(mira))).toEqual([
        "- 3 replies in threads you wrote in",
      ]);
      expect(linesOf(emailTo(tom))).toEqual([
        "- 1 reply in threads you wrote in",
      ]);
      // The question came before the owner wrote in the thread.
      expect(linesOf(emailTo(owner))).toEqual([
        "- 1 reply in threads you wrote in",
        "- 1 comment",
      ]);
    });

    it("don't count for someone who deleted all their comments in it", async () => {
      const toms = await comment(tom, { parentId: question });
      await comment(owner, { parentId: question });
      await remove(tom, toms);

      await emailWithoutVisits();

      expect(emailTo(tom)).toBeUndefined();
      expect(linesOf(emailTo(mira))).toEqual([
        "- 1 reply in threads you wrote in",
      ]);
    });

    it("count for the others when the first comment was deleted, and not for its writer", async () => {
      await comment(tom, { parentId: question });
      await comment(owner, { parentId: question });
      await remove(mira, question);

      await emailWithoutVisits();

      expect(emailTo(mira)).toBeUndefined();
      expect(linesOf(emailTo(tom))).toEqual([
        "- 1 reply in threads you wrote in",
      ]);
    });

    it("don't count for a player when they are for the GM only", async () => {
      await comment(tom, { parentId: question });
      const reply = await comment(owner, { parentId: question });
      await comment(owner, { parentId: question });
      await prisma.comment.update({
        where: { id: reply },
        data: { audience: "AUTHORS" },
      });

      await emailWithoutVisits();

      expect(linesOf(emailTo(tom))).toEqual([
        "- 1 reply in threads you wrote in",
      ]);
    });
  });

  describe("between queueing and sending", () => {
    let job: Job<DigestMessage>;

    beforeEach(async () => {
      const question = await comment(mira);
      await comment(owner, { parentId: question });
      ahead = 10;
      job = (await look()).get(mira.userId)!;
    });

    it.each<[string, () => Promise<unknown>]>([
      [
        "leaves the world",
        () =>
          fixture
            .as(
              owner,
              "delete",
              `/v1/projects/${slug}/members/${mira.memberId}`,
            )
            .expect(204),
      ],
      ["turns the emails off", () => setLevel(mira.userId, "NONE")],
      [
        "opens the world",
        () => fixture.as(mira, "get", `/v1/projects/${slug}`).expect(200),
      ],
      [
        "has an unverified address",
        () =>
          prisma.user.update({
            where: { id: mira.userId },
            data: { emailVerified: false },
          }),
      ],
    ])("sends nothing to someone who %s", async (_what, happen) => {
      await happen();

      await digests.send(job);

      expect(sent).toEqual([]);
    });
  });

  describe("world visits", () => {
    const openedAt = async (userId: string) =>
      (
        await prisma.worldVisit.findUnique({
          where: { userId_projectId: { userId, projectId } },
        })
      )?.openedAt;

    it("are saved in batches, not while a request runs", async () => {
      await prisma.worldVisit.deleteMany();
      await fixture.as(mira, "get", `/v1/projects/${slug}`).expect(200);
      expect(await openedAt(mira.userId)).toBeUndefined();

      await module.get(WorldVisits).flush();

      expect(await openedAt(mira.userId)).toBeInstanceOf(Date);
    });

    it("don't count an API key's requests", async () => {
      await prisma.worldVisit.deleteMany();
      const { key } = await module
        .get(ApiKeysService)
        .create(projectId, owner.userId, {
          name: "Backup",
          permissions: "READ_ONLY",
        });
      await request(app.getHttpServer())
        .get(`/v1/projects/${slug}/history`)
        .set("Authorization", `Bearer ${key}`)
        .expect(200);

      await module.get(WorldVisits).flush();

      expect(await openedAt(owner.userId)).toBeUndefined();
    });

    it("never move back in time, and skip a deleted world", async () => {
      const visits = module.get(WorldVisits);
      const late = new Date("2030-01-02T00:00:00Z");
      visits.note(mira.userId, projectId, late);
      await visits.flush();
      visits.note(mira.userId, projectId, new Date("2030-01-01T00:00:00Z"));
      visits.note(mira.userId, "deleted-world");
      await visits.flush();

      expect(await openedAt(mira.userId)).toEqual(late);
    });
  });

  describe("settings", () => {
    it("default to everything for the owner and replies for a player", async () => {
      const levelOf = async (person: Session) =>
        (
          await fixture
            .as(person, "get", "/v1/notification-settings")
            .expect(200)
        ).body;

      expect(await levelOf(owner)).toEqual({
        emailsAvailable: true,
        worlds: [{ projectId, slug, name: "Saltmere", level: "ALL" }],
      });
      expect(await levelOf(mira)).toEqual({
        emailsAvailable: true,
        worlds: [{ projectId, slug, name: "Saltmere", level: "REPLIES" }],
      });
    });

    it("save a person's own choice, and answer 404 for a world they aren't in", async () => {
      const path = `/v1/notification-settings/${projectId}`;
      await fixture.as(mira, "put", path).send({ level: "ALL" }).expect(200);
      await fixture.as(mira, "put", path).send({ level: "SOME" }).expect(400);
      const stranger = await fixture.signIn("Sol");
      await fixture
        .as(stranger, "put", path)
        .send({ level: "ALL" })
        .expect(404);

      expect(await prisma.notificationSetting.findMany()).toEqual([
        {
          userId: mira.userId,
          projectId,
          level: "ALL",
          lastEmailedAt: null,
        },
      ]);
    });
  });

  describe("unsubscribe link", () => {
    let path: string;

    beforeEach(async () => {
      await comment(mira);
      ahead = 10;
      await emailEveryone();
      path = new URL(sent[0]!.listUnsubscribeUrl!).pathname;
    });

    const levels = async () =>
      (await prisma.notificationSetting.findMany()).map((row) => [
        row.userId,
        row.projectId,
        row.level,
      ]);

    it("changes nothing when a scanner fetches it, and opens the page", async () => {
      const opened = await request(app.getHttpServer()).get(path).expect(302);
      const details = await request(app.getHttpServer())
        .get(`${path}/details`)
        .expect(200);

      expect(opened.headers.location).toBe(
        `http://localhost:3020${path.replace("/v1", "")}`,
      );
      expect(details.body).toEqual({ worldName: "Saltmere", off: false });
      expect(await levels()).toEqual([[owner.userId, projectId, null]]);
    });

    it("turns off that world's emails for that person on a one-click POST, signed out", async () => {
      await module
        .get(ProjectsService)
        .create(owner.userId, { name: "Other world" });
      await setLevel(mira.userId, "ALL");

      const { body } = await request(app.getHttpServer())
        .post(path)
        .type("form")
        .send("List-Unsubscribe=One-Click")
        .expect(200);

      expect(body).toEqual({ worldName: "Saltmere", off: true });
      expect((await levels()).sort()).toEqual(
        [
          [owner.userId, projectId, "NONE"],
          [mira.userId, projectId, "ALL"],
        ].sort(),
      );
    });

    it("doesn't work for another person or world, or with a changed signature", async () => {
      const token = decodeURIComponent(path.split("/").pop()!);
      for (const forged of [
        token.replace(owner.userId, mira.userId),
        token.replace(projectId, "another-world"),
        `${token.slice(0, -4)}AAAA`,
        "lrmu_",
      ]) {
        await request(app.getHttpServer())
          .post(`/v1/unsubscribe/${forged}`)
          .expect(404);
      }

      expect(await levels()).toEqual([[owner.userId, projectId, null]]);
    });
  });
});
