# Architecture

This page describes what is built. Everything else is under [Planned](#planned).

## Overview

```text
POST /ingest -> job queue in Redis -> worker
worker       -> clone -> filter files -> chunk -> embed -> store in Qdrant
POST /chat   -> check repo and session -> rewrite follow-up -> embed question -> search Qdrant -> relevance gate
             -> agent -> save chat -> cited answer
```

The backend has two processes: an Express 5 API and an ingestion worker. The
code for each step is in `backend/src/services/`.

It is written in TypeScript. `src/types.ts` has the types that several files share, and
`src/api-types.ts` has every API request and response.

## Ingestion

`POST /ingest` checks the URL, adds a job to a BullMQ queue in Redis and returns
the job ID. `GET /ingest/:jobId` reports progress. The worker (`src/worker.ts`)
takes one job at a time:

1. **Clone** (`github.service.ts`): a shallow clone, which fetches only the latest
   commit. The commit SHA is saved with every chunk.
2. **Filter** (`github.service.ts`): keeps code, docs and config files. It skips
   symlinks, lockfiles, folders such as `node_modules`, and files over 200 KB.
3. **Chunk** (`chunking.service.ts`): splits files by lines into chunks of up to
   700 characters, preferring to cut at blank lines. A small overlap keeps context
   between chunks. Chunking does not parse functions or classes.
4. **Embed** (`embedding.service.ts`): `gemini-embedding-001`, 3,072 dimensions.
5. **Store** (`vectorstore.service.ts`): one Qdrant collection for all repos. Each
   chunk is stored with its `repoId`, path, line numbers and commit SHA. Ingesting
   a repo again replaces its old chunks, but reuses the vectors of chunks whose
   text has not changed. Only new text is embedded.

How the queue behaves:

- **Duplicates:** a repo that is already queued or running returns the existing job.
- **Retries:** temporary failures are tried up to 3 times. Problems a retry cannot
  fix, such as a missing repo, fail at once.
- **Crashes:** jobs are stored in Redis. If the worker stops during a job, the job
  starts again on the next worker.
- **Progress:** the worker saves the step and the counts with the job. The time left is an
  estimate based on the embedding limit per minute.
- **Redis down:** the API answers 503 quickly instead of waiting.
- **Cleanup:** completed jobs are kept for a day and failed ones for a week.

## Answering questions

1. **Rewrite follow-ups** (`followup.service.ts`): "where is it checked?" does not
   contain the words that would find the code. If the chat already has messages, the
   model first rewrites the question to make sense on its own. If that fails or takes
   over 10 seconds, the original question is used.
2. **Retrieve** (`chat.service.ts`): finds the 6 chunks closest to the question,
   within one repo.
3. **Relevance gate** (`chat.service.ts`): drops chunks scoring under 0.58. If none
   are left, it says so without calling the chat model.
4. **Agent loop** (`agent.service.ts`): the model answers, or asks for a tool. The
   backend runs the tool and calls the model again, at most 5 times per question.
   Tools are off on the last call, so it has to answer.

The agent has three read-only tools (`agent-tools.service.ts`):

| Tool | What it does |
|---|---|
| `search_code` | Searches the repo again by meaning |
| `list_files` | Lists indexed file paths |
| `read_file` | Reads exact lines of one indexed file from GitHub, at the indexed commit |

Every excerpt the model sees gets a number. The answer cites it as `[n]`, and
`sources` links that number to the exact lines on GitHub.

## Database

PostgreSQL stores repos and chats. The code is in `backend/src/db/`.

```text
repos 1 --- many chat_sessions 1 --- many messages
```

| Table | One row is |
|---|---|
| `repos` | An ingested repo: its commit, file count and chunk count |
| `chat_sessions` | One conversation about one repo |
| `messages` | One question or answer, with its sources and tool calls as JSON |

Deleting a session deletes its messages. A repo that has chats cannot be deleted.

How chats are saved:

- **After ingestion**, the worker saves the repo's row. A repo without one cannot be
  used for chat until it is ingested again.
- **Before answering**, the API checks the repo and session. If PostgreSQL is down, it
  answers 503 without using any Gemini quota.
- **After answering**, the question and answer are saved in one transaction, so a chat
  never contains half an exchange. If saving fails, the user still gets the answer.

For a follow-up, the agent also gets the last 3 questions and answers. Long answers
are shortened, and old citations are removed because the numbers restart with every
answer. Only the user's original words are saved, never the rewritten question.

## Website

The website is a Next.js app in `frontend/`. Today it has the Home and Reading screens. The browser
calls the API directly, so rate limiting sees each visitor's own address.

- `src/app/` has the pages, `src/components/` the parts they are made of, and `src/lib/`
  the code without a visual part. `src/lib/api.ts` has every call to the API.
- It uses the request and response types of the backend, so both sides always agree.
- It checks the repo link to give a quick answer. The API checks it again, because
  anyone can call the API without the website.
- The Reading screen asks for progress every 2.5 seconds (polling). It pauses while the tab
  is hidden, and keeps trying if the API is down for a moment.

## Design decisions

- **Line numbers are carried through chunking.** Searching for the text afterwards
  could find the wrong place when the same code appears twice.
- **Links point to a commit, not a branch.** The lines stay correct when the repo changes.
- **One collection, filtered by `repoId`.** Every search includes the filter, so
  answers cannot mix repos.
- **Ingestion runs in its own process.** It can take many minutes, and it cannot
  slow down or crash the API.
- **One ingestion at a time.** All ingestions share one embedding quota, so running
  two together would not be faster.
- **Plain SQL instead of an ORM.** Prisma 8 needs TypeScript, and the backend was plain
  JavaScript when this was decided. With three tables, the `pg` driver
  and SQL migration files are simpler. The cost is writing each query by hand.
- **TypeScript without a build step.** Node 24 removes the types and runs the files directly.
  Node does not check them, so `npm run typecheck` does that separately. The cost is that
  syntax which needs compiling, such as enums, is not allowed.
- **Polling instead of WebSockets.** Progress changes only every few seconds, so asking
  again is simpler than keeping a connection open. The cost is some extra requests.
- **The gate is only a first filter.** It stops clearly unrelated questions cheaply.
  An unrelated question can still pass it, and then the agent declines to answer.
- **The agent has a fixed limit.** Without one, a single question could use an
  unlimited number of model calls.

## Security

Repo content, user input and the model's tool arguments are all untrusted.

- Clone URLs are rebuilt from the parsed owner and repo name.
- Symlinks are skipped, so a repo cannot expose files on the server.
- The backend sets the repo for every tool. The model cannot change it.
- `read_file` accepts only paths that were indexed.
- Earlier messages are sent to the model as JSON and treated as data, not instructions.
- There are no accounts, so a chat is protected only by its random session ID. No
  endpoint lists sessions.
- Requests are rate limited. Unexpected errors are logged and shown to users as a
  generic message.

## Planned

None of these are built yet:

- **Website:** the chat screen
- **Docker:** containers for the app itself (today only Redis and PostgreSQL run in Docker)
- **Evaluation:** retrieval quality and latency, see [evaluation.md](evaluation.md)
