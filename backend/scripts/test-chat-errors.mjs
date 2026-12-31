// Offline: the real /chat route and Gemini SDK talk to a fake Gemini server on
// this machine. Qdrant and PostgreSQL are faked. No Gemini quota is used.
// Run with: node --experimental-test-module-mocks scripts/test-chat-errors.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import { mock } from 'node:test';
import express from 'express';

const listen = (handler) =>
  new Promise((resolve) => {
    const server = http.createServer(handler).listen(0, '127.0.0.1', () => resolve(server));
  });
const urlOf = (server) => `http://127.0.0.1:${server.address().port}`;

// The fake Gemini picks its reply from the word it finds in the question.
const generateCalls = {};
const fakeGemini = await listen(async (req, res) => {
  let body = '';
  for await (const part of req) body += part;
  const scenario = /case-(\w+)/.exec(body)[1];
  const send = (status, data) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  const fail = (status) => send(status, { error: { code: status, message: 'raw Gemini detail' } });

  if (req.url.toLowerCase().includes('embed')) {
    if (scenario === 'embed429') return fail(429);
    return send(200, { embeddings: [{ values: [scenario === 'qdrant503' ? 1 : 0] }] });
  }
  generateCalls[scenario] = (generateCalls[scenario] ?? 0) + 1;
  if (scenario !== 'ok') return fail(Number(scenario));
  return send(200, { candidates: [{ content: { role: 'model', parts: [{ text: 'Yes [1, 2].' }] } }] });
});

// Set before the app loads. dotenv does not override existing variables, so the
// real key is never used here.
process.env.GEMINI_API_KEY = 'fake-key';
process.env.GEMINI_CHAT_MODEL = 'fake-model';
process.env.GOOGLE_GEMINI_BASE_URL = urlOf(fakeGemini);

const chunk = { relativePath: 'a.js', startLine: 1, endLine: 2, commitSha: 'abc', score: 0.7, content: 'x' };
mock.module('../src/services/vectorstore.service.ts', {
  namedExports: {
    searchChunks: async (_repoId, [flag]) => {
      if (flag === 1) throw Object.assign(new Error('raw Qdrant detail'), { status: 503 });
      return [chunk, { ...chunk, relativePath: 'b.js' }];
    },
    getIndexedFiles: async () => new Map(),
  },
});
mock.module('../src/db/queries.ts', {
  namedExports: {
    getRepo: async (id) => ({ id }),
    getSession: async () => null,
    saveExchange: async () => 'saved-session',
    listMessages: async () => [],
    recentMessages: async () => [],
    deleteSession: async () => false,
  },
});
const { default: chatRoutes } = await import('../src/routes/chat.routes.ts');
const { isGeminiBusy } = await import('../src/config/gemini.ts');
const app = await listen(express().use(express.json()).use('/chat', chatRoutes));

async function ask(scenario) {
  const response = await fetch(`${urlOf(app)}/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ repoId: 'owner/repo', question: `case-${scenario}` }),
  });
  return { status: response.status, body: await response.json() };
}

const BUSY = /AI service is busy or out of quota/;
const GENERIC = /Something went wrong/;
const expected = [
  ['429', 503, BUSY],
  ['503', 503, BUSY],
  ['504', 503, BUSY],
  ['embed429', 503, BUSY], // quota error while embedding the question
  ['400', 500, GENERIC], // our own bad request is not "busy"
  ['qdrant503', 500, GENERIC], // a database error must not blame the AI service
];

const realError = console.error;
console.error = () => {}; // the server logs these failures; expected here
try {
  // embedding retries wait up to 15s, so run every case at the same time
  const results = await Promise.all(expected.map(([scenario]) => ask(scenario)));
  results.forEach(({ status, body }, i) => {
    const [scenario, wantStatus, wantMessage] = expected[i];
    assert.equal(status, wantStatus, scenario);
    assert.match(body.error, wantMessage, scenario);
    assert.ok(!body.error.includes('raw'), 'internal details must not leak');
    console.log(`ok: ${scenario.padEnd(9)} -> ${status} "${body.error}"`);
  });

  assert.equal(generateCalls['503'], 3);
  assert.equal(generateCalls['429'], 1);
  console.log('ok: a 503 is tried 3 times, a 429 only once');

  assert.ok(isGeminiBusy(new DOMException('This operation was aborted', 'AbortError')));
  console.log('ok: our own 60s timeout also counts as busy');

  const good = await ask('ok');
  assert.equal(good.status, 200);
  assert.equal(good.body.answer, 'Yes [1][2].');
  console.log('ok: a normal answer still returns 200, with citations as [1][2]');
  console.log('\nAll checks passed');
} finally {
  console.error = realError;
  for (const server of [app, fakeGemini]) {
    server.closeAllConnections();
    server.close();
  }
}
