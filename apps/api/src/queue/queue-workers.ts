import { Injectable } from "@nestjs/common";
import type { WorkerHost } from "@nestjs/bullmq";
import { MaintenanceProcessor } from "./processors/maintenance.processor";
import { NotificationProcessor } from "./processors/notification.processor";
import { SearchIndexProcessor } from "./processors/search-index.processor";

/** This process's queue workers, for the readiness check. */
@Injectable()
export class QueueWorkers {
  private readonly hosts: WorkerHost[];

  constructor(
    notifications: NotificationProcessor,
    searchIndex: SearchIndexProcessor,
    maintenance: MaintenanceProcessor,
  ) {
    this.hosts = [notifications, searchIndex, maintenance];
  }

  /**
   * Whether every worker is taking jobs: started, not paused, and not
   * closed. A worker that lost Redis still counts as running; the readiness
   * check tests Redis separately.
   */
  allRunning(): boolean {
    return this.hosts.every((host) => {
      try {
        return host.worker.isRunning() && !host.worker.isPaused();
      } catch {
        // WorkerHost throws until its worker has been created.
        return false;
      }
    });
  }
}
