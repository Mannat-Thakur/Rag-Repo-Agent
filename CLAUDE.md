# RAG Repo Agent
 
A user pastes a public GitHub repo URL and asks questions about it. Answers come
only from that repo's code, with links to the exact lines that were used.
This is a portfolio project, so the owner must be able to explain every part in an interview.
 
## How to work with me
- Teach as you build: explain the concept and the reason before writing code.
- One small step at a time. Show me what you plan to change and wait for my OK.
- After each step, tell me the command that checks it and what output to expect.
- Prefer real test output over assumptions. If something is untested, say so.
- Make small commits with messages like `feat(backend): ...`. Ask before you commit or push.
- Never read, print or commit `backend/.env`.
 
## Environment
- Windows, Git Bash, VS Code, Node 24.
- Run backend scripts from `backend/`, because `.env` and the temp clone folder are relative to it.
- Ingestion clones from GitHub, so it only sees code that has been pushed.
 
```bash
cd backend
npm run dev                      # API server on port 5000
npm run worker                   # ingestion worker, needed for /ingest. Use a second terminal
npm run worker:dev               # same, but restarts when the code changes
npm run typecheck                # check the TypeScript files. Prints no errors if all is well
npm run migrate                  # run new database migrations
npm run migrate:undo             # undo the latest one. Deletes the data in its tables
node scripts/test-chunking.mjs   # no Gemini calls
node scripts/test-ingest.mjs     # real pipeline, uses Gemini quota
node scripts/test-chat.mjs       # uses Gemini quota
node scripts/test-agent-tools.mjs # one Gemini embedding call
node scripts/test-agent-loop.mjs # fake model, no Gemini calls
node --experimental-test-module-mocks scripts/test-chat-errors.mjs # fake Gemini server, no quota
node scripts/test-embed-pacing.mjs # fake clock, no Gemini calls
node scripts/test-redis.mjs      # restarts the Redis container, no Gemini calls
node scripts/test-ingest-queue.mjs # real Redis, fake ingestion, no Gemini calls
node --experimental-test-module-mocks scripts/test-reingest.mjs # real Qdrant, fake embeddings
node scripts/test-clone-cleanup.mjs # temp folder only, offline
node scripts/test-database.mjs   # real PostgreSQL, separate test database
node --experimental-test-module-mocks scripts/test-chat-sessions.mjs # real PostgreSQL and Redis, fake agent
node --experimental-test-module-mocks scripts/test-history.mjs # fake Gemini server, offline
node scripts/test-followup.mjs   # real Gemini, 3 questions. Needs expressjs/morgan ingested
node scripts/test-agent.mjs      # real Gemini, heavy on quota. Add 1-5 to run one question
node scripts/fake-ingest-server.mjs # API on port 5001 with a fake ingestion, to try the website
```
 
The website has its own folder. It needs the API, and the worker to finish an ingestion:

```bash
cd frontend
npm run dev                      # website on port 3000
npm run typecheck                # creates the route types, then checks the TypeScript
npm run lint                     # ESLint. Prints nothing if all is well
npm run build                    # production build. Downloads the Google Fonts
```

Redis and PostgreSQL run in Docker. Run these from the repo root, with Docker Desktop running:

```bash
docker compose up -d --wait      # start both and wait until they are healthy
docker compose ps                # check its status
docker compose down              # stop them, keep the data. Adding -v deletes the data
```

There is no automated test suite yet, only the scripts in `backend/scripts/`.
 
## Architecture
Express 5, TypeScript, ES modules. Node runs the `.ts` files directly, so there is no build step.
The scripts in `backend/scripts/` are still JavaScript. `src/types.ts` has the types that several
files share, and `src/api-types.ts` has every API request and response. In `backend/src/services/`:
- `github.service.ts`: shallow clone, file filtering, cleanup, commit SHA
- `chunking.service.ts`: line-based chunks (max 700 chars) with exact line numbers
- `embedding.service.ts`: `gemini-embedding-001`, 3072 dimensions, batches of up to 50. Ingestion embeds at
  most `EMBED_CHUNKS_PER_MINUTE` chunks (default 80) in any 60 seconds. Chat questions skip that
  queue
