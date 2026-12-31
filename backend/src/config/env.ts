import dotenv from "dotenv";
dotenv.config();

function positiveInteger(name: string, fallback: number): number {
  const value = Number(process.env[name] || fallback);
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${name} must be a whole number, 1 or higher`);
  }
  return value;
}

export const config = {
  port: process.env.PORT || 5000,
  trustProxy: process.env.TRUST_PROXY ? Number(process.env.TRUST_PROXY) : 0,
  tmpCloneDir: process.env.TMP_CLONE_DIR || "./tmp/cloned-repos",
  geminiApiKey: process.env.GEMINI_API_KEY,
  geminiChatModel: process.env.GEMINI_CHAT_MODEL,
  // The free tier allows 100 a minute; 80 leaves room for chat questions.
  embedChunksPerMinute: positiveInteger("EMBED_CHUNKS_PER_MINUTE", 80),
  // The free tier allows 1,000 embedded chunks a day, so one repo cannot use it all.
  maxChunksPerRepo: positiveInteger("MAX_CHUNKS_PER_REPO", 800),
  qdrantUrl: process.env.QDRANT_URL || "http://localhost:6333",
  qdrantApiKey: process.env.QDRANT_API_KEY,
  // 127.0.0.1, not localhost: Docker only opens the port on that address.
  redisUrl: process.env.REDIS_URL || "redis://127.0.0.1:6379",
  // The local database from docker-compose.yml.
  databaseUrl: process.env.DATABASE_URL || "postgresql://rag:rag@127.0.0.1:5432/rag_repo_agent",
  ingestQueueName: process.env.INGEST_QUEUE_NAME || "ingest",
  ingestRetryDelayMs: positiveInteger("INGEST_RETRY_DELAY_MS", 30000),
  mongodbUri: process.env.MONGODB_URI,
};
