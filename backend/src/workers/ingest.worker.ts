import {
  isNotConnectionError,
  Queue,
  UnrecoverableError,
  Worker,
  type Job,
  type WorkerOptions,
} from 'bullmq';
import { config } from '../config/env.ts';
import { isPermanentGeminiError } from '../config/gemini.ts';
import { createRedis } from '../config/redis.ts';
import { saveRepo } from '../db/queries.ts';
import { toFailedReason, type IngestJobData } from '../services/ingest-queue.service.ts';
import { IngestError, ingestErrorMessage, ingestRepo } from '../services/ingest.service.ts';
import type { IngestResult } from '../types.ts';

interface WorkerSetup {
  ingest?: typeof ingestRepo;
  save?: typeof saveRepo;
  options?: Partial<WorkerOptions>;
}

export interface IngestWorker {
  stop: () => Promise<void>;
}

// Trying again cannot fix these.
const isPermanent = (err: unknown) => err instanceof IngestError || isPermanentGeminiError(err);

// Start processing jobs. The options can be replaced in tests.
export async function startIngestWorker({
  ingest = ingestRepo,
  save = saveRepo,
  options = {},
}: WorkerSetup = {}): Promise<IngestWorker> {
  const connection = createRedis('ingest worker');

  // One job at a time, even if several workers run: they share the embedding quota.
  const queue = new Queue(config.ingestQueueName, { connection });
  queue.on('error', () => {}); // createRedis already logs connection problems
  await queue.setGlobalConcurrency(1);
  await queue.close();

  async function processJob(job: Job<IngestJobData, IngestResult>): Promise<IngestResult> {
    const attempt = `job ${job.id}, attempt ${job.attemptsMade + 1} of ${job.opts.attempts}`;
    console.log(`Ingestion started: ${job.data.repoUrl} (${attempt})`);
    try {
      const result = await ingest(job.data.repoUrl, (progress) => {
        // losing a progress update must not fail the ingestion
        job.updateProgress(progress).catch((err: unknown) => {
          console.error('Progress not saved:', err instanceof Error ? err.message : err);
        });
      });
      // Chats need this row. If saving fails, the job is tried again, which is
      // cheap because the stored vectors are reused.
      await save(result);
      console.log(`Ingestion completed (${attempt})`);
      return result;
    } catch (err) {
      console.error(`Ingestion failed (${attempt}):`, err); // the real error stays in our log
      const reason = toFailedReason(ingestErrorMessage(err));
      throw isPermanent(err) ? new UnrecoverableError(reason) : new Error(reason);
    }
  }

  const worker = new Worker<IngestJobData, IngestResult>(config.ingestQueueName, processJob, {
    connection,
    concurrency: 1,
    maxStalledCount: 2, // if a worker dies during a job, the job is run again up to twice
    ...options,
  });
  worker.on('error', (err) => {
    if (isNotConnectionError(err)) console.error('Worker error:', err);
  });

  return {
    // Take no new jobs, let the current one finish, then disconnect.
    async stop() {
      await worker.close();
      connection.disconnect();
    },
  };
}
