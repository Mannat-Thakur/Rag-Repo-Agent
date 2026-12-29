import { answerQuestion } from '../src/services/chat.service.js';

const repoId = 'mannat-thakur/rag-repo-agent';
const questions = [
  'How are repository files filtered before ingestion?',
  'What is the capital of France?',
];

for (const question of questions) {
  console.log('\nQUESTION:', question);
  const { answer, sources } = await answerQuestion(repoId, question);
  console.log(answer);
  console.log('Sources:');
  for (const s of sources) {
    console.log(`  [${s.n}] ${s.relativePath}:${s.startLine}-${s.endLine} (${s.score?.toFixed(4) ?? 'read_file'})`);
  }
}