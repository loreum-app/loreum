import type { WorldDigests } from "../notifications/world-digests";
import type { CurrentInviteEmails } from "../members/invite-email";
import { INestApplication, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Job } from "bullmq";
import nodemailer from "nodemailer";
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
import { AppConfig } from "../config/app.config";
import { unsubscribeToken } from "../notifications/unsubscribe-token";
import { MetricsService } from "../observability/metrics.service";
import { PrismaService } from "../prisma/prisma.service";
import { NotificationProcessor } from "../queue/processors/notification.processor";
import { LADDER_JOB_OPTIONS } from "../queue/retry-ladder";
import { cleanDatabase, createTestApp } from "../test/helpers";
import {
  OPS_ALERT_DAILY_CAP,
  OutboundMail,
  senderFor,
  OutgoingMessage,
} from "./outbound-mail";

const ENV = {
  SMTP_HOST: "smtp.mx.cloudflare.net",
  SMTP_USER: "api_token",
  SMTP_PASSWORD: "cf-test-token",
  MAIL_FROM: "Loreum <alerts@example.test>",
  ALERT_EMAIL_TO: "ops@example.test",
};

const alert: OutgoingMessage = {
  kind: "OPS_ALERT",
  periodKey: null,
  to: ["ops@example.test"],
  subject: "Loreum alert: redis unreachable",
  text: "Redis has been unreachable for 30 seconds.",
};

/** An error as nodemailer reports a refused or failed SMTP exchange. */
function smtpFailure(code: string, responseCode?: number) {
  return Object.assign(new Error(`${code} from the server`), {
    code,
    ...(responseCode && { responseCode }),
  });
}

