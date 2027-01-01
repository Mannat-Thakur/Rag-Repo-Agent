# RAG Repo Agent

Ask questions about any public GitHub repository. Answers come only from that
repo's content, with links to the exact lines that were used.

The backend works as a JSON API. The website is being built: today you can paste
a link and follow the reading. Asking questions still needs the API.

## How it works

1. **Ingest:** send a GitHub URL. The backend clones the repo, splits its code and
   docs into small chunks, embeds them and stores them in a vector database.
2. **Retrieve:** a question is matched against that repo's chunks by meaning.
3. **Answer:** an agent reads the best matches. If they are not enough, it can
   search again, list files or read exact lines, then it answers with citations.
4. **Follow up:** chats are saved. A question like "where is it used?" is first rewritten
   to make sense on its own, so the search can find the right code.

Each citation links to the commit that was indexed, so the lines still match
after the repo changes.

See [docs/architecture.md](docs/architecture.md) for the design and the reasons
behind it.

## Tech stack

- **Backend:** Node.js, Express 5, TypeScript (no build step)
- **Website:** Next.js 16 (App Router), TypeScript, Tailwind CSS
- **Job queue:** BullMQ + Redis
- **Database:** PostgreSQL with plain SQL (`pg`, `node-pg-migrate`)
- **Vector database:** Qdrant Cloud
- **Embeddings and answers:** Google Gemini

## Run it locally

You need Node.js 24, Git, Docker (for Redis and PostgreSQL), a Qdrant database and a Gemini API key.

Create `backend/.env`:

```bash
GEMINI_API_KEY=your-key
GEMINI_CHAT_MODEL=a-gemini-chat-model
QDRANT_URL=your-qdrant-url
QDRANT_API_KEY=your-key
```

Start Redis and PostgreSQL from the repo root, create the tables, then start the
API server on port 5000:

```bash
docker compose up -d --wait
cd backend
npm install
npm run migrate
npm run dev
```

In a second terminal, start the worker that does the ingestion:

```bash
cd backend
npm run worker
```

In a third terminal, start the website, then open http://localhost:3000:

```bash
cd frontend
npm install
npm run dev
```

The website looks for the API at `http://localhost:5000`. To change that, copy
`frontend/.env.example` to `frontend/.env.local` and edit it.

## API

| Endpoint | Purpose |
|---|---|
| `POST /ingest` | Start indexing a repo. Body: `{ "repoUrl": "https://github.com/owner/repo" }`. Returns a `jobId`. |
| `GET /ingest/:jobId` | Check progress: the current step, files, pieces and an estimate of the time left. |
| `POST /chat` | Ask a question. Body: `{ "repoId": "owner/repo", "question": "...", "sessionId": "..." }`. Leave out `sessionId` to start a new chat. Returns `answer`, `sources`, `toolCalls` and `sessionId`. |
| `GET /chats/:sessionId` | Load a saved chat. |
| `DELETE /chats/:sessionId` | Delete a saved chat. |
| `GET /health` | Check that the server is running. |

The exact shape of every request and response is in
[backend/src/api-types.ts](backend/src/api-types.ts).

## Current limits

- Public GitHub repos only, up to 500 files and 800 chunks. Files over 200 KB are skipped.
  Change the chunk limit with `MAX_CHUNKS_PER_REPO`.
- One repo is ingested at a time. Others wait in the queue.
- Follow-up questions use only the last 3 questions and answers of a chat.
- There are no user accounts. Anyone who has a chat's `sessionId` can read or delete it.

## Planned

None of these are built yet:

- **Website:** the chat screen
- **Docker:** containers for the app itself (today only Redis and PostgreSQL run in Docker)
- **Evaluation:** retrieval quality and latency ([docs/evaluation.md](docs/evaluation.md))