- `vectorstore.service.ts`: Qdrant Cloud, one collection `repo_chunks`, always filtered by `repoId`
- `ingest.service.ts`: validate URL, clone, filter, chunk, embed, delete old data, store
- `ingest-queue.service.ts`: BullMQ queue, used by the API to add jobs and read their status
- `chat.service.ts`: retrieve top 6, drop chunks scoring under 0.58, hand the rest to the agent.
  Also checks the session and saves the chat
- `followup.service.ts`: prepares the chat history and rewrites follow-up questions
- `citations.ts`: puts citations in one format, and removes them from the history
- `agent.service.ts`: the agent loop, numbered sources and the final answer with citations
- `agent-tools.service.ts`: the agent's read-only tools

Two processes share Redis: the API (`src/app.ts`) only adds ingestion jobs, and the worker
(`src/worker.ts`, `src/workers/ingest.worker.ts`) runs them.

PostgreSQL code is in `backend/src/db/`: `queries.ts` has every query and the row types,
`migrations/` has the tables as SQL files, `pool.ts` the connections, `migrate.ts` the migration runner.
 
Endpoints: `POST /ingest`, `GET /ingest/:jobId`, `POST /chat`,
`GET /chats/:sessionId`, `DELETE /chats/:sessionId`, `GET /health`.
The chat model name comes from `GEMINI_CHAT_MODEL` in `.env`.
 
### Website
Next.js 16 (App Router), TypeScript and Tailwind 4, in `frontend/src/`:
- `app/`: pages only. Keep them short: they put components together. `layout.tsx` loads the fonts,
  `globals.css` has every colour and font
- `components/layout/`: `Header`, `Logo`
- `components/ui/`: `Button`, `TextInput`, `ErrorMessage`. They know nothing about repos
- `components/home/`: `RepoForm` (owns the state), `ExampleRepos`, `ExampleAnswer`
- `components/reading/`: `ReadingScreen` (follows the job and picks what to show), `ReadingTitle`,
  `StepList`, `Step`, `CheckMark`, `ProgressBar`, `FailedJob`, `UnknownJob`, `ReadingProblem`,
  `OfflineNotice`
- `components/code/`: `CodeViewer`, which the Chat screen will reuse
- `lib/`: `api.ts` has every backend call, `repo-url.ts` checks the link, `use-ingest-status.ts`
  asks for progress, `reading-steps.ts` turns a job into the words on the screen

## Rules to keep
- Repo content, user input and model tool arguments are all untrusted.
- Rebuild clone URLs from the parsed owner and repo. Never pass user input to git.
- Every vector search must filter by `repoId`.
- Unexpected errors are logged on the server and shown to users as a generic message.
- All SQL lives in `backend/src/db/`. Values are always `$1, $2` parameters, never joined into the SQL.
- TypeScript: no `any`, and no `!` or `as` just to silence an error. Use `unknown` and check the value.
- Import files with their real extension (`./env.ts`), and types with `import type`.
- Node only strips types and never checks them, so run `npm run typecheck` after every change.
- If a migration changes a table, update the row types in `queries.ts` too.
- Never edit a migration that has been pushed. Add a new one.
- Line numbers are carried through chunking, never found by searching text afterwards.
 
## Fix first
Both are done:
- [x] `listRelevantFiles` skips symlinks, so a malicious repo cannot expose the server's `.env`.
- [x] `ingest.service.ts` throws `IngestError` in all 5 places, so users see the real reason
      instead of "internal error".
 
## Roadmap
- [x] Ingestion pipeline, `/ingest`, `/chat`, Qdrant keep-alive workflow
- [x] A: rate limiting, commit-pinned source links
- [x] B: agent with tools
- [x] C: BullMQ + Redis job queue. Large repo test passed: express-rate-limit, 630 chunks,
      completed on the first attempt. Express makes about 1,369 chunks, over the limit of 800.
      Step 1 done: Redis in `docker-compose.yml`, `REDIS_URL` in `env.ts`.
      Step 2 done: BullMQ queue and a separate worker. The crash test
      passed
- [x] D: database for repos, chat sessions and messages (PostgreSQL, `pg`, `node-pg-migrate`).
      Step 1 done: PostgreSQL in `docker-compose.yml`, tables, migration, queries.
      Step 2 done: chats are saved, loaded and deleted through the API.
      Step 3 done: follow-up questions
