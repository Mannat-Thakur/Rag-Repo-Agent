import type { Request, Response } from 'express';
import type { ChatRequest, ChatResponse, ErrorResponse, Unchecked } from '../api-types.ts';
import { GEMINI_BUSY_MESSAGE, isGeminiBusy } from '../config/gemini.ts';
import { ChatError, ChatUnavailableError, chatWithRepo } from '../services/chat.service.ts';

const REPO_ID_PATTERN = /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/;
const MAX_QUESTION_CHARS = 1000;

export async function chat(
  req: Request<object, unknown, Unchecked<ChatRequest> | undefined>,
  res: Response<ChatResponse | ErrorResponse>,
) {
  const { repoId, sessionId, question } = req.body ?? {};

  const id = typeof repoId === 'string' ? repoId.trim().toLowerCase() : '';
  if (!REPO_ID_PATTERN.test(id)) {
    return res.status(400).json({ error: 'repoId must look like "owner/repo"' });
  }
  if (typeof question !== 'string' || question.trim() === '' || question.length > MAX_QUESTION_CHARS) {
    return res
      .status(400)
      .json({ error: `question is required (max ${MAX_QUESTION_CHARS} characters)` });
  }

  try {
    const result = await chatWithRepo({
      repoId: id,
      sessionId: sessionId ?? null,
      question: question.trim(),
    });
    res.json(result);
  } catch (err) {
    if (err instanceof ChatError) {
      return res.status(404).json({ error: err.message });
    }
    console.error('Chat failed:', err);
    if (err instanceof ChatUnavailableError) {
      return res
        .status(503)
        .json({ error: 'Chat is temporarily unavailable. Please try again later.' });
    }
    if (isGeminiBusy(err)) {
      return res.status(503).json({ error: GEMINI_BUSY_MESSAGE });
    }
    res.status(500).json({ error: 'Something went wrong while answering. Please try again.' });
  }
}