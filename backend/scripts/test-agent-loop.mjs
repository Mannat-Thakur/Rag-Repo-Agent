// Offline: a fake model and fake tools, so no Gemini, Qdrant or GitHub calls.
import assert from 'node:assert/strict';
import { runAgent } from '../src/services/agent.service.js';

const chunk = (relativePath, startLine, endLine) => ({
  relativePath, startLine, endLine, commitSha: 'abc123', score: 0.7, content: `code of ${relativePath}`,
});
const askTools = (...calls) => ({
  candidates: [{
    content: {
      role: 'model',
      parts: calls.map(([name, args], i) => ({
        functionCall: { id: `call-${i}`, name, args },
        thoughtSignature: 'signature',
      })),
    },
  }],
});
const say = (text) => ({ candidates: [{ content: { role: 'model', parts: [{ text }] } }] });

// Runs the agent with a scripted model and records every request it receives.
async function run(model, runTool = async () => ({ files: ['a.js'], totalMatches: 1 })) {
  const requests = [];
  const result = await runAgent({
    repoId: 'owner/repo',
    question: 'How does it work?',
    excerpts: [chunk('a.js', 1, 5), chunk('b.js', 1, 5)],
    generate: async (request) => {
      requests.push({ ...request, contents: [...request.contents] });
      return model(request, requests.length);
    },
    runTool,
  });
  return { ...result, requests };
}
const mode = (request) => request.config.toolConfig.functionCallingConfig.mode;
const wantsTools = askTools(['list_files', {}]);

// 1) simple question: one call, no tools
let r = await run(() => say('Answer [1]'));
assert.equal(r.requests.length, 1);
assert.equal(r.answer, 'Answer [1]');
assert.deepEqual(r.toolCalls, []);
console.log('ok: a simple question takes 1 model call and no tools');

// 2) a model that keeps asking for tools while it is allowed to
r = await run((request) => (mode(request) === 'NONE' ? say('Final answer') : wantsTools));
assert.equal(r.requests.length, 5);
assert.deepEqual(r.requests.map(mode), ['AUTO', 'AUTO', 'AUTO', 'AUTO', 'NONE']);
assert.equal(r.toolCalls.length, 4);
assert.equal(r.answer, 'Final answer');
console.log('ok: stops after 5 model calls; tool modes:', r.requests.map(mode).join(', '));

// 3) a misbehaving model that asks for tools even on the last call
let toolRuns = 0;
r = await run(() => wantsTools, async () => { toolRuns += 1; return { files: [] }; });
assert.equal(r.requests.length, 5);
assert.equal(toolRuns, 4);
assert.match(r.answer, /could not finish/);
console.log('ok: still stops at 5 if the model ignores that, and runs no tool on the last call');

// 4) a crashing tool becomes an error the model can read
const realError = console.error;
console.error = () => {}; // the crash below is expected
r = await run(
  (_, n) => (n === 1 ? wantsTools : say('Recovered')),
  async () => { throw new Error('secret internal detail'); },
);
console.error = realError;
const reply = r.requests[1].contents.at(-1).parts[0].functionResponse;
assert.deepEqual(reply.response, { error: 'The tool failed unexpectedly' });
assert.ok(!JSON.stringify(r).includes('secret internal detail'));
assert.equal(r.answer, 'Recovered');
console.log('ok: a crashing tool does not crash the loop or leak its message');

// 5) one shared source list, and the model turn is sent back unchanged
const turn = askTools(['search_code', { query: 'x' }], ['read_file', { path: 'c.js' }]);
r = await run((_, n) => (n === 1 ? turn : say('Done [3]')), async (name) =>
  name === 'search_code'
    ? { excerpts: [chunk('b.js', 1, 5)] } // already shown as [2]
    : { excerpts: [{ ...chunk('c.js', 1, 9), score: undefined }], totalLines: 9 });
const [, modelTurn, toolTurn] = r.requests[1].contents;
assert.equal(modelTurn, turn.candidates[0].content);
const given = toolTurn.parts.map((p) => p.functionResponse.response.output.excerpts[0].source);
assert.deepEqual(given, ['[2]', '[3]']);
assert.deepEqual(r.sources.map((s) => `${s.n} ${s.relativePath}`), ['1 a.js', '2 b.js', '3 c.js']);
assert.equal(r.sources[2].url, 'https://github.com/owner/repo/blob/abc123/c.js#L1-L9');
console.log('ok: [n] matches sources across excerpts and tools, thought signatures are kept');

// 6) too many tools at once
toolRuns = 0;
r = await run(
  (_, n) => (n === 1 ? askTools(...Array(8).fill(['list_files', {}])) : say('Done')),
  async () => { toolRuns += 1; return { files: [] }; },
);
assert.equal(toolRuns, 5);
assert.equal(r.requests[1].contents.at(-1).parts.length, 8); // every call still gets a reply
console.log('ok: at most 5 tools run per model call');

// 7) an empty reply (e.g. blocked output)
const realWarn = console.warn;
console.warn = () => {};
r = await run(() => ({ candidates: [{ finishReason: 'SAFETY' }] }));
console.warn = realWarn;
assert.match(r.answer, /could not finish/);
console.log('ok: an empty model reply gives a clear message');

// 8) citations always get one number per bracket, but code is left alone
const citations = [
  ['Uses A [1, 7].', 'Uses A [1][7].'],
  ['Uses A [1,2, 3] and B [4].', 'Uses A [1][2][3] and B [4].'],
  ['Uses A [8], [12].', 'Uses A [8][12].'],
  ['Already fine [1][7].', 'Already fine [1][7].'],
  ['Call `f([1, 7])` [1, 2].', 'Call `f([1, 7])` [1][2].'],
  ['```js\nconst a = [1, 7];\n```\nSee [1, 2].', '```js\nconst a = [1, 7];\n```\nSee [1][2].'],
];
for (const [text, expected] of citations) {
  assert.equal((await run(() => say(text))).answer, expected);
}
console.log('ok: citations look like [1][7], and arrays in code are unchanged');

console.log('\nAll checks passed');