- [x] TypeScript: convert the backend, one folder at a time.
      Step 1 done: strict `tsconfig.json`, `npm run typecheck`, `src/config` and `src/db`.
      Step 2 done: shared types and `src/services`.
      Step 3 done: API types and the rest of `src`. No JavaScript is left there
- [ ] E: frontend in Next.js (App Router) + TypeScript.
      Step 1 done: setup and the Home screen.
      Step 2 done: the Reading screen, and progress details in `GET /ingest/:jobId`.
      Still to do: the Chat screen. `/chat/<owner>/<repo>` is only a placeholder
- [ ] F: Docker, docker-compose, CI
- [ ] G: deploy the backend (Render, Frankfurt, near Qdrant) and the frontend (Vercel)
- [ ] H: evaluation (precision@k, latency) and README with architecture diagram
 
### Phase B design
- Done: the three tools, in `agent-tools.service.ts`. `createAgentTools(repoId)` fixes the repo and
  returns `runTool(name, args)`.
- Done: the loop, in `agent.service.ts`. `chat.service.ts` keeps retrieval and the relevance gate,
  then calls it.
- Read-only tools: `search_code(query)`, `list_files(prefix)`, `read_file(path, start_line, end_line)`.
- `read_file` only accepts indexed paths and reads from GitHub at the indexed commit SHA.
- At most 5 model calls per question. Tools are off on the last call, so it must answer.
- At most 5 tool calls run per model call. A 503 from Gemini is retried twice, a 429 is not.
- Excerpts and tool results share one numbered source list, so `[n]` always matches `sources`.
- Send the model's function-call turn back unchanged, because it carries thought signatures.
- Return `toolCalls` in the response. Simple questions should need no tool calls.
- Decided: keep the 0.58 gate. It is only a cheap first filter, not the final judge. An unrelated
  question can pass it (seen at 0.59), and then the agent declines to answer.
- Citations always look like `[1][7]`. The prompt asks for it and `agent.service.ts` enforces it,
  leaving code untouched.
- When Gemini returns 429, 503 or 504, or times out, `/chat` answers 503 with a "busy or out of
  quota" message. A failed ingestion job shows the same message.
- Embedding free tier: 100 requests a minute, and each chunk seems to count as one. On a 429,
  ingestion waits as long as Gemini asks (up to 2 minutes, 5 attempts per batch), but gives up at
  once on a daily limit. Scripts and the worker do not share the limit, so don't ingest in both.
- `gemini-3.5-flash` allowed only 5 chat calls per minute and 20 per day in testing. See "Free tier
  daily limits" for the current numbers.
 
### Phase C design
- One job at a time across all workers (BullMQ global concurrency), because of the embedding quota.
- A repo that is already queued or running returns the existing job. BullMQ deduplicates by `repoId`.
- 3 attempts per job, waiting 30s, then 60s. No retry for an `IngestError`, a daily quota or a
  rejected request.
- The worker marks messages that are safe for users. The API replaces any unmarked error, such as
  BullMQ's own, with the generic message.
- If Redis is down, both `/ingest` endpoints answer 503 within about 4 seconds.
- Completed jobs are deleted after 1 day and failed ones after 7, when a later job finishes.
- The worker saves an `IngestProgress` object with the job after every step and batch. The API turns
  it into the fields of `IngestStatusResponse`. The numbers are `null` until they are known.
- The time left is an estimate from the embedder, which knows the limit per minute. It exists only
  while embedding, because that is nearly all of the time.
- On Ctrl+C or SIGTERM the worker finishes its job, for up to 25 seconds. An unfinished job runs
  again from the start on the next worker, usually after 30 to 60 seconds.

- A repo may have at most `MAX_CHUNKS_PER_REPO` chunks (default 800). Larger repos fail before any
  embedding, so one repo cannot use up the day's quota.
- Ingesting a repo again reuses the stored vector of every chunk whose text is unchanged. New chunks
  are stored before old ones are deleted, so a failure never loses stored vectors. Vectors embedded
  just before a failure are not stored yet, so a retry embeds those again.
- When a worker starts, it deletes clones over 24 hours old whose process is no longer running.

