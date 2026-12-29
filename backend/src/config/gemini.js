import { ApiError, GoogleGenAI } from '@google/genai';
import { config } from './env.js';

if (!config.geminiApiKey) {
  throw new Error('GEMINI_API_KEY is missing. Add it to backend/.env');
}

// One shared client for embeddings and generation.
export const ai = new GoogleGenAI({ apiKey: config.geminiApiKey });

export const GEMINI_BUSY_MESSAGE =
  'The AI service is busy or out of quota. Please try again later.';

const BUSY_STATUSES = new Set([429, 503, 504]);

// True when Gemini is overloaded, out of quota or too slow. Checks for Gemini's
// own error class, because Qdrant errors can carry a status number too.
export function isGeminiBusy(err) {
  if (err instanceof ApiError) return BUSY_STATUSES.has(err.status);
  return err?.name === 'AbortError'; // our own request timeout has no status
}
