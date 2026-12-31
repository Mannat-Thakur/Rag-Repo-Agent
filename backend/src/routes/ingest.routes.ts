import { Router } from 'express';
import { startIngest, getIngestStatus } from '../controllers/ingest.controller.ts';
import { ingestLimiter } from '../middleware/rateLimit.ts';

const router = Router();

router.post('/', ingestLimiter, startIngest);
router.get('/:jobId', getIngestStatus);

export default router;