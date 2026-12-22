import { OnWorkerEvent, Processor, WorkerHost } from "@nestjs/bullmq";
import { Logger } from "@nestjs/common";
import { Job } from "bullmq";
import { OutboundMail, OutgoingMessage } from "../../mail/outbound-mail";
import { CurrentInviteEmails } from "../../members/invite-email";
import { ladderBackoff } from "../retry-ladder";

// QueueWorkerGate starts the worker (autorun: false).
@Processor("notifications", {
  settings: { backoffStrategy: ladderBackoff },
  autorun: false,
})
export class NotificationProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationProcessor.name);

  constructor(
    private readonly mail: OutboundMail,
    private readonly invites: CurrentInviteEmails,
  ) {
    super();
  }

  async process(job: Job): Promise<void> {
    switch (job.name) {
      case "send-in-app":
        // TODO: Call NotificationsService.sendInApp(job.data)
        break;

      case "send-email": {
        // The listener put an idempotency key in the job's data, the same
        // on every try, so a try after a recorded send does not send again
        // (see OutboundMail). Jobs queued by a release before keys existed
        // have none; they send without that check, as one try per row.
        const message = job.data as OutgoingMessage;
        // An invite email whose link was replaced or revoked since it was
        // queued would arrive with a dead link, so every try checks first.
        if (
          message.kind === "WORLD_INVITE" &&
          !(await this.invites.isCurrent(message.periodKey))
        ) {
          this.logger.log(
            "Skipped an invite email whose link was replaced or revoked",
          );
          break;
        }
        const outcome = await this.mail.send(message);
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
   * queue, counted in the metric loreum_queue_failed_jobs.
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
