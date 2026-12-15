import type { Job } from "bullmq";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  OutboundMail,
  OutgoingMessage,
  SendOutcome,
} from "../../mail/outbound-mail";
import { NotificationProcessor } from "./notification.processor";

const message: OutgoingMessage = {
  kind: "OPS_ALERT",
  periodKey: null,
  to: ["ops@example.test"],
  subject: "Loreum alert: throttled by 203.0.113.9",
  text: "Possible abuse: 203.0.113.9",
};

describe("NotificationProcessor", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function processorAnswering(outcome: SendOutcome) {
    const sent: OutgoingMessage[] = [];
    const mail = {
      send: async (m: OutgoingMessage) => {
        sent.push(m);
        return outcome;
      },
    };
    return {
      processor: new NotificationProcessor(mail as unknown as OutboundMail),
      sent,
    };
  }

  const sendEmailJob = {
    id: "42",
    name: "send-email",
    data: message,
    attemptsMade: 0,
  } as Job;

  it("sends a queued email with the message it was given", async () => {
    const { processor, sent } = processorAnswering({
      status: "SENT",
      providerMessageId: "email-1",
    });

    await processor.process(sendEmailJob);

    expect(sent).toEqual([{ ...message, idempotencyKey: "loreum-email-42" }]);
  });

  it("sends every try of a job with the same idempotency key", async () => {
    const { processor, sent } = processorAnswering({
      status: "FAILED",
      error: "SMTP send failed (ETIMEDOUT)",
    });

    await processor.process(sendEmailJob).catch(() => undefined);
    await processor
      .process({ ...sendEmailJob, attemptsMade: 1 } as Job)
      .catch(() => undefined);

    expect(sent.map((m) => m.idempotencyKey)).toEqual([
      "loreum-email-42",
      "loreum-email-42",
    ]);
  });

  it("throws on a failed send, so the retry ladder tries again", async () => {
    const { processor } = processorAnswering({
      status: "FAILED",
      error: "SMTP server answered 451 (EMESSAGE)",
    });

    await expect(processor.process(sendEmailJob)).rejects.toThrow(
      "SMTP server answered 451 (EMESSAGE)",
    );
  });

  it.each([
    [{ status: "OVER_BUDGET" } as SendOutcome],
    [{ status: "LOGGED" } as SendOutcome],
  ])(
    "finishes the job on %j, which retrying would not change",
    async (outcome) => {
      const { processor } = processorAnswering(outcome);

      await expect(processor.process(sendEmailJob)).resolves.toBeUndefined();
    },
  );
});
