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
import { INestApplication, Logger } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import request from "supertest";
import { randomUUID } from "crypto";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { AppConfig } from "../config/app.config";
import { ConnectionsService } from "../oauth/connections.service";
import { TestMcpClient } from "../test/mcp-client";
import { SharedRedis } from "../redis/shared-redis";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { hashSecret } from "../oauth/tokens";
import { addAuthor } from "../test/world-members";
import { EventEmitter2 } from "@nestjs/event-emitter";
import type { Job } from "bullmq";
import { OutboundMail, type OutgoingMessage } from "../mail/outbound-mail";
import { NotificationProcessor } from "../queue/processors/notification.processor";
import {
  INVITE_EMAILS_PER_ACCOUNT_PER_DAY,
  INVITE_EMAILS_PER_ADDRESS_PER_DAY,
  MembersService,
} from "./members.service";
import {
  CODES_PER_ACCOUNT_AND_ADDRESS_PER_DAY,
  CODES_PER_ACCOUNT_PER_DAY,
  CODES_PER_ADDRESS_PER_DAY,
} from "../auth/services/email-code-limits";
import { InviteCodes } from "./invite-codes";

type Session = {
  cookie: string;
  csrfToken: string;
  userId: string;
  email: string;
};
type Method = "get" | "post" | "patch" | "put" | "delete";

