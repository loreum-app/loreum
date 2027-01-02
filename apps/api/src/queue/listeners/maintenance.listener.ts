import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { InjectQueue } from "@nestjs/bullmq";
import { Queue } from "bullmq";

@Injectable()
export class MaintenanceListener implements OnModuleInit {
  private readonly logger = new Logger(MaintenanceListener.name);

  constructor(@InjectQueue("maintenance") private maintenanceQueue: Queue) {}

  async onModuleInit() {
    // Register repeatable maintenance jobs on startup
    await this.maintenanceQueue.upsertJobScheduler(
      "session-cleanup-scheduler",
      { every: 24 * 60 * 60 * 1000 }, // Every 24 hours
      { name: "session-cleanup", data: {} },
    );
    // Deletes uploaded images nothing refers to any more (ImageSweepService).
    // A daily cron time rather than an interval: an interval also runs once
    // at every startup, and the sweep belongs in quiet hours.
    await this.maintenanceQueue.upsertJobScheduler(
      "image-sweep-scheduler",
      { pattern: "30 3 * * *" }, // 03:30 UTC daily
      { name: "image-sweep", data: {} },
    );

    // Deletes the files of imports that nobody finished (ImportsService).
    await this.maintenanceQueue.upsertJobScheduler(
      "import-sweep-scheduler",
      { pattern: "40 * * * *" }, // 40 minutes past every hour
      { name: "import-sweep", data: {} },
    );

    // Deletes previews of restores that nobody confirmed (WorldRestoreService).
    await this.maintenanceQueue.upsertJobScheduler(
      "world-restore-sweep-scheduler",
      { pattern: "50 * * * *" }, // 50 minutes past every hour
      { name: "world-restore-sweep", data: {} },
    );

    // Trims change history past each plan's retention for projects that have
    // not been written to (writes prune their own project as they go).
    await this.maintenanceQueue.upsertJobScheduler(
      "history-prune-scheduler",
      { pattern: "0 3 * * *" }, // 03:00 UTC daily
      { name: "history-prune", data: {} },
    );

    // Emails the operator alerts that the daily email limit held back.
    await this.maintenanceQueue.upsertJobScheduler(
      "ops-alert-digest-scheduler",
      { pattern: "5 * * * *" }, // 5 minutes past every hour
      { name: "ops-alert-digest", data: {} },
    );

    // Deletes dynamically registered OAuth clients that went a day unused.
    await this.maintenanceQueue.upsertJobScheduler(
      "oauth-client-prune-scheduler",
      { pattern: "15 4 * * *" }, // 04:15 UTC daily
      { name: "oauth-client-prune", data: {} },
    );

    // Reads subscriptions from Stripe again, in case a webhook event was lost
    // (SubscriptionReconciler). Before plan-limits, which follows the plans.
    await this.maintenanceQueue.upsertJobScheduler(
      "stripe-subscriptions-scheduler",
      { pattern: "10 * * * *" }, // 10 minutes past every hour
      { name: "stripe-subscriptions", data: {} },
    );

    // Makes worlds and members past a plan's limits read-only once their
    // notice period ends (PlanLimitsService). Hourly, so the switch is at
    // most an hour late.
    await this.maintenanceQueue.upsertJobScheduler(
      "plan-limits-scheduler",
      { pattern: "20 * * * *" }, // 20 minutes past every hour
      { name: "plan-limits", data: {} },
    );

    // Deletes the shared documents of records that are gone, and forgets who
    // could read sections removed long ago (TextDocuments).
    await this.maintenanceQueue.upsertJobScheduler(
      "text-document-sweep-scheduler",
      { pattern: "45 3 * * *" }, // 03:45 UTC daily
      { name: "text-document-sweep", data: {} },
    );

    this.logger.log("Registered maintenance job schedulers");
  }
}
