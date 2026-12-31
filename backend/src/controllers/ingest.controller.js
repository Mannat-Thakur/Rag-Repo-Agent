import { addIngestJob, getIngestJob } from '../services/ingest-queue.service.ts';
import { parseRepoUrl } from '../services/ingest.service.ts';

// Both endpoints only talk to Redis, so any error here means the queue is unavailable.
function queueUnavailable(res, err) {
  console.error('Ingest queue unavailable:', err);
  res.status(503).json({ error: 'Ingestion is temporarily unavailable. Please try again later.' });
}

export async function startIngest(req, res) {
  const { repoUrl } = req.body ?? {};

  // fail fast with a 400 before creating any job
  let repo;
  try {
    repo = parseRepoUrl(repoUrl);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  try {
    const job = await addIngestJob(repo); // the worker process does the ingestion
    res.status(202).json({ jobId: job.id, status: job.status });
  } catch (err) {
    queueUnavailable(res, err);
  }
}

export async function getIngestStatus(req, res) {
  try {
    const job = await getIngestJob(req.params.jobId);
    if (!job) return res.status(404).json({ error: 'Job not found' });

    const { id, status, stage, result, error } = job;
    res.json({ jobId: id, status, stage, result, error });
  } catch (err) {
    queueUnavailable(res, err);
  }
}
