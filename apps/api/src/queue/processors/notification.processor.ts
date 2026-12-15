import { OnWorkerEvent, Processor, WorkerHost } from "@nestjs/bullmq";
import { Logger } from "@nestjs/common";
import { Job } from "bullmq";
import { OutboundMail, OutgoingMessage } from "../../mail/outbound-mail";
import { ladderBackoff } from "../retry-ladder";

@Processor("notifications", { settings: { backoffStrategy: ladderBackoff } })
export class NotificationProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationProcessor.name);

  constructor(private readonly mail: OutboundMail) {
    super();
  }

  async process(job: Job): Promise<void> {
    switch (job.name) {
      case "send-in-app":
        // TODO: Call NotificationsService.sendInApp(job.data)
        break;

      case "send-email": {
        // The job id stays the same across retries, so every try updates
        // one outbound_emails row and a try after a recorded send does not
        // send again (see OutboundMail).
        const outcome = await this.mail.send({
          ...(job.data as OutgoingMessage),
          idempotencyKey: `loreum-email-${job.id}`,
        });
        // A failed send throws so the retry ladder tries again; the other
        // outcomes are final (OVER_BUDGET waits for the hourly digest).
        if (outcome.status === "FAILED") throw new Error(outcome.error);
        break;
      }

      default:
        this.logger.warn(`Unknown notification job: ${job.name}`);
    }
  }

  /**
   * A job past its last try stays in the queue's failed set, the dead-letter
   * queue, counted in /v1/metrics as loreum_queue_failed_jobs.
   */
  @OnWorkerEvent("failed")
  onFailed(job: Job | undefined, error: Error): void {
    if (!job) return;
    const attempts = job.opts.attempts ?? 1;
    if (job.attemptsMade >= attempts) {
      this.logger.error(
        `Notification job ${job.name} (${job.id}) failed after ${job.attemptsMade} tries and moved to the failed set: ${error.message}`,
      );
    } else {
      this.logger.warn(
        `Notification job ${job.name} (${job.id}) failed try ${job.attemptsMade} of ${attempts}: ${error.message}`,
      );
    }
  }
}
