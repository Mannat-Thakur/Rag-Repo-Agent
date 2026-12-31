// Real Gemini, Qdrant and PostgreSQL: uses Gemini quota (up to 17 chat calls, usually far fewer).
// Ingest https://github.com/expressjs/morgan first, through POST /ingest.
import { pool } from '../src/db/pool.ts';
import { chatWithRepo, deleteChat, loadChat } from '../src/services/chat.service.js';

const repoId = 'expressjs/morgan';
const questions = [
  'What does the skip option do?',
  'Show me an example of that',
  'Where is it checked in the code?',
];

let sessionId = null;
try {
  for (const question of questions) {
    console.log(`\n${'='.repeat(70)}\nQUESTION: ${question}`);
    let rewritten = '(first question, not rewritten)';
    const startedAt = Date.now();
    const result = await chatWithRepo({
      repoId, sessionId, question, onRewrite: (text) => { rewritten = text; },
    });
    const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
    if (!result.sessionId) throw new Error('The chat was not saved, so there is nothing to follow up on');
    sessionId = result.sessionId;

    console.log(`REWRITTEN: ${rewritten}\n\n${result.answer}\n\nTime: ${seconds}s`);
    console.log(`Tool calls: ${result.toolCalls.map((t) => `${t.name}(${JSON.stringify(t.args)})`).join(', ') || 'none'}`);
    console.log('Sources:');
    for (const s of result.sources) {
      console.log(`  [${s.n}] ${s.relativePath}:${s.startLine}-${s.endLine} (${s.score?.toFixed(4) ?? 'read_file'})`);
    }
  }
  const { messages } = await loadChat(sessionId);
  console.log('\nSaved questions:', messages.filter((m) => m.role === 'user').map((m) => m.content));
} catch (err) {
  console.error('FAILED:', err.message.slice(0, 700));
  process.exitCode = 1;
} finally {
  if (sessionId) await deleteChat(sessionId); // leave no test chat behind
  await pool.end();
}
