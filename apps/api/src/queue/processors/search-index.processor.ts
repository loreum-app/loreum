import { InjectQueue, Processor, WorkerHost } from "@nestjs/bullmq";
import { Logger, type OnModuleInit } from "@nestjs/common";
import { Job, Queue } from "bullmq";
import { PrismaService } from "../../prisma/prisma.service";
import { fillSearchIndex } from "../../search/search-fill";

/** A fill goes on in the next job after this long, so a pause isn't held up. */
const JOB_LIMIT_MS = 4 * 60 * 1000;

/**
 * Adds records from before the search index to it (see fillSearchIndex).
 * Changes made since need no job: triggers index them as they are saved.
 *
 * The job is scheduled rather than sent once, because during a blue/green
 * deploy the previous release's worker may take it, and that release does
 * nothing with it. Once the fill is finished the job reads one row and ends.
 */
// QueueWorkerGate starts the worker (autorun: false).
@Processor("search-index", { autorun: false })
export class SearchIndexProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(SearchIndexProcessor.name);

  constructor(
    @InjectQueue("search-index") private readonly queue: Queue,
    private readonly prisma: PrismaService,
  ) {
    super();
  }

  async onModuleInit() {
    await this.queue.upsertJobScheduler(
      "search-index-fill-scheduler",
      { every: 5 * 60 * 1000 },
      { name: "fill-search-index", data: {} },
    );
  }

  async process(job: Job): Promise<void> {
    if (job.name !== "fill-search-index") {
      this.logger.warn(`Unknown search index job: ${job.name}`);
      return;
    }
    const started = Date.now();
    const rows = await fillSearchIndex(
      this.prisma,
      () => Date.now() - started > JOB_LIMIT_MS,
    );
    if (rows) this.logger.log(`Added ${rows} rows to the search index`);
  }
}
