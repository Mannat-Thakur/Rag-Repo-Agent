import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import { config } from '../config/env.ts';
import { createRedis } from '../config/redis.ts';

const REDIS_TIMEOUT_MS = 2000; // someone is waiting for the HTTP response
const JOB_ID_PATTERN = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const HOUR = 60 * 60; // BullMQ counts these ages in seconds
const JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: config.ingestRetryDelayMs }, // 30s, then 60s
  removeOnComplete: { age: 24 * HOUR, count: 1000 },
  removeOnFail: { age: 7 * 24 * HOUR, count: 1000 },
};

const GENERIC_ERROR = 'Ingestion failed due to an internal error';
const USER_MESSAGE_PREFIX = 'user-message: ';

// The worker marks messages that are safe to show. Anything without the mark,
// such as BullMQ's own errors, is replaced by the generic message.
export const toFailedReason = (message) => USER_MESSAGE_PREFIX + message;
const toUserMessage = (failedReason) =>
  failedReason?.startsWith(USER_MESSAGE_PREFIX)
    ? failedReason.slice(USER_MESSAGE_PREFIX.length)
    : GENERIC_ERROR;

// Fail fast instead of queueing commands in memory while Redis is down.
const connection = createRedis('ingest queue', {
  enableOfflineQueue: false,
  commandTimeout: REDIS_TIMEOUT_MS,
});
const queue = new Queue(config.ingestQueueName, { connection });
queue.on('error', () => {}); // createRedis already logs connection problems

// Allow a brief reconnect, then give up.
async function waitForRedis() {
  if (connection.status !== 'ready') {
    await once(connection, 'ready', { signal: AbortSignal.timeout(REDIS_TIMEOUT_MS) });
  }
  await queue.waitUntilReady();
}

const STATUS = { active: 'running', completed: 'completed', failed: 'failed' };

export async function getIngestJob(id) {
  // ids come from the URL; only look up ones we could have created
  if (!JOB_ID_PATTERN.test(id)) return null;
  await waitForRedis();

  // State first: if the job finishes in between, we report "running" once more
  // instead of "completed" without a result.
  const state = await queue.getJobState(id);
  const job = await queue.getJob(id);
  if (!job || state === 'unknown') return null;

  const status = STATUS[state] ?? 'queued'; // waiting, or delayed before a retry
  let stage = typeof job.progress === 'string' ? job.progress : null;
  if (status === 'queued') stage = null; // before a retry, the old stage is out of date
  if (status === 'completed') stage = 'done';
  return {
    id,
    status,
    stage,
    result: status === 'completed' ? job.returnvalue : null,
    error: status === 'failed' ? toUserMessage(job.failedReason) : null,
  };
}

// Add a job, or return the one already queued or running for this repo.
export async function addIngestJob({ repoId, cloneUrl }) {
  await waitForRedis();
  const jobId = randomUUID();
  const job = await queue.add(
    'ingest',
    { repoUrl: cloneUrl },
    { ...JOB_OPTIONS, jobId, deduplication: { id: repoId } }, // released when the job finishes
  );
  if (job.id === jobId) return { id: jobId, status: 'queued' };
  const existing = await getIngestJob(job.id);
  return { id: job.id, status: existing?.status ?? 'queued' };
}

export async function closeIngestQueue() {
  await queue.close();
  connection.disconnect();
}
