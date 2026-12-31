import { Router } from 'express';
import { chat } from '../controllers/chat.controller.ts';
import { chatLimiter } from '../middleware/rateLimit.ts';

const router = Router();

router.post('/', chatLimiter, chat);

export default router;