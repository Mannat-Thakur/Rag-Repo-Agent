import { Router } from 'express';
import { getChat, removeChat } from '../controllers/chats.controller.ts';
import { chatsLimiter } from '../middleware/rateLimit.ts';

const router = Router();

// Knowing a session id is the only protection a chat has, so there must never be
// a route here that lists sessions.
router.get('/:sessionId', chatsLimiter, getChat);
router.delete('/:sessionId', chatsLimiter, removeChat);

export default router;
