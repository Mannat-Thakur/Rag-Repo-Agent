import type { Request, Response } from 'express';
import type { ErrorResponse, SavedChatResponse } from '../api-types.ts';
import { deleteChat, loadChat } from '../services/chat.service.ts';

type SessionRequest = Request<{ sessionId: string }>; // from the URL

const NOT_FOUND: ErrorResponse = { error: 'Chat session not found' };

// Both endpoints only use PostgreSQL, so any error here means it is unavailable.
function chatsUnavailable(res: Response<ErrorResponse>, err: unknown): void {
  console.error('Chat storage unavailable:', err);
  res.status(503).json({ error: 'Chats are temporarily unavailable. Please try again later.' });
}

export async function getChat(req: SessionRequest, res: Response<SavedChatResponse | ErrorResponse>) {
  try {
    const chat = await loadChat(req.params.sessionId);
    if (!chat) return res.status(404).json(NOT_FOUND);
    res.json({
      ...chat,
      createdAt: chat.createdAt.toISOString(),
      messages: chat.messages.map((message) => ({
        ...message,
        createdAt: message.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    chatsUnavailable(res, err);
  }
}

export async function removeChat(req: SessionRequest, res: Response<ErrorResponse>) {
  try {
    const deleted = await deleteChat(req.params.sessionId);
    if (!deleted) return res.status(404).json(NOT_FOUND);
    res.status(204).end();
  } catch (err) {
    chatsUnavailable(res, err);
  }
}
