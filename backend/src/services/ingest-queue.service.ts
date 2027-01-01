import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { Queue, type JobsOptions } from 'bullmq';
import { config } from '../config/env.ts';
import { createRedis } from '../config/redis.ts';
import type { IngestStatusResponse } from '../api-types.ts';
import type { IngestProgress, IngestResult, JobStatus } from '../types.ts';
import { parseRepoUrl } from './ingest.service.ts';

// What the API gives the worker.
export interface IngestJobData {
  repoUrl: string;
}

type JobReport = Omit<IngestStatusResponse, 'jobId'> & { id: string };

const REDIS_TIMEOUT_MS = 2000; // someone is waiting for the HTTP response
const JOB_ID_PATTERN = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const HOUR = 60 * 60; // BullMQ counts these ages in seconds
const JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: config.ingestRetryDelayMs }, // 30s, then 60s
  removeOnComplete: { age: 24 * HOUR, count: 1000 },
  removeOnFail: { age: 7 * 24 * HOUR, count: 1000 },
};

const GENERIC_ERROR = 'Ingestion failed due to an internal error';
const USER_MESSAGE_PREFIX = 'user-message: ';

// The worker marks messages that are safe to show. Anything without the mark,
// such as BullMQ's own errors, is replaced by the generic message.
export const toFailedReason = (message: string) => USER_MESSAGE_PREFIX + message;
const toUserMessage = (failedReason: string | undefined) =>
  failedReason?.startsWith(USER_MESSAGE_PREFIX)
    ? failedReason.slice(USER_MESSAGE_PREFIX.length)
    : GENERIC_ERROR;

// Fail fast instead of queueing commands in memory while Redis is down.
const connection = createRedis('ingest queue', {
  enableOfflineQueue: false,
  commandTimeout: REDIS_TIMEOUT_MS,
});
const queue = new Queue<IngestJobData, IngestResult>(config.ingestQueueName, { connection });
queue.on('error', () => {}); // createRedis already logs connection problems

// Allow a brief reconnect, then give up.
async function waitForRedis(): Promise<void> {
  if (connection.status !== 'ready') {
    await once(connection, 'ready', { signal: AbortSignal.timeout(REDIS_TIMEOUT_MS) });
  }
  await queue.waitUntilReady();
}

const STATUS: Record<string, JobStatus> = { active: 'running', completed: 'completed', failed: 'failed' };

// What the worker saved with the job, or null before its first update.
function readProgress(progress: unknown): IngestProgress | null {
  // jobs from before the website saved only the name of the stage
  if (typeof progress !== 'object' || progress === null) return null;
  return progress as IngestProgress; // only our worker writes this
}

// How many repos are read before this one.
async function countJobsAhead(id: string): Promise<number> {
  const [running, waiting] = await Promise.all([
    queue.getActiveCount(),
    queue.getRanges(['waiting'], 0, -1, true), // job ids, next one first
  ]);
  return running + Math.max(0, waiting.indexOf(id));
}

export async function getIngestJob(id: string): Promise<JobReport | null> {
  // ids come from the URL; only look up ones we could have created
  if (!JOB_ID_PATTERN.test(id)) return null;
  await waitForRedis();

  // State first: if the job finishes in between, we report "running" once more
  // instead of "completed" without a result.
  const state = await queue.getJobState(id);
  const job = await queue.getJob(id);
  if (!job || state === 'unknown') return null;

  const status = STATUS[state] ?? 'queued'; // waiting, or delayed before a retry
  // before a retry, the old progress is out of date
  const progress = status === 'queued' ? null : readProgress(job.progress);
  const result = status === 'completed' ? job.returnvalue : null;
  const endsAt = status === 'running' ? progress?.embeddingEndsAt : null;
  return {
    id,
    status,
    stage: status === 'completed' ? 'done' : (progress?.stage ?? null),
    result,
    error: status === 'failed' ? toUserMessage(job.failedReason) : null,
    repoId: parseRepoUrl(job.data.repoUrl).repoId,
    jobsAhead: state === 'waiting' ? await countJobsAhead(id) : null,
    willRetry: state === 'delayed',
    files: result?.files ?? progress?.files ?? null,
    chunks: result?.chunks ?? progress?.chunks ?? null,
    chunksToEmbed: progress?.chunksToEmbed ?? null,
    embeddedChunks: progress?.embeddedChunks ?? null,
    secondsLeft: endsAt ? Math.max(0, Math.round((endsAt - Date.now()) / 1000)) : null,
  };
}

// Add a job, or return the one already queued or running for this repo.
export async function addIngestJob({
  repoId,
  cloneUrl,
}: {
  repoId: string;
  cloneUrl: string;
}): Promise<Pick<JobReport, 'id' | 'status'>> {
  await waitForRedis();
  const jobId = randomUUID();
  const job = await queue.add(
    'ingest',
    { repoUrl: cloneUrl },
    { ...JOB_OPTIONS, jobId, deduplication: { id: repoId } }, // released when the job finishes
  );
  if (!job.id || job.id === jobId) return { id: jobId, status: 'queued' };
  const existing = await getIngestJob(job.id);
  return { id: job.id, status: existing?.status ?? 'queued' };
}

export async function closeIngestQueue(): Promise<void> {
  await queue.close();
  connection.disconnect();
}
