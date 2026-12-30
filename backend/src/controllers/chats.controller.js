import { deleteChat, loadChat } from '../services/chat.service.js';

const NOT_FOUND = { error: 'Chat session not found' };

// Both endpoints only use PostgreSQL, so any error here means it is unavailable.
function chatsUnavailable(res, err) {
  console.error('Chat storage unavailable:', err);
  res.status(503).json({ error: 'Chats are temporarily unavailable. Please try again later.' });
}

export async function getChat(req, res) {
  try {
    const chat = await loadChat(req.params.sessionId);
    if (!chat) return res.status(404).json(NOT_FOUND);
    res.json(chat);
  } catch (err) {
    chatsUnavailable(res, err);
  }
}

export async function removeChat(req, res) {
  try {
    const deleted = await deleteChat(req.params.sessionId);
    if (!deleted) return res.status(404).json(NOT_FOUND);
    res.status(204).end();
  } catch (err) {
    chatsUnavailable(res, err);
  }
}