### Phase D design
- Decided: the `pg` driver with plain SQL, and `node-pg-migrate` with SQL files. Not Prisma, because
  Prisma 8 needs TypeScript, and this backend was plain JavaScript then. It is
  TypeScript now, but plain SQL stays: it is simple enough for three tables.
- `repos`: the id is `owner/repo` in lowercase, the same as `repoId` in Qdrant.
- `chat_sessions`: random UUIDs, because there are no accounts and the id is the only protection.
- `messages`: `sources` and `tool_calls` are JSON arrays. Order by `id`, not by time.
- Deleting a session deletes its messages. A repo that has chats cannot be deleted.
- The worker saves the `repos` row after ingestion. Scripts that call `ingestRepo` directly do not.
  A repo without a row gets a 404 that asks the user to ingest it again.
- `POST /chat` takes an optional `sessionId` and returns one. The question, the answer and a new
  session are saved in one transaction, only after the answer is ready.
- The database is checked before any Gemini call. If it is down, `/chat` and `/chats` answer 503. If
  only saving fails, the user still gets the answer. `sessionId` is then `null` for a new chat.
- An unknown session and a session of another repo give the same 404. Never add a route that lists
  sessions: knowing the id is the only protection.
- Follow-ups: if the session has messages, one extra model call rewrites the question so it makes
  sense on its own. The search uses the rewrite. The agent gets the original, the rewrite and the
  history. A first question skips this.
- History is the last 3 exchanges, answers cut to 1,500 characters, without old citations, because
  their numbers restart with every answer. It is sent as JSON and treated as untrusted data.
- The rewrite gets one attempt of 10 seconds. If it fails, the original question is used. Only the
  user's original words are saved.
- `DATABASE_URL` defaults to the local database, so `.env` does not need it.

### Free tier daily limits
- Embeddings: 1,000 chunks a day. Chat uses the same quota: one per question, plus one per
  `search_code` call.
- Chat: 500 calls a day on `gemini-3.5-flash-lite`. One question can use up to 5, or 6
  for a follow-up.

### TypeScript design
- Node 24 removes the types and runs the rest. `tsc` only checks, and never writes files.
- `erasableSyntaxOnly` forbids syntax that needs a build step, such as enums.
- The typecheck covers `src/` only, not the `.mjs` scripts.
- `src/api-types.ts` must not import server-only code, because the website will use the same types.
- A request body is `Unchecked<...>`: the field names are known, but every value is `unknown`.
- Dates are `Date` in the backend and text in the API. The controller converts them.
- nodemon runs `.ts` files with `ts-node` by default. `nodemon.json` tells it to use `node`.
- `pool.query<Repo>()` is a promise by us, not a check: TypeScript cannot see the database. The two
  `as` casts in `vectorstore.service.ts` are the same kind of promise about Qdrant.
- The model's tool arguments are `unknown`, so TypeScript refuses to use them before a real check.

### Phase E notes
- `docs/website-design.html` is the approved design. Use it as a reference, never import it.
- One component per file, with one job and typed props. Create folders and files only when needed.
- Colours and fonts are only in `globals.css`. Tailwind's own colours are switched off there, so a
  class like `bg-red-500` does nothing. The only exception is `icon.svg`, the browser tab icon.
- `"use client"` only where it is needed (state, clicks). `RepoForm` and `ReadingScreen` have it, and
  everything they import runs in the browser too.
- Import only types from the backend, with `import type`, and only in `lib/api.ts`.
- `NEXT_PUBLIC_API_URL` is the backend address, `http://localhost:5000` by default. It is built into
  the JavaScript, so changing it needs a new build. It is public: never put a secret in it.
- The Reading screen asks for progress every 2.5 seconds, always after the previous answer. It stops
  when the job ends or the page closes, and pauses while the tab is hidden.
- The job lives in the backend, so the address `/read/<jobId>` is all the website has to remember.
- "About 80 a minute" on the Reading screen is fixed text. Change it with `EMBED_CHUNKS_PER_MINUTE`.
- The design has no error colour, so error messages use an icon in the accent colour.
- Express stays the backend. Use the types in `backend/src/api-types.ts` for its requests and responses.
- The browser calls Express directly, so rate limiting sees real client IPs.
 
## Known documentation gaps
None known. `README.md` and `docs/architecture.md` describe only what is built and list the rest
under "Planned". The app indexes these files, so update them as phases are finished.
 