import { ApiError, GoogleGenAI } from '@google/genai';
import { config } from './env.ts';

if (!config.geminiApiKey) {
  throw new Error('GEMINI_API_KEY is missing. Add it to backend/.env');
}

// One shared client for embeddings and generation.
export const ai = new GoogleGenAI({ apiKey: config.geminiApiKey });

export const GEMINI_BUSY_MESSAGE =
  'The AI service is busy or out of quota. Please try again later.';

const BUSY_STATUSES = new Set([429, 503, 504]);

// True when repeating the request cannot help: a daily quota is used up, or the
// request itself is wrong (any 4xx except 429).
export function isPermanentGeminiError(err: unknown): boolean {
  if (!(err instanceof ApiError)) return false;
  if (err.status === 429) return err.message.includes('PerDay');
  return err.status < 500;
}

// True when Gemini is overloaded, out of quota or too slow. Checks for Gemini's
// own error class, because Qdrant errors can carry a status number too.
export function isGeminiBusy(err: unknown): boolean {
  if (err instanceof ApiError) return BUSY_STATUSES.has(err.status);
  // our own request timeout has no status
  return typeof err === 'object' && err !== null && 'name' in err && err.name === 'AbortError';
}
