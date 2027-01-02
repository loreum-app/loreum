import { OnWorkerEvent, Processor, WorkerHost } from "@nestjs/bullmq";
import { Logger } from "@nestjs/common";
import { Job } from "bullmq";
import { PrismaService } from "../../prisma/prisma.service";
import { ImageSweepService } from "../../images/image-sweep.service";
import { AuditLedgerService } from "../../audit/audit-ledger.service";
import { OutboundMail } from "../../mail/outbound-mail";
import { OperatorRecipients } from "../../observability/operator-recipients";
import { OperatorAlerts } from "../../observability/operator-alerts";
import { PlanLimitsService } from "../../billing/plan-limits.service";
import { SubscriptionReconciler } from "../../billing/subscription-reconciler";
import { ComplimentaryPlansService } from "../../billing/complimentary-plans.service";
import {
  EdgeCachePurger,
  PurgeImageCache,
} from "../../images/edge-cache-purger";
import { TextDocuments } from "../../collab/documents/text-documents";
import { ladderBackoff } from "../retry-ladder";
import { ImportsService } from "../../imports/imports.service";
import { WorldRestoreService } from "../../world-restore/world-restore.service";
import { OAuthClientsService } from "../../oauth/oauth-clients.service";
import { pruneEmailCodeLimits } from "../../auth/services/email-code-limits";

// Purges use the retry ladder; the scheduled jobs keep the queue's default.
// QueueWorkerGate starts the worker (autorun: false).
@Processor("maintenance", {
  settings: { backoffStrategy: ladderBackoff },
  autorun: false,
})
export class MaintenanceProcessor extends WorkerHost {
  private readonly logger = new Logger(MaintenanceProcessor.name);

  constructor(
    private prisma: PrismaService,
    private imageSweep: ImageSweepService,
    private auditLedger: AuditLedgerService,
    private mail: OutboundMail,
    private edgeCache: EdgeCachePurger,
    private oauthClients: OAuthClientsService,
    private alertRecipients: OperatorRecipients,
    private planLimits: PlanLimitsService,
    private complimentaryPlans: ComplimentaryPlansService,
    private textDocuments: TextDocuments,
    private imports: ImportsService,
    private restores: WorldRestoreService,
    private subscriptions: SubscriptionReconciler,
    private alerts: OperatorAlerts,
  ) {
    super();
  }

  async process(job: Job): Promise<void> {
    this.logger.log(`Processing maintenance job: ${job.name} (${job.id})`);

    try {
      switch (job.name) {
        case "session-cleanup":
          await this.handleSessionCleanup();
          break;

        case "image-sweep":
          await this.imageSweep.sweep();
          break;

        case "import-sweep": {
          const deleted = await this.imports.sweep();
          if (deleted) this.logger.log(`Deleted ${deleted} old imports`);
          break;
        }

        case "world-restore-sweep": {
          const deleted = await this.restores.sweep();
          if (deleted) this.logger.log(`Deleted ${deleted} old previews`);
          break;
        }

        case "purge-image-cache":
          await this.edgeCache.purge((job.data as PurgeImageCache).imageIds);
          break;

        case "ops-alert-digest": {
          const listed = await this.mail.sendDigest(
            await this.alertRecipients.list(),
          );
          if (listed) this.logger.log(`Emailed a digest of ${listed} alerts`);
          break;
        }

        case "history-prune": {
          const { projects, pruned } =
            await this.auditLedger.pruneAllProjects();
          this.logger.log(
            `Pruned ${pruned} history entries across ${projects} projects`,
          );
          break;
        }

        case "oauth-client-prune": {
          const pruned = await this.oauthClients.pruneUnusedClients();
          this.logger.log(`Deleted ${pruned} unused OAuth clients`);
          break;
        }

        case "text-document-sweep": {
          const deleted = await this.textDocuments.sweep();
          this.logger.log(`Deleted ${deleted} documents of deleted records`);
          break;
        }

        case "stripe-subscriptions": {
          const read = await this.subscriptions.run();
          if (read) {
            this.logger.log(`Compared ${read} subscriptions with Stripe`);
          }
          break;
        }

        case "plan-limits": {
          // Complimentary plans past their end date end first, so the
          // accounts' limits below already follow their fallback plan.
          const ended = await this.complimentaryPlans.endDue();
          if (ended) {
            this.logger.log(
              `Ended ${ended} complimentary plan${ended === 1 ? "" : "s"} at their end date`,
            );
          }
          const accounts = await this.planLimits.reconcileAll();
          if (accounts) {
            this.logger.log(`Checked plan limits of ${accounts} accounts`);
          }
          break;
        }

        default:
          this.logger.warn(`Unknown maintenance job: ${job.name}`);
      }
    } catch (error) {
      this.logger.error(
        `Maintenance job failed: ${job.name} (${job.id}): ${error instanceof Error ? error.message : error}`,
      );
      throw error;
    }
  }

  /**
   * A job past its last try stays in the failed set, the dead-letter queue,
   * counted in the metric loreum_queue_failed_jobs.
   */
  @OnWorkerEvent("failed")
  onFailed(job: Job | undefined, error: Error): void {
    if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) {
      this.logger.error(
        `Maintenance job ${job.name} (${job.id}) failed after ${job.attemptsMade} tries and moved to the failed set: ${error.message}`,
      );
      if (job.name === "stripe-subscriptions") {
        // One email a day, though the job runs every hour.
        const day = new Date().toISOString().slice(0, 10);
        void this.alerts.raiseOnce(
          `the hourly check with Stripe fails ${day}`,
          `Loreum couldn't compare its subscriptions with Stripe in ${job.attemptsMade} tries: ${error.message}. Until this works, a plan whose event from Stripe was lost stays wrong.`,
        );
      }
    }
  }

  private async handleSessionCleanup(): Promise<void> {
    const result = await this.prisma.session.deleteMany({
      where: {
        OR: [
          { expiresAt: { lt: new Date() } },
          {
            isValid: false,
            createdAt: { lt: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
          },
        ],
      },
    });
    this.logger.log(`Cleaned up ${result.count} expired/invalid sessions`);
    await pruneEmailCodeLimits(this.prisma);
  }
}
