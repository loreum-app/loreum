import { randomUUID } from "node:crypto";
import { Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { InjectQueue } from "@nestjs/bullmq";
import { Queue } from "bullmq";
import type { OutgoingMessage } from "../../mail/outbound-mail";
import { LADDER_JOB_OPTIONS } from "../retry-ladder";

/**
 * A sent email's job is removed at once: its body can hold a secret, such as
 * a verification code or an invite link, and outbound_emails records the
 * send. A job given up on stays in the failed set like any laddered job.
 */
export const EMAIL_JOB_OPTIONS = {
  ...LADDER_JOB_OPTIONS,
  removeOnComplete: true,
} as const;

@Injectable()
export class NotificationListener {
  private readonly logger = new Logger(NotificationListener.name);

  constructor(
    @InjectQueue("notifications") private notificationsQueue: Queue,
  ) {}

  @OnEvent("notification.send")
  async handleNotificationSend(payload: {
    userId: string;
    type: string;
    title: string;
    message: string;
    data?: Record<string, unknown>;
  }) {
    await this.notificationsQueue.add("send-in-app", payload, {
      jobId: `notif-${payload.userId}-${payload.type}-${Date.now()}`,
    });
  }

  /**
   * Queues an email on the retry ladder, with its own idempotency key or a
   * random one, which
   * every try of the job sends with (see OutboundMail). Job ids can't serve:
   * BullMQ numbers them from a counter in Redis, which starts again when
   * Redis loses its data or the queue prefix changes. Errors are logged here:
   * the caller emitted the event and moved on, so nothing else would see
   * them.
   */
  @OnEvent("email.send")
  async handleEmailSend(message: OutgoingMessage) {
    try {
      await this.notificationsQueue.add(
        "send-email",
        { ...message, idempotencyKey: message.idempotencyKey ?? randomUUID() },
        EMAIL_JOB_OPTIONS,
      );
    } catch (error) {
      this.logger.error(
        `Could not queue a ${message.kind} email: ${(error as Error).message}`,
      );
    }
  }
}
