import { getChatModel } from "../config/gemini.ts";
import {
  deleteSession,
  getRepo,
  getSession,
  listMessages,
  recentMessages,
  saveExchange,
  type ChatSession,
  type Message,
  type Repo,
} from "../db/queries.ts";
import type { ChatAnswer } from "../types.ts";
import { runAgent } from "./agent.service.ts";
import { embedQuery } from "./embedding.service.ts";
import {
  buildHistory,
  HISTORY_MESSAGES,
  rewriteQuestion,
  type HistoryEntry,
} from "./followup.service.ts";
import { searchChunks } from "./vectorstore.service.ts";

const TOP_K = 6;
// Chunks scoring below this are treated as unrelated. Calibrated on observed
// scores (related ~0.70-0.78, unrelated ~0.51-0.54); re-check in evaluation.
const MIN_SCORE = 0.58;

const UUID_PATTERN = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

interface ChatRequest {
  repoId: string;
  sessionId?: unknown; // sent by the user, checked in findSession
  question: string;
  onRewrite?: (standaloneQuestion: string) => void;
}

// null when the chat could not be saved.
type SavedChatAnswer = ChatAnswer & { sessionId: string | null };

interface SavedChat {
  sessionId: string;
  repoId: string;
  createdAt: Date;
  messages: Omit<Message, "id">[];
}

// Errors we raise on purpose; their messages are safe to show to users.
export class ChatError extends Error {}

// PostgreSQL could not be reached. The original error is in `cause`.
export class ChatUnavailableError extends Error {}

// Retrieve relevant chunks, then let the agent write a grounded, cited answer.
// For a follow-up, the search uses standaloneQuestion: a question like "where is it
// used?" does not contain the words that would find the right code.
export async function answerQuestion(
  repoId: string,
  question: string,
  {
    standaloneQuestion = question,
    history = [],
  }: { standaloneQuestion?: string; history?: HistoryEntry[] } = {},
): Promise<ChatAnswer> {
  getChatModel(); // stop here if it is not set, before using any quota

  const queryVector = await embedQuery(standaloneQuestion);
  const found = await searchChunks(repoId, queryVector, TOP_K);

  if (found.length === 0) {
    throw new ChatError(
      "No indexed content found for this repository. Ingest it first.",
    );
  }

  // keep only chunks that are actually related to the question
  const results = found.filter((r) => r.score >= MIN_SCORE);
  if (results.length === 0) {
    return {
      answer:
        "I could not find anything in this repository related to that question.",
      sources: [],
      toolCalls: [],
    };
  }

  return runAgent({
    repoId,
    question,
    standaloneQuestion,
    history,
    excerpts: results,
  });
}

// PostgreSQL rejects anything that is not a UUID with an error, so check first.
async function findSession(sessionId: unknown): Promise<ChatSession | null> {
  if (typeof sessionId !== "string" || !UUID_PATTERN.test(sessionId)) return null;
  return getSession(sessionId);
}

// Answer a question and save it. Without a sessionId, this starts a new chat.
// onRewrite lets a script see the rewritten question.
export async function chatWithRepo({
  repoId,
  sessionId = null,
  question,
  onRewrite = () => {},
}: ChatRequest): Promise<SavedChatAnswer> {
  // Check the database first: if it is down, we stop before using Gemini quota.
  let repo: Repo | null;
  let session: ChatSession | null;
  let history: HistoryEntry[] = [];
  try {
    [repo, session] = await Promise.all([
      getRepo(repoId),
      sessionId === null ? null : findSession(sessionId),
    ]);
    if (repo && session?.repoId === repoId) {
      history = buildHistory(await recentMessages(session.id, HISTORY_MESSAGES));
    }
  } catch (err) {
    throw new ChatUnavailableError("PostgreSQL is unavailable", { cause: err });
  }

  if (!repo) {
    throw new ChatError(
      "This repository has to be ingested first. If you ingested it before, please ingest it again.",
    );
  }
  // The same message for an unknown session and one of another repo, so nobody
  // can find out which sessions exist.
  if (sessionId !== null && session?.repoId !== repoId) {
    throw new ChatError("Chat session not found");
  }

  // The first question of a chat has no history and costs no extra model call.
  const standaloneQuestion = await rewriteQuestion(question, history);
  if (history.length > 0) onRewrite(standaloneQuestion);
  const result = await answerQuestion(repoId, question, { standaloneQuestion, history });

  // Save the user's own words, not the rewritten question.
  // The answer is already paid for, so a failure to save must not lose it.
  let savedId = session?.id ?? null;
  try {
    savedId = await saveExchange({ sessionId: savedId, repoId, question, ...result });
  } catch (err) {
    console.error("Answer could not be saved:", err);
  }
  return { ...result, sessionId: savedId };
}

// Load one chat with its messages, or null if there is no such session.
export async function loadChat(sessionId: string): Promise<SavedChat | null> {
  const session = await findSession(sessionId);
  if (!session) return null;
  const messages = await listMessages(session.id);
  return {
    sessionId: session.id,
    repoId: session.repoId,
    createdAt: session.createdAt,
    // leave out the message ids: they count up over everyone's chats
    messages: messages.map(({ role, content, sources, toolCalls, createdAt }) => ({
      role, content, sources, toolCalls, createdAt,
    })),
  };
}

// Returns true if the session existed.
export async function deleteChat(sessionId: string): Promise<boolean> {
  return UUID_PATTERN.test(sessionId) && deleteSession(sessionId);
}
