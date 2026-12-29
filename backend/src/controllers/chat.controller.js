import { isGeminiBusy } from '../config/gemini.js';
import { answerQuestion, ChatError } from '../services/chat.service.js';

const REPO_ID_PATTERN = /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/;
const MAX_QUESTION_CHARS = 1000;

export async function chat(req, res) {
  const { repoId, question } = req.body ?? {};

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
    const result = await answerQuestion(id, question.trim());
    res.json(result);
  } catch (err) {
    if (err instanceof ChatError) {
      return res.status(404).json({ error: err.message });
    }
    console.error('Chat failed:', err);
    if (isGeminiBusy(err)) {
      return res
        .status(503)
        .json({ error: 'The AI service is busy or out of quota. Please try again later.' });
    }
    res.status(500).json({ error: 'Something went wrong while answering. Please try again.' });
  }
}