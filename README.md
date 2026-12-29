# RAG Repo Agent

Ask questions about any public GitHub repository. Answers come only from that
repo's content, with links to the exact lines that were used.

The backend works today as a JSON API. There is no user interface yet.

## How it works

1. **Ingest:** send a GitHub URL. The backend clones the repo, splits its code and
   docs into small chunks, embeds them and stores them in a vector database.
2. **Retrieve:** a question is matched against that repo's chunks by meaning.
3. **Answer:** an agent reads the best matches. If they are not enough, it can
   search again, list files or read exact lines, then it answers with citations.

Each citation links to the commit that was indexed, so the lines still match
after the repo changes.

See [docs/architecture.md](docs/architecture.md) for the design and the reasons
behind it.

## Tech stack

- **Backend:** Node.js, Express 5, JavaScript (ES modules)
- **Vector database:** Qdrant Cloud
- **Embeddings and answers:** Google Gemini

## Run it locally

You need Node.js, Git, a Qdrant database and a Gemini API key.

Create `backend/.env`:

```bash
GEMINI_API_KEY=your-key
GEMINI_CHAT_MODEL=a-gemini-chat-model
QDRANT_URL=your-qdrant-url
QDRANT_API_KEY=your-key
```

Then start the server on port 5000:

```bash
cd backend
npm install
npm run dev
```

## API

| Endpoint | Purpose |
|---|---|
| `POST /ingest` | Start indexing a repo. Body: `{ "repoUrl": "https://github.com/owner/repo" }`. Returns a `jobId`. |
| `GET /ingest/:jobId` | Check progress. |
| `POST /chat` | Ask a question. Body: `{ "repoId": "owner/repo", "question": "..." }`. Returns `answer`, `sources` and `toolCalls`. |
| `GET /health` | Check that the server is running. |

## Current limits

- Public GitHub repos only, up to 500 files and 3,000 chunks. Files over 200 KB are skipped.
- Ingestion jobs are kept in memory, so their status is lost when the server restarts.
- Each question is answered on its own. Chat history is not stored.

## Planned

None of these are built yet:

- **BullMQ + Redis:** a job queue, so ingestion jobs survive a restart
- **PostgreSQL:** stored repos, chat sessions and messages
- **Next.js:** the user interface
- **Docker:** containers for running and deploying the app
- **Evaluation:** retrieval quality and latency ([docs/evaluation.md](docs/evaluation.md))
