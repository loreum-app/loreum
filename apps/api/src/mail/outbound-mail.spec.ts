import { INestApplication } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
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
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import {
  OPS_ALERT_DAILY_CAP,
  OutboundMail,
  OutgoingMessage,
} from "./outbound-mail";

const ENV = {
  RESEND_API_KEY: "re_test_key",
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

  const mailWith = (env: Record<string, string>) =>
    new OutboundMail(prisma, new AppConfig(new ConfigService(env)));

  const resendAnswers = (status: number, body: unknown) =>
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
    );

  it("sends plain text through Resend and records the attempt without its body", async () => {
    const fetch = resendAnswers(200, { id: "email-123" });

    const outcome = await mailWith(ENV).send(alert);

    expect(outcome).toEqual({ status: "SENT", providerMessageId: "email-123" });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://api.resend.com/emails");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({
      Accept: "application/json",
      "Content-Type": "application/json",
      Authorization: "Bearer re_test_key",
      "User-Agent": "loreum-api",
    });
    expect(JSON.parse(String(init?.body))).toEqual({
      from: "Loreum <alerts@example.test>",
      to: ["ops@example.test"],
      subject: "Loreum alert: redis unreachable",
      text: "Redis has been unreachable for 30 seconds.",
    });
    expect(
      await prisma.outboundEmail.findMany({
        select: {
          kind: true,
          periodKey: true,
          recipientCount: true,
          subject: true,
          status: true,
          providerMessageId: true,
          error: true,
        },
      }),
    ).toEqual([
      {
        kind: "OPS_ALERT",
        periodKey: null,
        recipientCount: 1,
        subject: "Loreum alert: redis unreachable",
        status: "SENT",
        providerMessageId: "email-123",
        error: null,
      },
    ]);
  });

  it("sends the message's idempotency key to Resend", async () => {
    const fetch = resendAnswers(200, { id: "email-123" });

    await mailWith(ENV).send({ ...alert, idempotencyKey: "loreum-email-42" });

    expect(fetch.mock.calls[0]![1]?.headers).toEqual({
      Accept: "application/json",
      "Content-Type": "application/json",
      Authorization: "Bearer re_test_key",
      "User-Agent": "loreum-api",
      "Idempotency-Key": "loreum-email-42",
    });
  });

  it("logs instead of sending when RESEND_API_KEY is not set", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");

    const outcome = await mailWith({}).send(alert);

    expect(outcome).toEqual({ status: "LOGGED" });
    expect(fetch).not.toHaveBeenCalled();
    expect(await prisma.outboundEmail.count()).toBe(0);
  });

  it("returns a refusal as FAILED with Resend's error code only, and records it", async () => {
    resendAnswers(429, {
      name: "rate_limit_exceeded",
      message: "Too many requests for ops@example.test",
    });

    const outcome = await mailWith(ENV).send(alert);

    expect(outcome).toEqual({
      status: "FAILED",
      error: "Resend answered 429 (rate_limit_exceeded)",
    });
    const [row] = await prisma.outboundEmail.findMany();
    expect(row).toMatchObject({
      status: "FAILED",
      error: "Resend answered 429 (rate_limit_exceeded)",
    });
  });

  it("holds operator alerts back past the daily cap", async () => {
    const fetch = resendAnswers(200, { id: "email-1" });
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
    expect(fetch).not.toHaveBeenCalled();
    expect(
      await prisma.outboundEmail.count({ where: { status: "OVER_BUDGET" } }),
    ).toBe(1);
  });

  it("sends at most one email per kind and period", async () => {
    resendAnswers(200, { id: "email-1" });
    const report = { ...alert, periodKey: "2026-12-14" };
    const mail = mailWith(ENV);

    await mail.send(report);
    const again = await mail.send(report);

    expect(again).toEqual({ status: "ALREADY_SENT" });
    expect(await prisma.outboundEmail.count()).toBe(1);
  });

  it("emails a digest of the alerts the cap held back, once the cap allows", async () => {
    const fetch = resendAnswers(200, { id: "digest-1" });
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

    const listed = await mailWith(ENV).sendDigest();

    expect(listed).toBe(2);
    expect(JSON.parse(String(fetch.mock.calls[0]![1]?.body))).toEqual({
      from: "Loreum <alerts@example.test>",
      to: ["ops@example.test"],
      subject: "Loreum alerts: 2 held back by the daily limit",
      text: `These alerts were not emailed because the day's limit of ${OPS_ALERT_DAILY_CAP} alert emails was reached:\n- 2026-12-13T23:10:00.000Z Loreum alert: throttled by 203.0.113.9\n- 2026-12-13T23:40:00.000Z Loreum alert: export by 203.0.113.9`,
    });
    expect(
      await prisma.outboundEmail.count({
        where: { status: "OVER_BUDGET", digestedAt: null },
      }),
    ).toBe(0);
  });
});
