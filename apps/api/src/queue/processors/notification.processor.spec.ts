import type { WorldDigests } from "../../notifications/world-digests";
import type { CurrentInviteEmails } from "../../members/invite-email";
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
      processor: new NotificationProcessor(
        mail as unknown as OutboundMail,
        { isCurrent: async () => true } as unknown as CurrentInviteEmails,
        {} as WorldDigests,
      ),
      sent,
    };
  }

  const sendEmailJob = {
    id: "42",
    name: "send-email",
    data: message,
    attemptsMade: 0,
  } as Job;

  it("sends a queued email with the message and key the job carries", async () => {
    const { processor, sent } = processorAnswering({
      status: "SENT",
      providerMessageId: "email-1",
    });
    const keyed = { ...message, idempotencyKey: "6f1d2c3e-key" };

    await processor.process({ ...sendEmailJob, data: keyed } as Job);
    await processor
      .process({ ...sendEmailJob, data: keyed, attemptsMade: 1 } as Job)
      .catch(() => undefined);

    expect(sent).toEqual([keyed, keyed]);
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
