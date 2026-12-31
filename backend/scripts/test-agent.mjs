// Real Gemini, Qdrant and GitHub: uses Gemini quota (up to 5 chat calls per question).
// The free tier allows 5 chat calls per minute, so this waits when it hits that limit.
// Run one question by number: node scripts/test-agent.mjs 4
import { answerQuestion } from '../src/services/chat.service.ts';
import { embedQuery } from '../src/services/embedding.service.ts';
import { searchChunks } from '../src/services/vectorstore.service.ts';

const repoId = 'mannat-thakur/rag-repo-agent';
const questions = [
  'How are repository files filtered before ingestion?',
  'Which files are in backend/src/services and what does each one do?',
  'What happens from POST /ingest until the vectors are stored?',
  'What does this project do?',
  'What is the capital of France?',
];

const MAX_ATTEMPTS = 3;
const only = Number(process.argv[2]);
const selected = only ? questions.slice(only - 1, only) : questions;

// Ask once; if the per-minute quota is used up, wait and ask again.
// Only the successful attempt is timed.
async function ask(question) {
  for (let attempt = 1; ; attempt++) {
    const startedAt = Date.now();
    try {
      const result = await answerQuestion(repoId, question);
      return { ...result, seconds: ((Date.now() - startedAt) / 1000).toFixed(1) };
    } catch (err) {
      const perMinuteLimit = err.status === 429 && !err.message.includes('PerDay');
      if (!perMinuteLimit || attempt === MAX_ATTEMPTS) throw err;
      console.log('(per-minute quota reached, waiting 60s)');
      await new Promise((resolve) => setTimeout(resolve, 60000));
    }
  }
}

for (const question of selected) {
  console.log(`\n${'='.repeat(70)}\nQUESTION: ${question}`);
  try {
    // measured separately, because rejected questions return no sources
    const [top] = await searchChunks(repoId, await embedQuery(question), 1);
    console.log(`Top retrieval score: ${top?.score.toFixed(4) ?? 'none'} (gate: 0.58)`);

    const { answer, sources, toolCalls, seconds } = await ask(question);

    console.log(`\n${answer}\n\nTime: ${seconds}s\nTool calls: ${toolCalls.length}`);
    for (const t of toolCalls) {
      console.log(`  ${t.name}(${JSON.stringify(t.args)})${t.error ? ` -> ${t.error}` : ''}`);
    }
    console.log(`Sources: ${sources.length}`);
    for (const s of sources) {
      const score = s.score?.toFixed(4) ?? 'read_file';
      console.log(`  [${s.n}] ${s.relativePath}:${s.startLine}-${s.endLine} (${score})`);
    }
  } catch (err) {
    console.log('FAILED:', err.message.slice(0, 700));
    process.exitCode = 1;
  }
}
