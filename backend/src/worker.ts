// The ingestion worker: a separate process, so slow ingestion never blocks the API.
// Start it with: npm run worker
import { deleteOldClones } from './services/github.service.ts';
import { startIngestWorker, type IngestWorker } from './workers/ingest.worker.ts';

const SHUTDOWN_LIMIT_MS = 25000; // hosting platforms usually force a stop after about 30s

let worker: IngestWorker | undefined;
let stopping = false;

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (stopping || !worker) process.exit(stopping ? 1 : 0); // a second Ctrl+C stops immediately
  stopping = true;
  console.log(`${signal}: finishing the current job, then stopping. Press Ctrl+C again to stop now.`);

  // An unfinished job is not lost: BullMQ gives it to the next worker.
  setTimeout(() => {
    console.log('The job is still running, so it will start again on the next worker.');
    process.exit(0);
  }, SHUTDOWN_LIMIT_MS).unref();

  await worker.stop();
  console.log('Worker stopped.');
  process.exit(0);
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, shutdown);

try {
  const deleted = await deleteOldClones();
  if (deleted > 0) console.log(`Deleted ${deleted} old clone(s) left by a stopped worker.`);
} catch (err) {
  console.error('Could not delete old clones:', err); // not a reason to stop ingesting
}

worker = await startIngestWorker();
console.log('Ingestion worker ready, waiting for jobs.');