describe("OutboundMail (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await prisma.outboundEmail.deleteMany();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const mailWith = (
    env: Record<string, string>,
    metrics: MetricsService = new MetricsService(),
  ) => new OutboundMail(prisma, new AppConfig(new ConfigService(env)), metrics);

  /**
   * Stands in for the SMTP server: each send takes the next answer, a
   * message info or a thrown error, and the last answer repeats.
   */
  function smtpAnswers(...answers: ({ messageId: string } | Error)[]) {
    let next = 0;
    const sendMail = vi.fn(async () => {
      const answer = answers[Math.min(next++, answers.length - 1)]!;
      if (answer instanceof Error) throw answer;
      return { ...answer, accepted: ["ops@example.test"], rejected: [] };
    });
    const createTransport = vi
      .spyOn(nodemailer, "createTransport")
      .mockReturnValue({ sendMail } as unknown as ReturnType<
        typeof nodemailer.createTransport
      >);
    return { sendMail, createTransport };
  }

  async function recorded() {
    return prisma.outboundEmail.findMany({
      select: {
        kind: true,
        recipientCount: true,
        subject: true,
        status: true,
        idempotencyKey: true,
        attempts: true,
        providerMessageId: true,
        error: true,
      },
      orderBy: { createdAt: "asc" },
    });
  }

  it("offers a mail client one-click unsubscribing on an email that has a link for it", async () => {
    const { sendMail } = smtpAnswers({ messageId: "<m1@example.test>" });

    await mailWith(ENV).send({
      ...alert,
      kind: "WORLD_DIGEST",
      listUnsubscribeUrl: "https://api.example.test/v1/unsubscribe/lrmu_a.b.c",
    });

    expect(sendMail.mock.calls).toEqual([
      [
        expect.objectContaining({
          headers: {
            "List-Unsubscribe":
              "<https://api.example.test/v1/unsubscribe/lrmu_a.b.c>",
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          },
        }),
      ],
    ]);
  });

  it("sends plain text over implicit TLS with the configured login, and records it without its body", async () => {
    const { sendMail, createTransport } = smtpAnswers({
      messageId: "<m1@example.test>",
    });

    const outcome = await mailWith(ENV).send(alert);

    expect(outcome).toEqual({
      status: "SENT",
      providerMessageId: "<m1@example.test>",
    });
    expect(createTransport.mock.calls).toEqual([
      [
        {
          host: "smtp.mx.cloudflare.net",
          port: 465,
          secure: true,
          requireTLS: false,
          auth: { user: "api_token", pass: "cf-test-token" },
          connectionTimeout: 10_000,
          greetingTimeout: 10_000,
          socketTimeout: 10_000,
        },
      ],
    ]);
    expect(sendMail.mock.calls).toEqual([
      [
        {
          from: "Loreum <alerts@example.test>",
          to: ["ops@example.test"],
          subject: "Loreum alert: redis unreachable",
          text: "Redis has been unreachable for 30 seconds.",
        },
      ],
    ]);
    expect(await recorded()).toEqual([
      {
        kind: "OPS_ALERT",
        recipientCount: 1,
        subject: "Loreum alert: redis unreachable",
        status: "SENT",
        idempotencyKey: null,
        attempts: 1,
        providerMessageId: "<m1@example.test>",
        error: null,
      },
    ]);
  });

  it("requires STARTTLS on a port other than 465", async () => {
    const { createTransport } = smtpAnswers({ messageId: "<m1@example.test>" });

    await mailWith({ ...ENV, SMTP_PORT: "587" }).send(alert);

    expect(createTransport.mock.calls[0]![0]).toMatchObject({
      port: 587,
      secure: false,
      requireTLS: true,
    });
  });

  it("logs instead of sending when SMTP_HOST is not set", async () => {
    const { sendMail } = smtpAnswers({ messageId: "<m1@example.test>" });

    const outcome = await mailWith({}).send(alert);

    expect(outcome).toEqual({ status: "LOGGED" });
    expect(sendMail).not.toHaveBeenCalled();
    expect(await prisma.outboundEmail.count()).toBe(0);
  });

  it("returns a refusal as FAILED with the reply and error codes only, and records it", async () => {
    smtpAnswers(smtpFailure("EAUTH", 535));

    const outcome = await mailWith(ENV).send(alert);

    expect(outcome).toEqual({
      status: "FAILED",
      error: "SMTP server answered 535 (EAUTH)",
    });
    expect(await recorded()).toEqual([
      expect.objectContaining({
        status: "FAILED",
        error: "SMTP server answered 535 (EAUTH)",
      }),
    ]);
  });

  it("keeps an unsubscribe link the server quotes out of the record and the log", async () => {
    const token = unsubscribeToken("test-secret", "user-1", "world-1");
    const link = `https://api.loreum.app/v1/unsubscribe/${token}`;
    smtpAnswers(
      Object.assign(new Error(`550 blocked URL ${link}`), {
        code: "EMESSAGE",
        responseCode: 550,
        response: `550 blocked URL ${link}`,
      }),
    );
    const warn = vi.spyOn(Logger.prototype, "warn");

    await mailWith(ENV).send({
      kind: "WORLD_DIGEST",
      periodKey: null,
      to: ["mira@example.test"],
      subject: "New in Saltmere on Loreum",
      text: `Turn off emails about this world: ${link}`,
      listUnsubscribeUrl: link,
    });

    const rows = await recorded();
    expect(rows).toEqual([
      expect.objectContaining({
        error: "SMTP server answered 550 (EMESSAGE)",
      }),
    ]);
    expect(JSON.stringify(rows)).not.toContain("lrmu_");
    expect(warn.mock.calls.map(([message]) => message)).toEqual([
      "WORLD_DIGEST email not sent: SMTP server answered 550 (EMESSAGE)",
    ]);
  });

  it("counts a failed send in the email failure metric", async () => {
    smtpAnswers(smtpFailure("ECONNECTION"));
    const metrics = new MetricsService();

    await mailWith(ENV, metrics).send(alert);

    const failures = await metrics.registry
      .getSingleMetric("loreum_outbound_email_failures_total")!
      .get();
    expect(failures.values).toEqual([
      { labels: { kind: "OPS_ALERT" }, value: 1 },
    ]);
  });

  it("holds operator alerts back past the daily cap", async () => {
    const { sendMail } = smtpAnswers({ messageId: "<m1@example.test>" });
    await prisma.outboundEmail.createMany({
      data: Array.from({ length: OPS_ALERT_DAILY_CAP }, () => ({
        kind: "OPS_ALERT",
        recipientCount: 1,
        subject: "earlier alert",
        status: "SENT",
      })),
    });

    const outcome = await mailWith(ENV).send(alert);

    expect(outcome).toEqual({ status: "OVER_BUDGET" });
    expect(sendMail).not.toHaveBeenCalled();
    expect(
      await prisma.outboundEmail.count({ where: { status: "OVER_BUDGET" } }),
    ).toBe(1);
  });

  it("sends at most one email per kind and period", async () => {
    const { sendMail } = smtpAnswers({ messageId: "<m1@example.test>" });
    const report = { ...alert, periodKey: "2026-12-14" };
    const mail = mailWith(ENV);

    await mail.send(report);
    const again = await mail.send(report);

    expect(again).toEqual({ status: "ALREADY_SENT" });
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(await prisma.outboundEmail.count()).toBe(1);
  });

  it("emails a digest of the alerts the cap held back, once the cap allows", async () => {
    const { sendMail } = smtpAnswers({ messageId: "<digest@example.test>" });
    await prisma.outboundEmail.createMany({
      data: [
        {
          kind: "OPS_ALERT",
          recipientCount: 1,
          subject: "Loreum alert: throttled by 203.0.113.9",
          status: "OVER_BUDGET",
          createdAt: new Date("2026-12-13T23:10:00Z"),
        },
        {
          kind: "OPS_ALERT",
          recipientCount: 1,
          subject: "Loreum alert: export by 203.0.113.9",
          status: "OVER_BUDGET",
          createdAt: new Date("2026-12-13T23:40:00Z"),
        },
      ],
    });

    const listed = await mailWith(ENV).sendDigest(["ops@example.test"]);

    expect(listed).toBe(2);
    expect(sendMail.mock.calls).toEqual([
      [
        {
          from: "Loreum <alerts@example.test>",
          to: ["ops@example.test"],
          subject: "Loreum alerts: 2 held back by the daily limit",
          text: `These alerts were not emailed because the day's limit of ${OPS_ALERT_DAILY_CAP} alert emails was reached:\n- 2026-12-13T23:10:00.000Z Loreum alert: throttled by 203.0.113.9\n- 2026-12-13T23:40:00.000Z Loreum alert: export by 203.0.113.9`,
        },
      ],
    ]);
    expect(
      await prisma.outboundEmail.count({
        where: { status: "OVER_BUDGET", digestedAt: null },
      }),
    ).toBe(0);
  });

  describe("a queued email's tries", () => {
    /** The key the listener put in the job's data when it queued the email. */
    const KEY = "6f1d2c3e-8a4b-4c5d-9e6f-7a8b9c0d1e2f";

    /** Try `tryNumber` (from 1) of a send-email job with id 42. */
    const tryOf = (tryNumber: number, idempotencyKey: string = KEY) =>
      ({
        id: "42",
        name: "send-email",
        data: { ...alert, idempotencyKey },
        attemptsMade: tryNumber - 1,
        opts: LADDER_JOB_OPTIONS,
      }) as unknown as Job;

    const processorFor = (mail: OutboundMail) =>
      new NotificationProcessor(
        mail,
        { isCurrent: async () => true } as unknown as CurrentInviteEmails,
        {} as WorldDigests,
      );

    it("sends two emails whose jobs have the same queue id", async () => {
      // BullMQ numbers jobs from a counter in Redis, which starts again when
      // Redis loses its data or the queue prefix changes.
      const { sendMail } = smtpAnswers(
        { messageId: "<m1@example.test>" },
        { messageId: "<m2@example.test>" },
      );
      const processor = processorFor(mailWith(ENV));

      await processor.process(tryOf(1, "0a1b2c3d-0000-4000-8000-000000000001"));
      await processor.process(tryOf(1, "0a1b2c3d-0000-4000-8000-000000000002"));

      expect(sendMail).toHaveBeenCalledTimes(2);
      expect(
        (await recorded()).map((row) => [row.idempotencyKey, row.status]),
      ).toEqual([
        ["0a1b2c3d-0000-4000-8000-000000000001", "SENT"],
        ["0a1b2c3d-0000-4000-8000-000000000002", "SENT"],
      ]);
    });

    it("sends a job queued before jobs carried a key, without a recorded-try check", async () => {
      const { sendMail } = smtpAnswers({ messageId: "<m1@example.test>" });
      const legacy = {
        id: "42",
        name: "send-email",
        data: alert,
        attemptsMade: 0,
        opts: LADDER_JOB_OPTIONS,
      } as unknown as Job;

      await processorFor(mailWith(ENV)).process(legacy);

      expect(sendMail).toHaveBeenCalledTimes(1);
      expect(await recorded()).toEqual([
        expect.objectContaining({ status: "SENT", idempotencyKey: null }),
      ]);
    });

    it("does not send again on a try after one that sent", async () => {
      const { sendMail } = smtpAnswers({ messageId: "<m1@example.test>" });
      const processor = processorFor(mailWith(ENV));

      await processor.process(tryOf(1));
      await processor.process(tryOf(2));

      expect(sendMail).toHaveBeenCalledTimes(1);
      expect(await recorded()).toEqual([
        {
          kind: "OPS_ALERT",
          recipientCount: 1,
          subject: "Loreum alert: redis unreachable",
          status: "SENT",
          idempotencyKey: KEY,
          attempts: 1,
          providerMessageId: "<m1@example.test>",
          error: null,
        },
      ]);
    });

    it("records a failed try, throws so the queue retries, and sends on the next try", async () => {
      const { sendMail } = smtpAnswers(smtpFailure("ECONNECTION"), {
        messageId: "<m2@example.test>",
      });
      const processor = processorFor(mailWith(ENV));

      await expect(processor.process(tryOf(1))).rejects.toThrow(
        "SMTP send failed (ECONNECTION)",
      );
      expect(await recorded()).toEqual([
        expect.objectContaining({
          status: "FAILED",
          idempotencyKey: KEY,
          attempts: 1,
          error: "SMTP send failed (ECONNECTION)",
        }),
      ]);

      await processor.process(tryOf(2));

      expect(sendMail).toHaveBeenCalledTimes(2);
      expect(await recorded()).toEqual([
        expect.objectContaining({
          status: "SENT",
          idempotencyKey: KEY,
          attempts: 2,
          providerMessageId: "<m2@example.test>",
          error: null,
        }),
      ]);
    });

    it("stops trying when the queue's last try fails, leaving the email recorded as failed", async () => {
      const { sendMail } = smtpAnswers(smtpFailure("EMESSAGE", 451));
      const processor = processorFor(mailWith(ENV));

      const tries = LADDER_JOB_OPTIONS.attempts;
      for (let tryNumber = 1; tryNumber <= tries; tryNumber++) {
        await expect(processor.process(tryOf(tryNumber))).rejects.toThrow(
          "SMTP server answered 451 (EMESSAGE)",
        );
      }

      expect(sendMail).toHaveBeenCalledTimes(6);
      expect(await recorded()).toEqual([
        expect.objectContaining({
          status: "FAILED",
          attempts: 6,
          error: "SMTP server answered 451 (EMESSAGE)",
        }),
      ]);
    });

    it("sends again when the previous try stopped before recording its outcome", async () => {
      const { sendMail } = smtpAnswers({ messageId: "<m2@example.test>" });
      await prisma.outboundEmail.create({
        data: {
          kind: "OPS_ALERT",
          recipientCount: 1,
          subject: alert.subject,
          status: "SENDING",
          idempotencyKey: KEY,
          attempts: 1,
        },
      });

      await processorFor(mailWith(ENV)).process(tryOf(2));

      expect(sendMail).toHaveBeenCalledTimes(1);
      expect(await recorded()).toEqual([
        expect.objectContaining({ status: "SENT", attempts: 2 }),
      ]);
    });

    it("leaves the send to another try that claimed the email first", async () => {
      const { sendMail } = smtpAnswers({ messageId: "<m1@example.test>" });
      const mail = mailWith(ENV);
      // Another worker claims the email between this try's read and its claim.
      const read = prisma.outboundEmail.findUnique.bind(prisma.outboundEmail);
      vi.spyOn(prisma.outboundEmail, "findUnique").mockImplementationOnce(((
        args: Parameters<typeof read>[0],
      ) =>
        read(args).then(async (found) => {
          await prisma.outboundEmail.create({
            data: {
              kind: "OPS_ALERT",
              recipientCount: 1,
              subject: alert.subject,
              status: "SENDING",
              idempotencyKey: KEY,
            },
          });
          return found;
        })) as never);

      const outcome = await mail.send({
        ...alert,
        idempotencyKey: KEY,
      });

      expect(outcome).toEqual({
        status: "FAILED",
        error: "another try of this email is under way",
      });
      expect(sendMail).not.toHaveBeenCalled();
    });
  });
});

describe("senderFor", () => {
  it("sends operator alerts from MAIL_FROM and email to users from Loreum at its address", () => {
    const from = "Loreum alerts <alerts@loreum.app>";

    expect({
      alert: senderFor("OPS_ALERT", from),
      invite: senderFor("WORLD_INVITE", from),
      code: senderFor("EMAIL_VERIFICATION_CODE", "alerts@loreum.app"),
    }).toEqual({
      alert: "Loreum alerts <alerts@loreum.app>",
      invite: "Loreum <alerts@loreum.app>",
      code: "Loreum <alerts@loreum.app>",
    });
  });
});
