import { config } from "../config/env.js";
import { runAgent } from "./agent.service.js";
import { embedQuery } from "./embedding.service.js";
import { searchChunks } from "./vectorstore.service.js";

const TOP_K = 6;
// Chunks scoring below this are treated as unrelated. Calibrated on observed
// scores (related ~0.70-0.78, unrelated ~0.51-0.54); re-check in evaluation.
const MIN_SCORE = 0.58;

// Errors we raise on purpose; their messages are safe to show to users.
export class ChatError extends Error {}

// Retrieve relevant chunks, then let the agent write a grounded, cited answer.
export async function answerQuestion(repoId, question) {
  if (!config.geminiChatModel) {
    throw new Error("GEMINI_CHAT_MODEL is not set in backend/.env");
  }

  const queryVector = await embedQuery(question);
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

  return runAgent({ repoId, question, excerpts: results });
}
