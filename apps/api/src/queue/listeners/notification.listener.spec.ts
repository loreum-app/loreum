import type { Queue } from "bullmq";
import { describe, expect, it } from "vitest";
import type { OutgoingMessage } from "../../mail/outbound-mail";
import { LADDER_JOB_OPTIONS } from "../retry-ladder";
import { NotificationListener } from "./notification.listener";

const message: OutgoingMessage = {
  kind: "OPS_ALERT",
  periodKey: null,
  to: ["ops@example.test"],
  subject: "Loreum alert: throttled by 203.0.113.9",
  text: "Possible abuse: 203.0.113.9",
};

describe("NotificationListener", () => {
  it("queues each email on the retry ladder with its own random key, removing the job once sent", async () => {
    const added: [string, unknown, unknown][] = [];
    const queue = {
      add: async (name: string, data: unknown, options: unknown) => {
        added.push([name, data, options]);
      },
    } as unknown as Queue;
    const listener = new NotificationListener(queue);

    await listener.handleEmailSend(message);
    await listener.handleEmailSend(message);

    const uuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    expect(added).toEqual([
      [
        "send-email",
        { ...message, idempotencyKey: expect.stringMatching(uuid) },
        { ...LADDER_JOB_OPTIONS, removeOnComplete: true },
      ],
      [
        "send-email",
        { ...message, idempotencyKey: expect.stringMatching(uuid) },
        { ...LADDER_JOB_OPTIONS, removeOnComplete: true },
      ],
    ]);
    const [first, second] = added.map(
      ([, data]) => (data as OutgoingMessage).idempotencyKey,
    );
    expect(first).not.toBe(second);
  });

  it("keeps the key of an email that brings its own", async () => {
    const keys: (string | undefined)[] = [];
    const queue = {
      add: async (_name: string, data: OutgoingMessage) => {
        keys.push(data.idempotencyKey);
      },
    } as unknown as Queue;

    await new NotificationListener(queue).handleEmailSend({
      ...message,
      idempotencyKey: "first-vat-sale-EU",
    });

    expect(keys).toEqual(["first-vat-sale-EU"]);
  });
});
