import { Router } from 'express';
import { startIngest, getIngestStatus } from '../controllers/ingest.controller.js';
import { ingestLimiter } from '../middleware/rateLimit.js';

const router = Router();

router.post('/', ingestLimiter, startIngest);   
router.get('/:jobId', getIngestStatus);

export default router;