import { rateLimit } from 'express-rate-limit';

const base = {
  standardHeaders: 'draft-7' as const, // sends RateLimit headers so clients can back off
  legacyHeaders: false,
};

export const chatLimiter = rateLimit({
  ...base,
  windowMs: 60 * 1000,
  limit: 20,
  message: { error: 'Too many questions. Please wait a minute and try again.' },
});

// Loading or deleting saved chats. This only uses the database, so it can be higher.
export const chatsLimiter = rateLimit({
  ...base,
  windowMs: 60 * 1000,
  limit: 60,
  message: { error: 'Too many requests. Please wait a minute and try again.' },
});

export const ingestLimiter = rateLimit({
  ...base,
  windowMs: 60 * 60 * 1000,
  limit: 10,
  message: { error: 'Too many ingestion requests. Please try again later.' },
});