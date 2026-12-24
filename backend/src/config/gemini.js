import { GoogleGenAI } from '@google/genai';
import { config } from './env.js';

if (!config.geminiApiKey) {
  throw new Error('GEMINI_API_KEY is missing. Add it to backend/.env');
}

// One shared client for embeddings and generation.
export const ai = new GoogleGenAI({ apiKey: config.geminiApiKey });