describe("World members", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;

  let owner: Session;
  let slug: string;
  // In addresses that get invite emails: the daily limit per address is
  // counted in Redis, which outlives a run.
  const run = randomUUID().slice(0, 8);
  let projectId: string;
  let kaelId: string;
  let emails = 0;
  let guests = 0;

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    delete process.env.COLLABORATION_ENABLED;
    await app.close();
  });

  beforeEach(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    process.env.BILLING_ENABLED = "false";
    // Invite emails are counted per address in Redis, which tests don't
    // clear, so only the tests about them send any, to new addresses.
    process.env.USER_EMAIL_ENABLED = "false";
    await cleanDatabase(prisma);
    owner = await signIn("Dana");
    const project = await module
      .get(ProjectsService)
      .create(owner.userId, { name: "Saltmere", kind: "TABLETOP" });
    slug = project.slug;
    projectId = project.id;
    const kael = await as(owner, "post", `/v1/projects/${slug}/entities`)
      .send({ type: "CHARACTER", name: "Kael" })
      .expect(201);
    kaelId = kael.body.id;
  });

  afterEach(() => {
    process.env.BILLING_ENABLED = "false";
    // The test setup's value.
    process.env.USER_EMAIL_ENABLED = "true";
    delete process.env.STRIPE_PRICE_TEAM_MONTHLY;
    delete process.env.STRIPE_PRICE_TEAM_YEARLY;
  });

  async function signIn(
    name: string,
    options: { email?: string; emailVerified?: boolean } = {},
  ): Promise<Session> {
    emails += 1;
    const email =
      options.email ?? `${name.toLowerCase()}-${emails}@example.com`;
    const auth = await createAuthenticatedUser(prisma, module, {
      email,
      name,
      emailVerified: options.emailVerified,
    });
    return {
      cookie: auth.cookie,
      csrfToken: auth.csrfToken,
      userId: auth.user.id,
      email,
    };
  }

  function as(session: Session, method: Method, path: string) {
    return request(app.getHttpServer())
      [method](path)
      .set("Cookie", session.cookie)
      .set("x-csrf-token", session.csrfToken);
  }

  const members = (path = "") => `/v1/projects/${slug}/members${path}`;

  /**
   * Invites `for`'s address as `by`, a player unless the body says
   * otherwise, and returns the link's token. Without `for` or an email, the
   * invite is for a new address nobody uses.
   */
  async function invite(
    by: Session,
    { for: person, ...body }: { for?: Session } & Record<string, unknown> = {},
  ): Promise<string> {
    guests += 1;
    const res = await as(by, "post", members("/invites"))
      .send({
        role: "PLAYER",
        email: person?.email ?? `guest-${run}-${guests}@example.com`,
        expiresInDays: 7,
        ...body,
      })
      .expect(201);
    return tokenOf(res.body.url);
  }

  const tokenOf = (url: string) => new URL(url).pathname.split("/").pop()!;

  async function join(
    role: "AUTHOR" | "PLAYER",
    name: string,
    extra: Record<string, unknown> = {},
  ): Promise<Session & { memberId: string }> {
    const person = await signIn(name);
    if (role === "AUTHOR") {
      const row = await addAuthor(prisma, module, {
        projectId,
        userId: person.userId,
        invitedById: owner.userId,
        isAdmin: extra.isAdmin as boolean | undefined,
      });
      return { ...person, memberId: row.id };
    }
    const token = await invite(owner, { role, for: person, ...extra });
    await as(person, "post", `/v1/invites/${token}/accept`).expect(201);
    const row = await prisma.worldMember.findUniqueOrThrow({
      where: { projectId_userId: { projectId, userId: person.userId } },
    });
    return { ...person, memberId: row.id };
  }

  async function membership(userId: string) {
    return prisma.worldMember.findUnique({
      where: { projectId_userId: { projectId, userId } },
      select: { role: true, status: true, isAdmin: true },
    });
  }

  /**
   * Members who join while billing is off are grandfathered; these count
   * against the plan as if they joined after billing started.
   */
  async function countAgainstPlan() {
    await prisma.worldMember.updateMany({ data: { grandfathered: false } });
  }

  /** A Team plan an admin gave the owner, which has seats with billing off. */
  async function giveComplimentaryTeam(seats: number) {
    await prisma.complimentaryPlan.create({
      data: { userId: owner.userId, plan: "TEAM", seats },
    });
  }

  async function giveTeamSeats(seats: number) {
    await prisma.subscription.create({
      data: { userId: owner.userId, plan: "TEAM", status: "ACTIVE", seats },
    });
  }

  describe("accepting an invite", () => {
    it("joins the world with the invite's role and character, and uses the link once", async () => {
      const mira = await signIn("Mira");
      const token = await invite(owner, {
        role: "PLAYER",
        characterId: kaelId,
        for: mira,
      });

      const res = await as(mira, "post", `/v1/invites/${token}/accept`).expect(
        201,
      );

      expect(res.body).toEqual({ projectSlug: slug, role: "PLAYER" });
      const list = await as(owner, "get", members()).expect(200);
      expect(
        list.body.members.map((m: { name: string; role: string }) => [
          m.name,
          m.role,
        ]),
      ).toEqual([
        ["Dana", "OWNER"],
        ["Mira", "PLAYER"],
      ]);
      expect(list.body.members[1].characters).toEqual([
        { id: kaelId, slug: "kael", name: "Kael" },
      ]);
      // A one-use link is gone from the live list once used.
      expect(list.body.invites).toEqual([]);
    });

    it("describes the invite to someone who isn't signed in, with the address masked", async () => {
      const token = await invite(owner, {
        role: "PLAYER",
        characterId: kaelId,
        email: "sam.rivers@example.com",
      });

      const res = await request(app.getHttpServer())
        .get(`/v1/invites/${token}`)
        .expect(200);

      expect(res.body).toEqual({
        world: { name: "Saltmere", kind: "TABLETOP" },
        role: "PLAYER",
        isAdmin: false,
        invitedBy: "Dana",
        character: { name: "Kael" },
        state: "open",
        emailLock: {
          hint: "s•••@example.com",
          matchesYou: null,
          canEmailCode: false,
          codeSent: false,
        },
        yourWorldSlug: null,
      });
      expect(JSON.stringify(res.body)).not.toContain("sam.rivers");
    });

    it.each([
      ["expired", { expiresAt: new Date(Date.now() - 1000) }],
      ["revoked", { revokedAt: new Date() }],
      ["used_up", { uses: 1 }],
      ["outdated", { email: null }],
    ])(
      "says only that an invite is %s once it no longer works",
      async (state, change) => {
        const mira = await signIn("Mira");
        const token = await invite(owner, { for: mira, characterId: kaelId });
        await prisma.worldInvite.updateMany({
          where: { projectId },
          data: change,
        });

        const signedOut = await request(app.getHttpServer())
          .get(`/v1/invites/${token}`)
          .expect(200);
        const invited = await as(mira, "get", `/v1/invites/${token}`).expect(
          200,
        );

        expect(signedOut.body).toEqual({ state });
        expect(invited.body).toEqual({ state });
      },
    );

    it("still leads a member to the world from the invite they used", async () => {
      const mira = await signIn("Mira");
      const token = await invite(owner, { for: mira });
      await as(mira, "post", `/v1/invites/${token}/accept`).expect(201);

      const res = await as(mira, "get", `/v1/invites/${token}`).expect(200);

      expect(res.body).toMatchObject({
        state: "used_up",
        world: { name: "Saltmere" },
        yourWorldSlug: slug,
      });
    });

    it.each([
      [
        "expired",
        { expiresAt: new Date(Date.now() - 1000) },
        "This invite link has expired. Ask for a new one.",
      ],
      [
        "revoked",
        { revokedAt: new Date() },
        "This invite link was revoked. Ask for a new one.",
      ],
      [
        "used up",
        { uses: 1 },
        "This invite link has been used. Ask for a new one.",
      ],
    ])(
      "refuses a link that is %s and adds no member",
      async (_state, change, message) => {
        const mira = await signIn("Mira");
        const token = await invite(owner, { for: mira });
        await prisma.worldInvite.updateMany({
          where: { projectId },
          data: change,
        });

        const res = await as(
          mira,
          "post",
          `/v1/invites/${token}/accept`,
        ).expect(410);

        expect(res.body.message).toBe(message);
        expect(await membership(mira.userId)).toBeNull();
      },
    );

    it("refuses an invite to someone already in the world, or to the owner", async () => {
      const mira = await join("PLAYER", "Mira");

      const results = await Promise.all(
        [mira.email.toUpperCase(), owner.email].map((email) =>
          as(owner, "post", members("/invites")).send({
            role: "PLAYER",
            email,
            expiresInDays: 7,
          }),
        ),
      );

      expect(results.map((r) => [r.status, r.body.message])).toEqual([
        [409, `${mira.email} already belongs to Saltmere.`],
        [409, `${owner.email} already belongs to Saltmere.`],
      ]);
      expect(await prisma.worldInvite.count({ where: { projectId } })).toBe(1);
    });

    it("refuses a fourth player on the Free plan", async () => {
      // Four invites made while billing was off, before the plan applied.
      const players = [
        await signIn("Player0"),
        await signIn("Player1"),
        await signIn("Player2"),
      ];
      const late = await signIn("Late");
      const tokens = [];
      for (const person of players) {
        tokens.push(await invite(owner, { for: person }));
      }
      const fourth = await invite(owner, { for: late });
      process.env.BILLING_ENABLED = "true";
      for (const [i, token] of tokens.entries()) {
        await as(players[i]!, "post", `/v1/invites/${token}/accept`).expect(
          201,
        );
      }

      const res = await as(late, "post", `/v1/invites/${fourth}/accept`).expect(
        403,
      );

      expect(res.body.message).toBe(
        "Saltmere has all the players its plan allows (3).",
      );
      expect(await membership(late.userId)).toBeNull();
    });

    it("refuses a GM invite once every seat is taken", async () => {
      process.env.BILLING_ENABLED = "true";
      await giveTeamSeats(3);
      const ravi = await join("AUTHOR", "Ravi");
      const priya = await signIn("Priya");
      const token = await invite(owner, { role: "AUTHOR", for: priya });
      await prisma.subscription.update({
        where: { userId: owner.userId },
        data: { seats: 2 },
      });

      const res = await as(priya, "post", `/v1/invites/${token}/accept`).expect(
        403,
      );

      expect(res.body.message).toBe(
        "The plan's one GM seat is in use. The world's owner can add a seat on the Members page.",
      );
      expect(await membership(priya.userId)).toBeNull();
      expect(await membership(ravi.userId)).toEqual({
        role: "AUTHOR",
        status: "ACTIVE",
        isAdmin: true,
      });
    });

    it("brings back a removed member with the new invite's role", async () => {
      await giveComplimentaryTeam(2);
      const mira = await join("PLAYER", "Mira");
      await as(owner, "delete", members(`/${mira.memberId}`)).expect(204);
      const token = await invite(owner, {
        role: "AUTHOR",
        isAdmin: false,
        for: mira,
      });

      await as(mira, "post", `/v1/invites/${token}/accept`).expect(201);

      expect(await membership(mira.userId)).toEqual({
        role: "AUTHOR",
        status: "ACTIVE",
        isAdmin: false,
      });
    });
  });

  describe("GMs before the Team plan", () => {
    it("refuses the owner's GM invite and still makes a player invite", async () => {
      const res = await as(owner, "post", members("/invites"))
        .send({ role: "AUTHOR", email: "priya@example.com", expiresInDays: 7 })
        .expect(403);

      expect(res.body.message).toBe("Other GMs arrive with the Team plan.");
      await invite(owner, { role: "PLAYER" });
      expect(
        await prisma.worldInvite.findMany({
          where: { projectId },
          select: { role: true },
        }),
      ).toEqual([{ role: "PLAYER" }]);
    });

    it("says Authors in a story world", async () => {
      const story = await module
        .get(ProjectsService)
        .create(owner.userId, { name: "Lantern Quay", kind: "STORY" });

      const res = await as(
        owner,
        "post",
        `/v1/projects/${story.slug}/members/invites`,
      )
        .send({ role: "AUTHOR", email: "priya@example.com", expiresInDays: 7 })
        .expect(403);

      expect(res.body.message).toBe("Other Authors arrive with the Team plan.");
    });

    it("refuses a GM link made earlier and adds no member", async () => {
      const priya = await signIn("Priya");
      await giveComplimentaryTeam(2);
      const token = await invite(owner, { role: "AUTHOR", for: priya });
      await prisma.complimentaryPlan.updateMany({
        data: { endedAt: new Date() },
      });

      const res = await as(priya, "post", `/v1/invites/${token}/accept`).expect(
        403,
      );

      expect(res.body.message).toBe("Other GMs arrive with the Team plan.");
      expect(await membership(priya.userId)).toBeNull();
      const link = await prisma.worldInvite.findFirstOrThrow({
        where: { projectId },
      });
      expect(link.uses).toBe(0);
    });

    it("refuses to make a player a GM", async () => {
      const mira = await join("PLAYER", "Mira");

      const res = await as(owner, "patch", members(`/${mira.memberId}`))
        .send({ role: "AUTHOR" })
        .expect(403);

      expect(res.body.message).toBe("Other GMs arrive with the Team plan.");
      expect(await membership(mira.userId)).toEqual({
        role: "PLAYER",
        status: "ACTIVE",
        isAdmin: false,
      });
    });

    it("keeps an existing GM working, with admin rights the owner can switch", async () => {
      const ravi = await join("AUTHOR", "Ravi");

      await as(owner, "patch", members(`/${ravi.memberId}`))
        .send({ isAdmin: false })
        .expect(200);
      await as(ravi, "post", `/v1/projects/${slug}/entities`)
        .send({ type: "CHARACTER", name: "Wren" })
        .expect(201);

      expect(await membership(ravi.userId)).toEqual({
        role: "AUTHOR",
        status: "ACTIVE",
        isAdmin: false,
      });
    });
  });

  describe("invites by email", () => {
    const fresh = (name: string) => `${name}-${run}-${emails}@example.com`;
    let sent: OutgoingMessage[];
    const record = (message: OutgoingMessage) => sent.push(message);

    beforeAll(() => {
      module.get(EventEmitter2).on("email.send", record);
    });
    afterAll(() => {
      module.get(EventEmitter2).off("email.send", record);
    });
    beforeEach(() => {
      sent = [];
    });

    it("lets the invited account accept whatever the case of its address", async () => {
      const sam = await signIn("Sam", { email: "Sam.Rivers@Example.com" });
      const token = await invite(owner, { email: "sam.rivers@example.COM" });

      await as(sam, "post", `/v1/invites/${token}/accept`).expect(201);

      expect(await membership(sam.userId)).toEqual({
        role: "PLAYER",
        status: "ACTIVE",
        isAdmin: false,
      });
    });

    it("refuses another account without using up the invite, which the invited account can then accept", async () => {
      const sam = await signIn("Sam", { email: "sam@example.com" });
      const mira = await signIn("Mira", { email: "mira@example.com" });
      const token = await invite(owner, { for: sam });

      const res = await as(mira, "post", `/v1/invites/${token}/accept`).expect(
        403,
      );

      expect(res.body.message).toBe(
        "This invite is for s•••@example.com. Enter the code emailed to that address, or sign in with the Loreum account that uses it.",
      );
      expect(await membership(mira.userId)).toBeNull();
      const stored = await prisma.worldInvite.findFirstOrThrow({
        where: { projectId },
      });
      expect(stored.uses).toBe(0);
      await as(sam, "post", `/v1/invites/${token}/accept`).expect(201);
    });

    it("refuses the invited address while its account hasn't verified it", async () => {
      const sam = await signIn("Sam", {
        email: "sam@example.com",
        emailVerified: false,
      });
      const token = await invite(owner, { for: sam });

      await expect(
        module.get(MembersService).accept(token, sam.userId),
      ).rejects.toThrow("Verify your email address, then accept the invite.");
      expect(await membership(sam.userId)).toBeNull();
    });

    it("tells a signed-in account whether the invite is for it, never showing the full address", async () => {
      const sam = await signIn("Sam", { email: "sam@example.com" });
      const mira = await signIn("Mira", { email: "mira@example.com" });
      const token = await invite(owner, { for: sam });

      const [forSam, forMira] = await Promise.all([
        as(sam, "get", `/v1/invites/${token}`).expect(200),
        as(mira, "get", `/v1/invites/${token}`).expect(200),
      ]);

      expect([forSam.body.emailLock, forMira.body.emailLock]).toEqual([
        {
          hint: "s•••@example.com",
          matchesYou: true,
          canEmailCode: false,
          codeSent: false,
        },
        {
          hint: "s•••@example.com",
          matchesYou: false,
          canEmailCode: false,
          codeSent: false,
        },
      ]);
      expect(JSON.stringify(forMira.body)).not.toContain("sam@");
    });

    it("names the world's address only to someone who already belongs to it", async () => {
      const sam = await signIn("Sam", { email: "sam@example.com" });
      const mira = await signIn("Mira", { email: "mira@example.com" });
      const token = await invite(owner, { for: sam });
      const slugSeenBy = async (viewer: Session) =>
        (await as(viewer, "get", `/v1/invites/${token}`).expect(200)).body
          .yourWorldSlug;

      expect(await slugSeenBy(sam)).toBeNull();
      await as(sam, "post", `/v1/invites/${token}/accept`).expect(201);

      expect(await slugSeenBy(sam)).toBe(slug);
      expect(await slugSeenBy(owner)).toBe(slug);
      expect(await slugSeenBy(mira)).toBeUndefined();
    });

    it("refuses an invite made before invites named an address", async () => {
      const mira = await signIn("Mira");
      const token = "lrmi_outdated";
      await prisma.worldInvite.create({
        data: {
          projectId,
          role: "PLAYER",
          tokenHash: hashSecret(token),
          expiresAt: new Date(Date.now() + 86_400_000),
          createdById: owner.userId,
        },
      });

      const preview = await request(app.getHttpServer())
        .get(`/v1/invites/${token}`)
        .expect(200);
      const res = await as(mira, "post", `/v1/invites/${token}/accept`).expect(
        410,
      );

      expect(preview.body).toEqual({ state: "outdated" });
      expect(res.body.message).toBe(
        "This invite link no longer works. Ask for a new one.",
      );
      expect(await membership(mira.userId)).toBeNull();
    });

    it("emails the invite once it is made, naming the inviter, world, role, link, and address", async () => {
      process.env.USER_EMAIL_ENABLED = "true";
      const email = fresh("sam");

      const res = await as(owner, "post", members("/invites"))
        .send({ role: "PLAYER", email, expiresInDays: 7 })
        .expect(201);

      const stored = await prisma.worldInvite.findFirstOrThrow({
        where: { projectId },
      });
      const expires = stored.expiresAt.toLocaleDateString("en-US", {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      });
      expect(res.body.emailSent).toBe(true);
      expect(sent).toEqual([
        {
          kind: "WORLD_INVITE",
          periodKey: expect.stringMatching(
            new RegExp(`^${stored.id}:${stored.tokenHash.slice(0, 16)}:`),
          ),
          to: [email],
          subject: "You have an invite on Loreum",
          text: [
            "Dana invited you to join Saltmere on Loreum as a Player.",
            `Accept the invite: ${res.body.url}`,
            `The invite is for ${email} and expires on ${expires} (UTC).`,
            // The test setup turns on Discord and LinkedIn sign-in.
            [
              "To accept:",
              "1. Open the link.",
              "2. Sign in, or create a free account, with Google, Discord, or LinkedIn.",
              "3. Choose Join Saltmere.",
            ].join("\n"),
            `If your Loreum account uses another address, the invite page can email a code to ${email}. Enter it there to join.`,
            "If you weren't expecting this invite, you can ignore this email.",
          ].join("\n\n"),
        },
      ]);
      const token = tokenOf(res.body.url);
      expect(sent[0]!.subject + sent[0]!.periodKey).not.toContain(token);
    });

    it("sends nothing for an invite that is refused", async () => {
      process.env.USER_EMAIL_ENABLED = "true";
      process.env.BILLING_ENABLED = "true";
      await invite(owner);
      await invite(owner);
      await invite(owner);
      sent = [];

      await as(owner, "post", members("/invites"))
        .send({ role: "PLAYER", email: fresh("late"), expiresInDays: 7 })
        .expect(403);

      expect(sent).toEqual([]);
    });

    it("makes the invite without emailing it while the server sends no email to users", async () => {
      const res = await as(owner, "post", members("/invites"))
        .send({ role: "PLAYER", email: "sam@example.com", expiresInDays: 7 })
        .expect(201);

      expect(res.body.emailSent).toBe(false);
      expect(sent).toEqual([]);
    });

    it("resends an invite with the same link", async () => {
      process.env.USER_EMAIL_ENABLED = "true";
      const sam = await signIn("Sam", { email: fresh("sam") });
      const token = await invite(owner, { for: sam });
      const { id } = await prisma.worldInvite.findFirstOrThrow({
        where: { projectId },
      });

      const res = await as(owner, "post", members(`/invites/${id}/resend`))
        .send()
        .expect(201);

      expect(res.body.emailSent).toBe(true);
      expect(tokenOf(res.body.url)).toBe(token);
      expect(sent.map((m) => m.text.includes(res.body.url))).toEqual([
        true,
        true,
      ]);
      await as(sam, "post", `/v1/invites/${token}/accept`).expect(201);
    });

    it("sends a resent invite although the first email went out", async () => {
      process.env.USER_EMAIL_ENABLED = "true";
      await invite(owner, { email: fresh("sam") });
      const { id } = await prisma.worldInvite.findFirstOrThrow({
        where: { projectId },
      });
      const [first] = sent;
      await prisma.outboundEmail.create({
        data: {
          kind: "WORLD_INVITE",
          periodKey: first!.periodKey,
          recipientCount: 1,
          subject: first!.subject,
          status: "SENT",
          idempotencyKey: randomUUID(),
        },
      });
      await as(owner, "post", members(`/invites/${id}/resend`)).expect(201);

      // The test server has no SMTP, so an email that would go is LOGGED.
      const mail = module.get(OutboundMail);
      expect([await mail.send(first!), await mail.send(sent[1]!)]).toEqual([
        { status: "ALREADY_SENT" },
        { status: "LOGGED" },
      ]);
    });

    it("shows a player invite's link to an admin GM, a GM invite's link only to the owner, and neither to a player", async () => {
      await giveComplimentaryTeam(2);
      const ravi = await join("AUTHOR", "Ravi");
      const mira = await join("PLAYER", "Mira");
      const playerLink = await invite(owner, { email: fresh("sam") });
      const authorLink = await invite(owner, {
        role: "AUTHOR",
        email: fresh("priya"),
      });
      const linksFor = async (viewer: Session) =>
        (await as(viewer, "get", members()).expect(200)).body.invites
          .filter((i: { email: string }) => i.email !== mira.email)
          .map((i: { role: string; url: string | null }) => [
            i.role,
            i.url && tokenOf(i.url),
          ]);

      expect(await linksFor(owner)).toEqual([
        ["PLAYER", playerLink],
        ["AUTHOR", authorLink],
      ]);
      expect(await linksFor(ravi)).toEqual([
        ["PLAYER", playerLink],
        ["AUTHOR", null],
      ]);
      expect(await linksFor(mira)).toEqual([]);
    });

    it("lists a pending invite with the link its answer gave", async () => {
      const { body } = await as(owner, "post", members("/invites"))
        .send({ role: "PLAYER", email: fresh("sam"), expiresInDays: 7 })
        .expect(201);

      const list = await as(owner, "get", members()).expect(200);

      expect(list.body.invites).toEqual([body.invite]);
      expect(body.invite.url).toBe(body.url);
    });

    it("gives an invite whose link the server can't work out a link again when it is resent", async () => {
      const email = fresh("sam");
      const { id } = await prisma.worldInvite.create({
        data: {
          projectId,
          role: "PLAYER",
          email,
          tokenHash: hashSecret("lrmi_from_another_secret"),
          expiresAt: new Date(Date.now() + 86_400_000),
          createdById: owner.userId,
        },
      });
      const linkInList = async () =>
        (await as(owner, "get", members()).expect(200)).body.invites[0].url;

      expect(await linkInList()).toBeNull();
      const res = await as(owner, "post", members(`/invites/${id}/resend`))
        .send()
        .expect(201);

      expect(await linkInList()).toBe(res.body.url);
      await request(app.getHttpServer())
        .get(`/v1/invites/${tokenOf(res.body.url)}`)
        .expect(200);
    });

    it("limits the invite emails one address receives in a day", async () => {
      process.env.USER_EMAIL_ENABLED = "true";
      const email = fresh("sam");
      for (let i = 0; i < INVITE_EMAILS_PER_ADDRESS_PER_DAY; i++) {
        await invite(owner, { email });
      }

      const res = await as(owner, "post", members("/invites"))
        .send({ role: "PLAYER", email, expiresInDays: 7 })
        .expect(429);

      expect(res.body.message).toBe(
        "This address has had as many invite emails as Loreum sends in a day. Try again tomorrow.",
      );
      expect(sent).toHaveLength(INVITE_EMAILS_PER_ADDRESS_PER_DAY);
      // The refused invite left the last one live.
      expect(
        await prisma.worldInvite.count({
          where: { projectId, revokedAt: null },
        }),
      ).toBe(1);
    });

    it("counts an address with a +tag toward the same daily limit", async () => {
      process.env.USER_EMAIL_ENABLED = "true";
      const local = `sam-${run}-${emails}`;
      for (let i = 1; i <= INVITE_EMAILS_PER_ADDRESS_PER_DAY; i++) {
        await invite(owner, { email: `${local}+${i}@example.com` });
      }

      const res = await as(owner, "post", members("/invites"))
        .send({
          role: "PLAYER",
          email: `${local}+late@example.com`,
          expiresInDays: 7,
        })
        .expect(429);

      expect(res.body.message).toBe(
        "This address has had as many invite emails as Loreum sends in a day. Try again tomorrow.",
      );
    });

    it("skips a queued invite email on any try once its invite was replaced or revoked", async () => {
      process.env.USER_EMAIL_ENABLED = "true";
      const email = fresh("sam");
      await invite(owner, { email });
      await invite(owner, { email });
      const { id } = await prisma.worldInvite.findFirstOrThrow({
        where: { projectId, revokedAt: null },
      });
      const [stale, current] = sent;
      const send = vi
        .spyOn(module.get(OutboundMail), "send")
        .mockResolvedValue({ status: "LOGGED" });
      const processor = module.get(NotificationProcessor);
      const job = (data: OutgoingMessage, attemptsMade: number) =>
        ({ id: "1", name: "send-email", data, attemptsMade }) as Job;

      await processor.process(job(stale!, 0));
      await processor.process(job(stale!, 3));
      await processor.process(job(current!, 0));
      await as(owner, "delete", members(`/invites/${id}`)).expect(204);
      await processor.process(job(current!, 1));

      // The app's own queue worker also takes the queued jobs, which carry
      // an idempotency key; these are the tries this test ran.
      expect(
        send.mock.calls.filter(([message]) => !message.idempotencyKey),
      ).toEqual([[current]]);
      send.mockRestore();
    });

    it("notes a failed send on the pending invite until a later try sends it", async () => {
      process.env.USER_EMAIL_ENABLED = "true";
      await invite(owner, { email: fresh("sam") });
      const [message] = sent;
      const row = await prisma.outboundEmail.create({
        data: {
          kind: "WORLD_INVITE",
          periodKey: message!.periodKey,
          recipientCount: 1,
          subject: message!.subject,
          status: "FAILED",
          idempotencyKey: randomUUID(),
          error: "SMTP server answered 451 (EENVELOPE)",
        },
      });
      const failed = await as(owner, "get", members()).expect(200);
      await prisma.outboundEmail.update({
        where: { id: row.id },
        data: { status: "SENT", attempts: 2, error: null },
      });
      const sentLater = await as(owner, "get", members()).expect(200);

      expect([
        failed.body.invites[0].sendFailed,
        sentLater.body.invites[0].sendFailed,
      ]).toEqual([true, false]);
    });

    it("clears the note of a failed send once a resend goes out", async () => {
      process.env.USER_EMAIL_ENABLED = "true";
      await invite(owner, { email: fresh("sam") });
      const { id } = await prisma.worldInvite.findFirstOrThrow({
        where: { projectId },
      });
      await as(owner, "post", members(`/invites/${id}/resend`)).expect(201);
      const store = (message: OutgoingMessage, status: string, at: string) =>
        prisma.outboundEmail.create({
          data: {
            kind: "WORLD_INVITE",
            periodKey: message.periodKey,
            recipientCount: 1,
            subject: message.subject,
            status,
            idempotencyKey: randomUUID(),
            createdAt: new Date(at),
          },
        });
      await store(sent[0]!, "FAILED", "2026-12-20T10:00:00Z");
      await store(sent[1]!, "SENT", "2026-12-20T11:00:00Z");

      const list = await as(owner, "get", members()).expect(200);

      expect(list.body.invites[0].sendFailed).toBe(false);
    });

    it("refuses to revoke an invite that was accepted", async () => {
      const sam = await signIn("Sam");
      const token = await invite(owner, { for: sam });
      await as(sam, "post", `/v1/invites/${token}/accept`).expect(201);
      const { id } = await prisma.worldInvite.findFirstOrThrow({
        where: { projectId },
      });

      const res = await as(owner, "delete", members(`/invites/${id}`)).expect(
        409,
      );

      expect(res.body.message).toBe(
        "This invite was already accepted. Remove the member instead.",
      );
    });

    it("either revokes an invite or lets its person join, never both, when the two happen at once", async () => {
      for (let round = 0; round < 6; round++) {
        const person = await signIn(`Racer${round}`);
        const token = await invite(owner, { for: person });
        const { id } = await prisma.worldInvite.findFirstOrThrow({
          where: { projectId, email: person.email },
        });

        const [revoked, accepted] = await Promise.all([
          as(owner, "delete", members(`/invites/${id}`)),
          as(person, "post", `/v1/invites/${token}/accept`),
        ]);

        const joined = (await membership(person.userId)) !== null;
        expect([revoked.status, accepted.status, joined]).toEqual(
          joined ? [409, 201, true] : [204, 410, false],
        );
      }
    }, 60_000);

    it("limits the invite emails one account sends in a day", async () => {
      process.env.USER_EMAIL_ENABLED = "true";
      for (let i = 0; i < INVITE_EMAILS_PER_ACCOUNT_PER_DAY; i++) {
        await invite(owner, { email: fresh(`player${i}`) });
      }

      const res = await as(owner, "post", members("/invites"))
        .send({ role: "PLAYER", email: fresh("late"), expiresInDays: 7 })
        .expect(429);

      expect(res.body.message).toBe(
        `You can send ${INVITE_EMAILS_PER_ACCOUNT_PER_DAY} invite emails a day. Try again tomorrow.`,
      );
      expect(sent).toHaveLength(INVITE_EMAILS_PER_ACCOUNT_PER_DAY);
    }, 60_000);
  });

  describe("accepting with a code emailed to the invited address", () => {
    let sent: OutgoingMessage[];
    let sam: Session;
    let mira: Session;
    let token: string;
    const record = (message: OutgoingMessage) => {
      if (message.kind === "INVITE_CODE") sent.push(message);
    };

    beforeAll(() => {
      module.get(EventEmitter2).on("email.send", record);
    });
    afterAll(() => {
      module.get(EventEmitter2).off("email.send", record);
    });
    beforeEach(async () => {
      sent = [];
      // New on every run: Redis counts the codes each address receives.
      sam = await signIn("Sam", { email: `sam-${randomUUID()}@example.com` });
      mira = await signIn("Mira");
      token = await invite(owner, { for: sam, characterId: kaelId });
      process.env.USER_EMAIL_ENABLED = "true";
    });

    const sendCode = (who: Session, link = token) =>
      as(who, "post", `/v1/invites/${link}/code`);
    const accept = (who: Session, code: string, link = token) =>
      as(who, "post", `/v1/invites/${link}/accept`).send({ code });
    const lastCode = () => /is (\d{6})\./.exec(sent.at(-1)!.text)![1]!;
    const wrong = (code: string) => (code === "111111" ? "222222" : "111111");
    /** Moves the codes' times back, as if they were sent that long ago. */
    const age = async (ms: number) => {
      for (const row of await prisma.inviteCode.findMany()) {
        await prisma.inviteCode.update({
          where: {
            inviteId_userId: { inviteId: row.inviteId, userId: row.userId },
          },
          data: {
            sentAt: new Date(row.sentAt.getTime() - ms),
            expiresAt: new Date(row.expiresAt.getTime() - ms),
            windowStartedAt: new Date(row.windowStartedAt.getTime() - ms),
          },
        });
      }
    };
    const uses = async () =>
      (await prisma.worldInvite.findFirstOrThrow({ where: { projectId } }))
        .uses;

    it("joins an account with another address, with the invite's character, and leaves its own address alone", async () => {
      await sendCode(mira).expect(204);
      expect(sent.map((message) => message.to)).toEqual([[sam.email]]);

      const res = await accept(mira, lastCode()).expect(201);

      expect(res.body).toEqual({ projectSlug: slug, role: "PLAYER" });
      expect(await membership(mira.userId)).toEqual({
        role: "PLAYER",
        status: "ACTIVE",
        isAdmin: false,
      });
      expect(
        await prisma.characterAssignment.count({
          where: { entityId: kaelId, member: { userId: mira.userId } },
        }),
      ).toBe(1);
      expect(
        await prisma.user.findUniqueOrThrow({
          where: { id: mira.userId },
          select: { email: true },
        }),
      ).toEqual({ email: mira.email });
      expect(await uses()).toBe(1);
      expect(await prisma.inviteCode.count()).toBe(0);
      // The invite is used, so the invited account can't join with it too.
      await as(sam, "post", `/v1/invites/${token}/accept`).expect(410);
    });

    it("tells the invite page whether a code is waiting, and never the full address", async () => {
      const lockSeenBy = async (who: Session) =>
        (await as(who, "get", `/v1/invites/${token}`).expect(200)).body
          .emailLock;
      const hint = "s•••@example.com";
      expect(await lockSeenBy(mira)).toEqual({
        hint,
        matchesYou: false,
        canEmailCode: true,
        codeSent: false,
      });

      const res = await sendCode(mira).expect(204);

      expect(res.text).toBe("");
      expect((await lockSeenBy(mira)).codeSent).toBe(true);
      expect((await lockSeenBy(sam)).codeSent).toBe(false);
      await age(10 * 60_000);
      expect((await lockSeenBy(mira)).codeSent).toBe(false);
    });

    it("refuses a code to anyone but the account that asked for it", async () => {
      const jo = await signIn("Jo");
      await sendCode(mira).expect(204);
      const code = lastCode();

      const withoutOne = await accept(jo, code).expect(400);
      await sendCode(jo).expect(204);
      const ofMira = await accept(
        jo,
        code === lastCode() ? wrong(code) : code,
      ).expect(400);

      expect([withoutOne.body.error, ofMira.body.error]).toEqual([
        "code_expired",
        "code_wrong",
      ]);
      expect(await membership(jo.userId)).toBeNull();
      expect(await uses()).toBe(0);
    });

    it("refuses a code sent for another invite to the same address", async () => {
      const other = await module
        .get(ProjectsService)
        .create(owner.userId, { name: "Thornwick", kind: "TABLETOP" });
      process.env.USER_EMAIL_ENABLED = "false";
      const made = await as(
        owner,
        "post",
        `/v1/projects/${other.slug}/members/invites`,
      )
        .send({ role: "PLAYER", email: sam.email, expiresInDays: 7 })
        .expect(201);
      process.env.USER_EMAIL_ENABLED = "true";
      const otherToken = new URL(made.body.url).pathname.split("/").pop()!;
      await sendCode(mira).expect(204);
      const code = lastCode();

      const withoutOne = await accept(mira, code, otherToken).expect(400);
      await sendCode(mira, otherToken).expect(204);
      const ofFirst = await accept(
        mira,
        code === lastCode() ? wrong(code) : code,
        otherToken,
      ).expect(400);

      expect([withoutOne.body.error, ofFirst.body.error]).toEqual([
        "code_expired",
        "code_wrong",
      ]);
    });

    it("stops a code after five wrong tries, however many arrive at once", async () => {
      await sendCode(mira).expect(204);
      const code = lastCode();

      const tries = await Promise.all(
        Array.from({ length: 8 }, () => accept(mira, wrong(code))),
      );

      expect(tries.map((res) => res.body.error).sort()).toEqual([
        "code_expired",
        "code_expired",
        "code_expired",
        "code_expired",
        "code_wrong",
        "code_wrong",
        "code_wrong",
        "code_wrong",
      ]);
      const res = await accept(mira, code).expect(400);
      expect(res.body.error).toBe("code_expired");
      expect(await membership(mira.userId)).toBeNull();
    });

    it("refuses a code after 10 minutes, and an earlier code once a new one is sent", async () => {
      await sendCode(mira).expect(204);
      const first = lastCode();
      await age(10 * 60_000);
      const late = await accept(mira, first).expect(400);
      await sendCode(mira).expect(204);
      const second = lastCode();

      if (first !== second) await accept(mira, first).expect(400);
      await accept(mira, second).expect(201);

      expect(late.body.error).toBe("code_expired");
    });

    it("joins once when the right code arrives twice at the same moment", async () => {
      await sendCode(mira).expect(204);
      const code = lastCode();

      const answers = await Promise.all([
        accept(mira, code),
        accept(mira, code),
      ]);

      const statuses = answers.map((res) => res.status).sort();
      expect(statuses[0]).toBe(201);
      // The later one finds the code or the invite used, by when it arrived.
      expect([400, 410]).toContain(statuses[1]);
      expect(await uses()).toBe(1);
      expect(await prisma.worldMember.count({ where: { projectId } })).toBe(1);
    });

    it("lets one of two accounts with their own codes join", async () => {
      const jo = await signIn("Jo");
      await sendCode(mira).expect(204);
      const forMira = lastCode();
      await sendCode(jo).expect(204);
      const forJo = lastCode();

      const answers = await Promise.all([
        accept(mira, forMira),
        accept(jo, forJo),
      ]);

      expect(answers.map((res) => res.status).sort()).toEqual([201, 410]);
      expect(await uses()).toBe(1);
    });

    it("waits a minute between codes and sends five an hour, counting requests made at once", async () => {
      const both = await Promise.all([sendCode(mira), sendCode(mira)]);
      expect(both.map((res) => res.status).sort()).toEqual([204, 429]);
      for (let i = 0; i < 4; i++) {
        await age(60_000);
        await sendCode(mira).expect(204);
      }
      await age(60_000);

      const res = await sendCode(mira).expect(429);

      expect(res.body.error).toBe("code_rate_limited");
      expect(sent).toHaveLength(5);
    });

    it("limits the codes one address receives in a day, whoever asks", async () => {
      for (let i = 0; i < CODES_PER_ADDRESS_PER_DAY; i++) {
        await sendCode(await signIn(`Guest${i}`)).expect(204);
      }

      const res = await sendCode(mira).expect(429);

      expect(res.body.message).toBe(
        "This address has had as many codes as Loreum sends in a day. Try again tomorrow.",
      );
      expect(sent).toHaveLength(CODES_PER_ADDRESS_PER_DAY);
    });

    it("keeps the daily limit while Redis is down", async () => {
      const redis = module.get(SharedRedis, { strict: false });
      vi.spyOn(redis, "ready", "get").mockReturnValue(false);
      try {
        for (let i = 0; i < CODES_PER_ADDRESS_PER_DAY; i++) {
          await sendCode(await signIn(`Guest${i}`)).expect(204);
        }
        await sendCode(mira).expect(429);
      } finally {
        vi.restoreAllMocks();
      }

      expect(sent).toHaveLength(CODES_PER_ADDRESS_PER_DAY);
    });

    it("limits the codes one account asks for in a day, to one address and in all, leaving the rest to others", async () => {
      const refused =
        "You've asked for as many codes as Loreum sends one account in a day. Try again tomorrow.";
      for (let i = 0; i < CODES_PER_ACCOUNT_AND_ADDRESS_PER_DAY; i++) {
        await sendCode(mira).expect(204);
        // Past the hourly limit's window, which is per invite.
        await age(61 * 60_000);
      }

      const toSam = await sendCode(mira).expect(429);
      expect(toSam.body.message).toBe(refused);
      await sendCode(await signIn("Jo")).expect(204);

      const codes = module.get(InviteCodes);
      const askFor = (email: string) =>
        prisma.$transaction(async (tx) => {
          const { id } = await tx.worldInvite.findFirstOrThrow({
            where: { projectId },
          });
          await tx.inviteCode.deleteMany({ where: { userId: mira.userId } });
          return codes.create(tx, { id, email }, mira.userId);
        });
      const left =
        CODES_PER_ACCOUNT_PER_DAY - CODES_PER_ACCOUNT_AND_ADDRESS_PER_DAY;
      for (let i = 0; i < left; i++) {
        await askFor(`${randomUUID()}@example.com`);
      }
      await expect(askFor(`${randomUUID()}@example.com`)).rejects.toThrow(
        refused,
      );
    });

    it("refuses a revoked or expired invite, before and after its code was sent", async () => {
      await sendCode(mira).expect(204);
      const code = lastCode();
      const { id } = await prisma.worldInvite.findFirstOrThrow({
        where: { projectId },
      });
      const close = (data: { revokedAt?: Date | null; expiresAt?: Date }) =>
        prisma.worldInvite.update({ where: { id }, data });

      await close({ revokedAt: new Date() });
      const revoked = [await accept(mira, code), await sendCode(mira)];
      await close({ revokedAt: null, expiresAt: new Date(Date.now() - 1000) });
      const expired = [await accept(mira, code), await sendCode(mira)];

      expect(
        [...revoked, ...expired].map((res) => [res.status, res.body.message]),
      ).toEqual([
        [410, "This invite link was revoked. Ask for a new one."],
        [410, "This invite link was revoked. Ask for a new one."],
        [410, "This invite link has expired. Ask for a new one."],
        [410, "This invite link has expired. Ask for a new one."],
      ]);
      expect(await membership(mira.userId)).toBeNull();
    });

    it("sends no code to the owner, a member, or the invited account", async () => {
      const kit = await signIn("Kit");
      await prisma.worldMember.create({
        data: {
          projectId,
          userId: kit.userId,
          role: "PLAYER",
          isAdmin: false,
          invitedById: owner.userId,
        },
      });

      const answers = [
        await sendCode(owner),
        await sendCode(kit),
        await sendCode(sam),
      ];

      expect(answers.map((res) => [res.status, res.body.message])).toEqual([
        [409, "You own Saltmere."],
        [409, "You're already a member of Saltmere."],
        [
          409,
          "This invite is for your address, so you can join without a code.",
        ],
      ]);
      expect(sent).toEqual([]);
    });

    it("refuses the right code when the world has no free place, and accepts it once there is one", async () => {
      process.env.BILLING_ENABLED = "true";
      const players = await Promise.all(
        ["Ana", "Ben", "Cal"].map((name) => signIn(name)),
      );
      await prisma.worldMember.createMany({
        data: players.map((player) => ({
          projectId,
          userId: player.userId,
          role: "PLAYER" as const,
          isAdmin: false,
          invitedById: owner.userId,
        })),
      });
      await sendCode(mira).expect(204);
      const code = lastCode();

      const full = await accept(mira, code).expect(403);
      expect(await uses()).toBe(0);
      await prisma.worldMember.updateMany({
        where: { userId: players[0]!.userId },
        data: { status: "REMOVED", removedAt: new Date() },
      });
      await accept(mira, code).expect(201);

      expect(full.body.message).toBe(
        "Saltmere has all the players its plan allows (3).",
      );
    });

    it("refuses an account whose own address isn't verified", async () => {
      const jo = await signIn("Jo", { emailVerified: false });

      await sendCode(jo).expect(403);
      await expect(
        module.get(MembersService).sendInviteCode(token, jo.userId),
      ).rejects.toThrow("Verify your email address, then accept the invite.");

      expect(sent).toEqual([]);
    });

    it("offers no code on a server that sends no email", async () => {
      process.env.USER_EMAIL_ENABLED = "false";

      await sendCode(mira).expect(503);
      const page = await as(mira, "get", `/v1/invites/${token}`).expect(200);

      expect(page.body.emailLock.canEmailCode).toBe(false);
    });

    it("keeps the code out of production logs, the stored row, and the email's record", async () => {
      const config = module.get(AppConfig);
      const mail = { ...config.mail, smtp: null };
      const production = [
        vi.spyOn(config, "isProduction", "get").mockReturnValue(true),
        vi.spyOn(config, "mail", "get").mockReturnValue(mail),
      ];
      const lines: string[] = [];
      const spies = (["log", "warn", "error", "debug"] as const).map((level) =>
        vi.spyOn(Logger.prototype, level).mockImplementation((...args) => {
          lines.push(JSON.stringify(args));
        }),
      );
      await sendCode(mira).expect(204);
      const code = lastCode();
      await accept(mira, wrong(code)).expect(400);
      const row = await prisma.inviteCode.findFirstOrThrow();
      [...spies, ...production].forEach((spy) => spy.mockRestore());

      expect(lines.join("\n")).not.toContain(code);
      expect(row.codeHash).not.toContain(code);
      expect(sent[0]!.subject).toBe("Your Loreum invite code");
    });
  });

  describe("making invites", () => {
    it("returns the link and stores only its hash, with the address lowercased", async () => {
      const res = await as(owner, "post", members("/invites"))
        .send({ role: "PLAYER", email: " Sam@Example.COM ", expiresInDays: 7 })
        .expect(201);

      const token = tokenOf(res.body.url);
      const stored = await prisma.worldInvite.findFirstOrThrow({
        where: { projectId },
      });
      expect(stored.tokenHash).not.toContain(token);
      expect(JSON.stringify(stored)).not.toContain(token);
      expect(stored).toMatchObject({ email: "sam@example.com", maxUses: 1 });
      expect(res.body).toMatchObject({
        invite: {
          role: "PLAYER",
          email: "sam@example.com",
          sendFailed: false,
          createdBy: "Dana",
        },
        emailSent: false,
      });
    });

    it.each([
      ["no address", {}],
      ["something that isn't an address", { email: "sam at example" }],
    ])("refuses an invite with %s", async (_case, body) => {
      await as(owner, "post", members("/invites"))
        .send({ role: "PLAYER", expiresInDays: 7, ...body })
        .expect(400);

      expect(await prisma.worldInvite.count()).toBe(0);
    });

    it("replaces a live invite to the same address, so only the new link works", async () => {
      const sam = await signIn("Sam");
      const first = await invite(owner, { for: sam });
      const second = await invite(owner, { for: sam });

      const old = await request(app.getHttpServer())
        .get(`/v1/invites/${first}`)
        .expect(200);
      expect(old.body.state).toBe("revoked");
      const list = await as(owner, "get", members()).expect(200);
      expect(list.body.invites.map((i: { email: string }) => i.email)).toEqual([
        sam.email,
      ]);
      await as(sam, "post", `/v1/invites/${second}/accept`).expect(201);
    });

    it("refuses an invite when every player place is taken or held", async () => {
      process.env.BILLING_ENABLED = "true";
      await invite(owner);
      await invite(owner);
      await invite(owner);

      const res = await as(owner, "post", members("/invites"))
        .send({ role: "PLAYER", email: "late@example.com", expiresInDays: 7 })
        .expect(403);

      expect(res.body.message).toBe(
        "Saltmere has no free player places. Revoke an invite or remove someone first.",
      );
    });

    it("refuses a GM invite on the Pro plan once Team is on sale", async () => {
      process.env.STRIPE_PRICE_TEAM_MONTHLY = "price_team_month";
      process.env.STRIPE_PRICE_TEAM_YEARLY = "price_team_year";
      process.env.BILLING_ENABLED = "true";
      await prisma.subscription.create({
        data: { userId: owner.userId, plan: "PRO", status: "ACTIVE" },
      });

      const res = await as(owner, "post", members("/invites"))
        .send({ role: "AUTHOR", email: "priya@example.com", expiresInDays: 7 })
        .expect(403);

      expect(res.body.message).toBe(
        "GMs need the Team plan. The world's owner can change the plan on their account page.",
      );
    });

    it("lets an admin GM invite players but not GMs", async () => {
      const ravi = await join("AUTHOR", "Ravi");

      await invite(ravi, { role: "PLAYER" });
      const res = await as(ravi, "post", members("/invites"))
        .send({ role: "AUTHOR", email: "priya@example.com", expiresInDays: 7 })
        .expect(403);

      expect(res.body.message).toBe("Only the world's owner can invite GMs.");
    });

    it("stops a revoked link from working", async () => {
      const token = await invite(owner);
      const { id } = await prisma.worldInvite.findFirstOrThrow({
        where: { projectId },
      });

      await as(owner, "delete", members(`/invites/${id}`)).expect(204);

      const preview = await request(app.getHttpServer())
        .get(`/v1/invites/${token}`)
        .expect(200);
      expect(preview.body.state).toBe("revoked");
    });
  });

  describe("roles and admin rights", () => {
    it("lets the owner make a player a GM, keeping their characters", async () => {
      await giveComplimentaryTeam(2);
      const mira = await join("PLAYER", "Mira", { characterId: kaelId });

      const res = await as(owner, "patch", members(`/${mira.memberId}`))
        .send({ role: "AUTHOR" })
        .expect(200);

      expect(res.body).toMatchObject({
        role: "AUTHOR",
        isAdmin: true,
        characters: [{ id: kaelId, slug: "kael", name: "Kael" }],
      });
    });

    it("refuses to make a player a GM with no free seat", async () => {
      const mira = await join("PLAYER", "Mira");
      process.env.BILLING_ENABLED = "true";
      await giveTeamSeats(1);

      const res = await as(owner, "patch", members(`/${mira.memberId}`))
        .send({ role: "AUTHOR" })
        .expect(403);

      expect(res.body.message).toBe(
        "The plan has no GM seats beyond the owner's. The world's owner can add a seat on the Members page.",
      );
      expect((await membership(mira.userId))?.role).toBe("PLAYER");
    });

    it("lets the owner turn a GM's admin rights off", async () => {
      const ravi = await join("AUTHOR", "Ravi");

      await as(owner, "patch", members(`/${ravi.memberId}`))
        .send({ isAdmin: false })
        .expect(200);

      expect((await membership(ravi.userId))?.isAdmin).toBe(false);
    });

    it("refuses an admin GM who tries to change another member's role or rights", async () => {
      const ravi = await join("AUTHOR", "Ravi");
      const priya = await join("AUTHOR", "Priya");
      const mira = await join("PLAYER", "Mira");

      await as(ravi, "patch", members(`/${priya.memberId}`))
        .send({ isAdmin: false })
        .expect(403);
      await as(ravi, "patch", members(`/${mira.memberId}`))
        .send({ role: "AUTHOR" })
        .expect(403);

      expect(await membership(priya.userId)).toEqual({
        role: "AUTHOR",
        status: "ACTIVE",
        isAdmin: true,
      });
      expect((await membership(mira.userId))?.role).toBe("PLAYER");
    });

    it("refuses an admin GM who tries to remove another admin GM", async () => {
      const ravi = await join("AUTHOR", "Ravi");
      const priya = await join("AUTHOR", "Priya");

      const res = await as(
        ravi,
        "delete",
        members(`/${priya.memberId}`),
      ).expect(403);

      expect(res.body.message).toBe("Only the world's owner can remove a GM.");
      expect((await membership(priya.userId))?.status).toBe("ACTIVE");
    });

    it("lets an admin GM remove a player, whose characters stay unassigned", async () => {
      const ravi = await join("AUTHOR", "Ravi");
      const mira = await join("PLAYER", "Mira", { characterId: kaelId });

      await as(ravi, "delete", members(`/${mira.memberId}`)).expect(204);

      expect((await membership(mira.userId))?.status).toBe("REMOVED");
      expect(
        await prisma.entity.findUniqueOrThrow({
          where: { id: kaelId },
          select: { name: true },
        }),
      ).toEqual({ name: "Kael" });
      expect(await prisma.characterAssignment.count()).toBe(0);
    });

    it("refuses a GM without admin rights who tries to invite or remove", async () => {
      const priya = await join("AUTHOR", "Priya", { isAdmin: false });
      const mira = await join("PLAYER", "Mira");

      await as(priya, "post", members("/invites"))
        .send({ role: "PLAYER", expiresInDays: 7 })
        .expect(403);
      await as(priya, "delete", members(`/${mira.memberId}`)).expect(403);

      expect((await membership(mira.userId))?.status).toBe("ACTIVE");
    });
  });

  describe("leaving a world", () => {
    it("takes away the member's access, characters, and credentials, and lets a new invite bring them back", async () => {
      const mira = await join("PLAYER", "Mira", { characterId: kaelId });
      await as(owner, "patch", members(`/${mira.memberId}/abilities`))
        .send({ connectAi: true })
        .expect(200);
      const { key } = await module
        .get(ApiKeysService)
        .create(projectId, mira.userId, { name: "mira" });
      const withKey = () =>
        request(app.getHttpServer())
          .get(`/v1/projects/${slug}/entities`)
          .set("Authorization", `Bearer ${key}`);
      await withKey().expect(200);

      await as(mira, "delete", members("/me")).expect(204);

      expect((await membership(mira.userId))?.status).toBe("REMOVED");
      expect(await prisma.characterAssignment.count()).toBe(0);
      await as(mira, "get", members("/me")).expect(404);
      await withKey().expect(401);
      expect((await as(mira, "get", "/v1/memberships")).body).toEqual([]);

      const token = await invite(owner, { for: mira });
      await as(mira, "post", `/v1/invites/${token}/accept`).expect(201);
      expect((await membership(mira.userId))?.status).toBe("ACTIVE");
    });

    describe("and coming back", () => {
      const RESOURCE = "http://localhost:3021/v1/mcp";
      type Credentials = Awaited<ReturnType<typeof credentialsOf>>;

      /** An API key, a connected AI app, and an app's unused sign-in code. */
      async function credentialsOf(
        person: Session,
        world: { id: string; slug: string },
      ) {
        const { key } = await module
          .get(ApiKeysService)
          .create(world.id, person.userId, { name: "key" });
        const client = await prisma.oAuthClient.create({
          data: {
            clientId: `app-${randomUUID()}`,
            redirectUris: ["https://app.example/callback"],
          },
        });
        const connections = module.get(ConnectionsService);
        const connection = await connections.create({
          clientId: client.id,
          userId: person.userId,
          projectId: world.id,
          permissions: "READ_ONLY",
          resource: RESOURCE,
        });
        const { accessToken } = await connections.issueTokens(connection.id);
        const code = await prisma.oAuthAuthorizationCode.create({
          data: {
            codeHash: randomUUID(),
            clientId: client.id,
            userId: person.userId,
            projectId: world.id,
            permissions: "READ_ONLY",
            redirectUri: "https://app.example/callback",
            codeChallenge: "challenge",
            resource: RESOURCE,
            expiresAt: new Date(Date.now() + 60_000),
          },
        });
        return { key, accessToken, codeId: code.id, slug: world.slug };
      }

      async function working({ key, accessToken, codeId, slug }: Credentials) {
        const byKey = await request(app.getHttpServer())
          .get(`/v1/projects/${slug}/entities`)
          .set("Authorization", `Bearer ${key}`);
        return {
          key: byKey.status === 200,
          connection:
            (await module
              .get(ConnectionsService)
              .resolveAccessToken(accessToken)) !== null,
          code:
            (await prisma.oAuthAuthorizationCode.count({
              where: { id: codeId },
            })) === 1,
        };
      }

      const ALL = { key: true, connection: true, code: true };
      const NONE = { key: false, connection: false, code: false };

      async function rejoin(person: Session) {
        const token = await invite(owner, { for: person });
        await as(person, "post", `/v1/invites/${token}/accept`).expect(201);
        return prisma.worldMember.findUniqueOrThrow({
          where: { projectId_userId: { projectId, userId: person.userId } },
          select: { canComment: true, canPartyNotes: true, canConnectAi: true },
        });
      }
      const DEFAULTS = {
        canComment: true,
        canPartyNotes: true,
        canConnectAi: false,
      };

      it.each(["removed", "left"])(
        "starts a player who was %s with the default switches and none of their old keys or AI apps",
        async (how) => {
          const mira = await join("PLAYER", "Mira");
          const ravi = await join("PLAYER", "Ravi");
          await prisma.worldMember.updateMany({
            data: {
              canConnectAi: true,
              canComment: false,
              canPartyNotes: false,
            },
          });
          const elsewhere = await module
            .get(ProjectsService)
            .create(mira.userId, { name: "Own World" });
          const world = { id: projectId, slug };
          const ended = await credentialsOf(mira, world);
          const ownWorld = await credentialsOf(mira, elsewhere);
          const other = await credentialsOf(ravi, world);
          expect(await working(ended)).toEqual(ALL);

          await (
            how === "removed"
              ? as(owner, "delete", members(`/${mira.memberId}`))
              : as(mira, "delete", members("/me"))
          ).expect(204);

          expect(await working(ended)).toEqual(NONE);
          expect(await rejoin(mira)).toEqual(DEFAULTS);
          // Turned on again, the switch brings back nothing they had.
          await as(owner, "patch", members(`/${mira.memberId}/abilities`))
            .send({ connectAi: true })
            .expect(200);
          expect(await working(ended)).toEqual(NONE);
          expect(await working(ownWorld)).toEqual(ALL);
          expect(await working(other)).toEqual(ALL);
        },
      );

      it("ends what a player removed by an earlier release still had", async () => {
        const mira = await join("PLAYER", "Mira");
        const kept = await credentialsOf(mira, { id: projectId, slug });
        await prisma.worldMember.update({
          where: { id: mira.memberId },
          data: {
            status: "REMOVED",
            removedAt: new Date(),
            canConnectAi: true,
          },
        });

        expect(await rejoin(mira)).toEqual(DEFAULTS);
        await as(owner, "patch", members(`/${mira.memberId}/abilities`))
          .send({ connectAi: true })
          .expect(200);

        expect(await working(kept)).toEqual(NONE);
      });
    });

    it("frees the seat of a GM who leaves, whatever their rights", async () => {
      await giveComplimentaryTeam(2);
      const ravi = await signIn("Ravi");
      const token = await invite(owner, {
        role: "AUTHOR",
        isAdmin: false,
        for: ravi,
      });
      await as(ravi, "post", `/v1/invites/${token}/accept`).expect(201);
      const seats = async () =>
        (await as(owner, "get", members())).body.allowance.authorSeats;
      expect(await seats()).toEqual({ used: 1, total: 1 });

      await as(ravi, "delete", members("/me")).expect(204);

      expect(await seats()).toEqual({ used: 0, total: 1 });
    });

    it("refuses the owner and someone who isn't a member", async () => {
      const stranger = await signIn("Sol");

      const res = await as(owner, "delete", members("/me")).expect(403);
      await as(stranger, "delete", members("/me")).expect(404);

      expect(res.body.message).toBe("You own Saltmere, so you can't leave it.");
    });

    it("refuses a GM who views the world as a player, and removes nobody", async () => {
      const ravi = await join("AUTHOR", "Ravi");
      const mira = await join("PLAYER", "Mira");

      await as(ravi, "delete", members("/me"))
        .set("Loreum-View-As", mira.memberId)
        .expect(403);

      expect((await membership(ravi.userId))?.status).toBe("ACTIVE");
      expect((await membership(mira.userId))?.status).toBe("ACTIVE");
    });
  });

  describe("character assignment", () => {
    it("gives one character to two players who share it", async () => {
      const mira = await join("PLAYER", "Mira");
      const tom = await join("PLAYER", "Tom");

      for (const player of [mira, tom]) {
        await as(owner, "put", members(`/${player.memberId}/characters`))
          .send({ entityIds: [kaelId] })
          .expect(200);
      }

      const list = await as(owner, "get", members()).expect(200);
      const players = list.body.members
        .filter((m: { role: string }) => m.role === "PLAYER")
        .map((m: { name: string; characters: { name: string }[] }) => [
          m.name,
          m.characters.map((c) => c.name),
        ]);
      expect(players).toEqual([
        ["Mira", ["Kael"]],
        ["Tom", ["Kael"]],
      ]);
    });

    it("replaces a player's characters, so a character can move to someone else", async () => {
      const mira = await join("PLAYER", "Mira", { characterId: kaelId });
      const tom = await join("PLAYER", "Tom");

      await as(owner, "put", members(`/${mira.memberId}/characters`))
        .send({ entityIds: [] })
        .expect(200);
      const res = await as(owner, "put", members(`/${tom.memberId}/characters`))
        .send({ entityIds: [kaelId] })
        .expect(200);

      expect(res.body.characters).toEqual([
        { id: kaelId, slug: "kael", name: "Kael" },
      ]);
      expect(
        await prisma.characterAssignment.findMany({
          select: { memberId: true, entityId: true },
        }),
      ).toEqual([{ memberId: tom.memberId, entityId: kaelId }]);
    });

    it("refuses something that is not a character of this world", async () => {
      const mira = await join("PLAYER", "Mira");
      const place = await as(owner, "post", `/v1/projects/${slug}/entities`)
        .send({ type: "LOCATION", name: "Saltmere Docks" })
        .expect(201);

      const res = await as(
        owner,
        "put",
        members(`/${mira.memberId}/characters`),
      )
        .send({ entityIds: [place.body.id] })
        .expect(400);

      expect(res.body.message).toBe(
        `Not a character in this world: ${place.body.id}`,
      );
    });
  });

  describe("access for each role", () => {
    const world = (path = "") => `/v1/projects/${slug}${path}`;

    it("lets a GM without admin rights edit the world but not its settings", async () => {
      const priya = await join("AUTHOR", "Priya", { isAdmin: false });

      await as(priya, "get", world("/entities")).expect(200);
      await as(priya, "post", world("/lore"))
        .send({ title: "The Feast", content: "Wine." })
        .expect(201);
      await as(priya, "put", world("/timeline-config"))
        .send({ timelineMode: "standard" })
        .expect(200);
      await as(priya, "patch", world()).send({ name: "Taken" }).expect(403);
      await as(priya, "get", world("/export")).expect(403);
      await as(priya, "delete", world()).expect(403);
    });

    it("lets a GM with admin rights change settings and export, but not delete the world", async () => {
      const ravi = await join("AUTHOR", "Ravi");

      await as(ravi, "patch", world())
        .send({ visibility: "UNLISTED" })
        .expect(200);
      await as(ravi, "get", world("/export")).expect(200);
      await as(ravi, "delete", world()).expect(403);
    });

    it("lets a player read the world and change only their own character", async () => {
      const mira = await join("PLAYER", "Mira", { characterId: kaelId });

      await as(mira, "get", world()).expect(200);
      await as(mira, "get", world("/entities")).expect(200);
      await as(mira, "patch", world("/entities/kael"))
        .send({ summary: "Changed" })
        .expect(200);
      await as(mira, "post", world("/lore"))
        .send({ title: "Feast", content: "Wine." })
        .expect(403);
      const me = await as(mira, "get", members("/me")).expect(200);

      expect(me.body).toEqual({
        world: {
          slug,
          name: "Saltmere",
          description: null,
          kind: "TABLETOP",
          theme: "loreum",
          ownerName: "Dana",
        },
        role: "PLAYER",
        isAdmin: false,
        status: "ACTIVE",
        characters: [{ id: kaelId, slug: "kael", name: "Kael" }],
        viewingAs: null,
        abilities: { comment: true, partyNotes: true, connectAi: false },
      });
    });

    it("gives a removed member the 404 a stranger gets", async () => {
      const ravi = await join("AUTHOR", "Ravi");
      await as(owner, "delete", members(`/${ravi.memberId}`)).expect(204);

      await as(ravi, "get", world("/entities")).expect(404);
      await as(ravi, "get", members("/me")).expect(404);
    });

    it("lists shared worlds for the member", async () => {
      const ravi = await join("AUTHOR", "Ravi");

      const res = await as(ravi, "get", "/v1/memberships").expect(200);

      expect(res.body).toEqual([
        {
          id: projectId,
          slug,
          name: "Saltmere",
          description: null,
          kind: "TABLETOP",
          theme: "loreum",
          ownerName: "Dana",
          role: "AUTHOR",
          isAdmin: true,
          status: "ACTIVE",
          worldReadOnly: false,
        },
      ]);
    });

    it("marks a shared world that its owner's plan made read-only", async () => {
      const ravi = await join("AUTHOR", "Ravi");
      await prisma.project.update({
        where: { id: projectId },
        data: { readOnlySince: new Date() },
      });
      const shared = async () =>
        (await as(ravi, "get", "/v1/memberships").expect(200)).body[0]
          .worldReadOnly;

      expect(await shared()).toBe(false);
      process.env.BILLING_ENABLED = "true";
      expect(await shared()).toBe(true);
    });

    it("shows a GM only their own API keys, and the owner every key", async () => {
      const ravi = await join("AUTHOR", "Ravi");
      const keys = module.get(ApiKeysService);
      await keys.create(projectId, owner.userId, { name: "Dana's key" });
      await keys.create(projectId, ravi.userId, { name: "Ravi's key" });

      const mine = await as(ravi, "get", world("/api-keys")).expect(200);
      const all = await as(owner, "get", world("/api-keys")).expect(200);

      expect(mine.body.map((k: { name: string }) => k.name)).toEqual([
        "Ravi's key",
      ]);
      expect(all.body.map((k: { name: string }) => k.name).sort()).toEqual([
        "Dana's key",
        "Ravi's key",
      ]);
    });

    it("treats members as strangers and hides the members routes while collaboration is off", async () => {
      const ravi = await join("AUTHOR", "Ravi");
      process.env.COLLABORATION_ENABLED = "false";

      await as(ravi, "get", world("/entities")).expect(404);
      await as(owner, "get", members()).expect(404);
      await as(owner, "get", world("/entities")).expect(200);
    });
  });

  describe("undoing changes to the world's settings", () => {
    const world = (path = "") => `/v1/projects/${slug}${path}`;

    async function lastProjectEntry() {
      const entry = await prisma.ledgerEntry.findFirstOrThrow({
        where: { projectId, targetModel: "Project", operation: "UPDATE" },
        orderBy: { sequence: "desc" },
        select: { id: true },
      });
      return entry.id;
    }

    async function visibility() {
      return (
        await prisma.project.findUniqueOrThrow({
          where: { id: projectId },
          select: { visibility: true },
        })
      ).visibility;
    }

    it("refuses a GM without admin rights who undoes the owner's visibility change", async () => {
      const priya = await join("AUTHOR", "Priya", { isAdmin: false });
      await as(owner, "patch", world())
        .send({ visibility: "PUBLIC" })
        .expect(200);

      const res = await as(
        priya,
        "post",
        world(`/history/${await lastProjectEntry()}/undo`),
      ).expect(403);

      expect(res.body.message).toBe(
        "Undoing this change to the world's settings needs admin rights.",
      );
      expect(await visibility()).toBe("PUBLIC");
    });

    it("refuses a GM without admin rights who undoes a rename", async () => {
      const priya = await join("AUTHOR", "Priya", { isAdmin: false });
      await as(owner, "patch", world())
        .send({ name: "Saltmere Reach" })
        .expect(200);
      slug = "saltmere-reach";

      await as(
        priya,
        "post",
        world(`/history/${await lastProjectEntry()}/undo`),
      ).expect(403);

      expect(
        await prisma.project.findUniqueOrThrow({
          where: { id: projectId },
          select: { name: true, slug: true },
        }),
      ).toEqual({ name: "Saltmere Reach", slug: "saltmere-reach" });
    });

    it("refuses the same undo over MCP", async () => {
      const priya = await join("AUTHOR", "Priya", { isAdmin: false });
      await as(owner, "patch", world())
        .send({ visibility: "PUBLIC" })
        .expect(200);
      const { key } = await module
        .get(ApiKeysService)
        .create(projectId, priya.userId, { name: "priya" });
      const client = new TestMcpClient(app, `/v1/mcp/${slug}`, key);

      const res = await client.run("undo_change", {
        entryId: await lastProjectEntry(),
      });

      expect(res.ok).toBe(false);
      expect(res.text).toContain(
        "Undoing this change to the world's settings needs admin rights.",
      );
      expect(await visibility()).toBe("PUBLIC");
    });

    it("lets a GM without admin rights undo a calendar change", async () => {
      const priya = await join("AUTHOR", "Priya", { isAdmin: false });
      await as(owner, "put", world("/timeline-config"))
        .send({ timelineMode: "custom", timelineLabelPrefix: "Year " })
        .expect(200);

      await as(
        priya,
        "post",
        world(`/history/${await lastProjectEntry()}/undo`),
      ).expect(200);

      expect(
        await prisma.project.findUniqueOrThrow({
          where: { id: projectId },
          select: { timelineMode: true },
        }),
      ).toEqual({ timelineMode: "standard" });
    });

    it("lets a GM with admin rights undo the owner's visibility change", async () => {
      const ravi = await join("AUTHOR", "Ravi");
      await as(owner, "patch", world())
        .send({ visibility: "PUBLIC" })
        .expect(200);

      await as(
        ravi,
        "post",
        world(`/history/${await lastProjectEntry()}/undo`),
      ).expect(200);

      expect(await visibility()).toBe("PRIVATE");
    });
  });

  describe("seats and places", () => {
    it("lets a GM who already has a seat join another of the owner's worlds when every seat is taken", async () => {
      process.env.BILLING_ENABLED = "true";
      await giveTeamSeats(2);
      const ravi = await join("AUTHOR", "Ravi");
      const second = await module
        .get(ProjectsService)
        .create(owner.userId, { name: "Second Sea", kind: "TABLETOP" });

      const link = await as(
        owner,
        "post",
        `/v1/projects/${second.slug}/members/invites`,
      )
        .send({ role: "AUTHOR", email: ravi.email, expiresInDays: 7 })
        .expect(201);
      const token = new URL(link.body.url).pathname.split("/").pop()!;
      await as(ravi, "post", `/v1/invites/${token}/accept`).expect(201);

      expect(
        await prisma.worldMember.count({
          where: { userId: ravi.userId, role: "AUTHOR", status: "ACTIVE" },
        }),
      ).toBe(2);
    });

    it("refuses to invite a new GM while every seat is taken", async () => {
      process.env.BILLING_ENABLED = "true";
      await giveTeamSeats(2);
      await join("AUTHOR", "Ravi");

      const res = await as(owner, "post", members("/invites"))
        .send({ role: "AUTHOR", email: "priya@example.com", expiresInDays: 7 })
        .expect(403);

      expect(res.body.message).toBe(
        "The plan's one GM seat is in use. The world's owner can add a seat on the Members page.",
      );
      expect(await prisma.worldInvite.count()).toBe(0);
    });

    it("refuses to make a GM a player when unused links hold the free places", async () => {
      await join("PLAYER", "Mira");
      const ravi = await join("AUTHOR", "Ravi");
      process.env.BILLING_ENABLED = "true";
      await countAgainstPlan();
      await invite(owner);
      await invite(owner);

      const res = await as(owner, "patch", members(`/${ravi.memberId}`))
        .send({ role: "PLAYER" })
        .expect(403);

      expect(res.body.message).toBe(
        "Saltmere has no free player places. Revoke an unused invite or remove someone first.",
      );
      expect((await membership(ravi.userId))?.role).toBe("AUTHOR");
    });

    it("stores no admin rights for a player who joins or is made a player", async () => {
      const mira = await join("PLAYER", "Mira");
      const ravi = await join("AUTHOR", "Ravi");

      await as(owner, "patch", members(`/${ravi.memberId}`))
        .send({ role: "PLAYER" })
        .expect(200);

      expect((await membership(mira.userId))?.isAdmin).toBe(false);
      expect((await membership(ravi.userId))?.isAdmin).toBe(false);
    });

    it("admits exactly one of two people accepting the last place at once", async () => {
      await join("PLAYER", "Mira");
      await join("PLAYER", "Tom");
      const [jo, sam] = [await signIn("Jo"), await signIn("Sam")];
      const first = await invite(owner, { for: jo });
      const second = await invite(owner, { for: sam });
      process.env.BILLING_ENABLED = "true";
      await countAgainstPlan();

      const results = await Promise.all([
        as(jo, "post", `/v1/invites/${first}/accept`),
        as(sam, "post", `/v1/invites/${second}/accept`),
      ]);

      expect(results.map((r) => r.status).sort()).toEqual([201, 403]);
      expect(
        await prisma.worldMember.count({
          where: { projectId, role: "PLAYER", status: "ACTIVE" },
        }),
      ).toBe(3);
    });

    it("makes only one of two invites that would each take the last place", async () => {
      process.env.BILLING_ENABLED = "true";
      await invite(owner);
      await invite(owner);

      const results = await Promise.all(
        ["jo@example.com", "sam@example.com"].map((email) =>
          as(owner, "post", members("/invites")).send({
            role: "PLAYER",
            email,
            expiresInDays: 7,
          }),
        ),
      );

      expect(results.map((r) => r.status).sort()).toEqual([201, 403]);
      expect(await prisma.worldInvite.count({ where: { projectId } })).toBe(3);
    });

    it("leaves no characters on a player removed while their characters change", async () => {
      for (let round = 0; round < 8; round++) {
        const player = await join("PLAYER", `Racer${round}`);
        await Promise.all([
          as(owner, "delete", members(`/${player.memberId}`)),
          as(owner, "put", members(`/${player.memberId}/characters`)).send({
            entityIds: [kaelId],
          }),
        ]);
      }

      expect(
        await prisma.characterAssignment.count({
          where: { member: { status: "REMOVED" } },
        }),
      ).toBe(0);
    }, 60_000);
  });

  describe("history", () => {
    it("names the person behind each change, made in the app or with their API key", async () => {
      // REST requests with an API key act as the key's creator, like the app.
      const ravi = await join("AUTHOR", "Ravi");
      const { key } = await module
        .get(ApiKeysService)
        .create(projectId, ravi.userId, { name: "Ravi's script" });
      await as(ravi, "post", `/v1/projects/${slug}/entities`)
        .send({ type: "CHARACTER", name: "Orrin" })
        .expect(201);
      await request(app.getHttpServer())
        .post(`/v1/projects/${slug}/entities`)
        .set("Authorization", `Bearer ${key}`)
        .send({ type: "CHARACTER", name: "Ilsa" })
        .expect(201);

      const res = await as(owner, "get", `/v1/projects/${slug}/history`).expect(
        200,
      );

      const raviPerson = { id: ravi.userId, name: "Ravi" };
      expect(
        res.body.entries.map(
          (e: {
            record: { name: string };
            actorType: string;
            person: unknown;
          }) => [e.record.name, e.actorType, e.person],
        ),
      ).toEqual([
        ["Ilsa", "user", raviPerson],
        ["Orrin", "user", raviPerson],
        ["Kael", "user", { id: owner.userId, name: "Dana" }],
      ]);
    });
  });

  describe("connecting an AI app", () => {
    const CALLBACK = "https://claude.ai/api/mcp/auth_callback";

    async function registerClient(): Promise<string> {
      const res = await request(app.getHttpServer())
        .post("/v1/oauth/register")
        .send({ client_name: "Claude", redirect_uris: [CALLBACK] })
        .expect(201);
      return res.body.client_id as string;
    }

    function authorizeRequest(clientId: string) {
      return {
        response_type: "code",
        client_id: clientId,
        redirect_uri: CALLBACK,
        code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
        code_challenge_method: "S256",
      };
    }

    it("offers the worlds the person owns and those where their role can connect an AI app", async () => {
      const ravi = await join("AUTHOR", "Ravi");
      const projects = module.get(ProjectsService);
      const notes = await projects.create(ravi.userId, {
        name: "Ravi's Notes",
      });
      const harrow = await projects.create(owner.userId, { name: "Harrow" });
      await prisma.worldMember.create({
        data: { projectId: harrow.id, userId: ravi.userId, role: "PLAYER" },
      });
      const clientId = await registerClient();

      const res = await as(ravi, "get", "/v1/oauth/consent")
        .query(authorizeRequest(clientId))
        .expect(200);

      expect(res.body.projects).toEqual([
        { slug: notes.slug, name: "Ravi's Notes", ownerName: null },
        { slug, name: "Saltmere", ownerName: "Dana" },
      ]);
    });

    it("logs a refused consent as a refusal, not an unexpected error", async () => {
      const mira = await join("PLAYER", "Mira");
      const clientId = await registerClient();
      const errors = vi.spyOn(Logger.prototype, "error");
      const warnings = vi.spyOn(Logger.prototype, "warn");

      await as(mira, "post", "/v1/oauth/consent")
        .send({
          ...authorizeRequest(clientId),
          decision: "allow",
          projectSlug: slug,
        })
        .expect(403);

      expect(errors).not.toHaveBeenCalled();
      expect(warnings.mock.calls.map(([message]) => message)).toContainEqual(
        expect.stringMatching(
          /^consent user=\S+ decision=allow client=\S+ -> 403 refused: AI apps are off for you in this world\. Ask the world's admins to turn on AI apps for you\.$/,
        ),
      );
      errors.mockRestore();
      warnings.mockRestore();
    });

    it("grants a GM's connection to a shared world and refuses a player whose AI apps are off", async () => {
      const ravi = await join("AUTHOR", "Ravi");
      const mira = await join("PLAYER", "Mira");
      const clientId = await registerClient();
      const allow = (session: Session) =>
        as(session, "post", "/v1/oauth/consent").send({
          ...authorizeRequest(clientId),
          decision: "allow",
          projectSlug: slug,
        });

      const granted = await allow(ravi).expect(200);
      const refused = await allow(mira).expect(403);

      expect(new URL(granted.body.redirect).searchParams.get("code")).toMatch(
        /\S/,
      );
      expect(refused.body.message).toBe(
        "AI apps are off for you in this world. Ask the world's admins to turn on AI apps for you.",
      );
    });
  });

  describe("credentials of members who lose access", () => {
    const PNG = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFElEQVR4nGM8ISfHAAZMEIqBgQEAEy4BCM4gtFgAAAAASUVORK5CYII=",
      "base64",
    );

    async function privateImage(): Promise<string> {
      const res = await as(owner, "post", `/v1/projects/${slug}/images`)
        .attach("file", PNG, { filename: "map.png", contentType: "image/png" })
        .expect(201);
      return res.body.id as string;
    }

    async function oauthToken(userId: string): Promise<string> {
      const connections = module.get(ConnectionsService);
      const client = await prisma.oAuthClient.create({
        data: { clientId: `client-${randomUUID()}`, name: "Assistant" },
      });
      const connection = await connections.create({
        clientId: client.id,
        userId,
        projectId,
        permissions: "READ_WRITE",
        resource: module.get(AppConfig).mcp.resourceUrl(slug),
      });
      return (await connections.issueTokens(connection.id)).accessToken;
    }

    it("refuses a demoted GM's API key and AI connection on REST, MCP, and images", async () => {
      const ravi = await join("AUTHOR", "Ravi");
      const imageId = await privateImage();
      const { key } = await module
        .get(ApiKeysService)
        .create(projectId, ravi.userId, { name: "ravi" });
      const accessToken = await oauthToken(ravi.userId);
      const withKey = (path: string) =>
        request(app.getHttpServer())
          .get(path)
          .set("Authorization", `Bearer ${key}`);
      // While Ravi is a GM, both work.
      await withKey(`/v1/projects/${slug}/entities`).expect(200);
      await withKey(`/v1/images/${imageId}`).expect(200);

      await as(owner, "patch", members(`/${ravi.memberId}`))
        .send({ role: "PLAYER" })
        .expect(200);

      // A player whose AI connections ability is off has no credentials.
      await withKey(`/v1/projects/${slug}/entities`).expect(404);
      await withKey(`/v1/images/${imageId}`).expect(404);
      for (const token of [key, accessToken]) {
        const { status } = await new TestMcpClient(
          app,
          `/v1/mcp/${slug}`,
          token,
        ).rpc("tools/call", { name: "get_project", arguments: {} });
        expect(status).toBe(401);
      }
    });

    it("refuses a player a private world's image and serves it to a GM", async () => {
      const mira = await join("PLAYER", "Mira");
      const ravi = await join("AUTHOR", "Ravi");
      const imageId = await privateImage();

      await as(mira, "get", `/v1/images/${imageId}`).expect(404);
      await as(ravi, "get", `/v1/images/${imageId}`).expect(200);
    });

    it("stops a player's API key and AI connection at once when an admin turns AI apps off", async () => {
      const mira = await join("PLAYER", "Mira");
      await as(owner, "patch", members(`/${mira.memberId}/abilities`))
        .send({ connectAi: true })
        .expect(200);
      const key = await as(mira, "post", `/v1/projects/${slug}/api-keys`)
        .send({ name: "mira" })
        .expect(201);
      const accessToken = await oauthToken(mira.userId);
      const callWith = (token: string) =>
        new TestMcpClient(app, `/v1/mcp/${slug}`, token).rpc("tools/call", {
          name: "get_project",
          arguments: {},
        });
      // While the switch is on, both work.
      for (const token of [key.body.key, accessToken]) {
        expect((await callWith(token)).status).toBe(200);
      }

      await as(owner, "patch", members(`/${mira.memberId}/abilities`))
        .send({ connectAi: false })
        .expect(200);

      for (const token of [key.body.key, accessToken]) {
        expect((await callWith(token)).status).toBe(401);
      }
      await request(app.getHttpServer())
        .get(`/v1/projects/${slug}/entities`)
        .set("Authorization", `Bearer ${key.body.key}`)
        .expect(404);
    });
  });

  describe("a player's AI apps switch", () => {
    it("is off when a player joins, and an admin turns it on for that player", async () => {
      const mira = await join("PLAYER", "Mira");
      const before = await as(mira, "get", members("/me")).expect(200);

      const saved = await as(
        owner,
        "patch",
        members(`/${mira.memberId}/abilities`),
      )
        .send({ connectAi: true })
        .expect(200);

      expect(before.body.abilities).toEqual({
        comment: true,
        partyNotes: true,
        connectAi: false,
      });
      expect(saved.body.abilities).toEqual({
        comment: true,
        partyNotes: true,
        connectAi: true,
      });
      const listed = await as(owner, "get", members()).expect(200);
      expect(
        listed.body.members.find(
          (m: { id: string | null }) => m.id === mira.memberId,
        ).abilities,
      ).toEqual({ comment: true, partyNotes: true, connectAi: true });
      const after = await as(mira, "get", members("/me")).expect(200);
      expect(after.body.abilities.connectAi).toBe(true);
    });

    it("can't be switched by a GM without admin rights or by a player", async () => {
      const mira = await join("PLAYER", "Mira");
      const tom = await join("PLAYER", "Tom");
      const ravi = await join("AUTHOR", "Ravi", { isAdmin: false });

      for (const session of [ravi, tom, mira]) {
        await as(session, "patch", members(`/${mira.memberId}/abilities`))
          .send({ connectAi: true })
          .expect(403);
      }
      expect(
        (
          await prisma.worldMember.findUniqueOrThrow({
            where: { id: mira.memberId },
          })
        ).canConnectAi,
      ).toBe(false);
    });

    it("lets a player make an API key and use it over MCP only while it is on", async () => {
      const mira = await join("PLAYER", "Mira");
      const tom = await join("PLAYER", "Tom");
      await as(owner, "patch", members(`/${mira.memberId}/abilities`))
        .send({ connectAi: true })
        .expect(200);

      const key = await as(mira, "post", `/v1/projects/${slug}/api-keys`)
        .send({ name: "mira" })
        .expect(201);
      const refused = await as(tom, "post", `/v1/projects/${slug}/api-keys`)
        .send({ name: "tom" })
        .expect(403);

      const client = new TestMcpClient(app, `/v1/mcp/${slug}`, key.body.key);
      expect(await client.listTools()).toContain("get_project");
      expect(refused.body.message).toBe(
        "Your role in this world can't connect AI tools; ask the world's admins to turn on AI apps for you",
      );
      // A key made for a player with the switch off doesn't connect either.
      const { key: tomKey } = await module
        .get(ApiKeysService)
        .create(projectId, tom.userId, { name: "tom" });
      const { status } = await new TestMcpClient(
        app,
        `/v1/mcp/${slug}`,
        tomKey,
      ).rpc("tools/list");
      expect(status).toBe(401);
    });
  });
});
