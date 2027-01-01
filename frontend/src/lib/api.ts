// Every call to the backend goes through this file.
import type {
  ErrorResponse,
  IngestRequest,
  IngestStatusResponse,
  StartIngestResponse,
} from "../../../backend/src/api-types.ts";

// Components get the backend types from here, so only this file knows where they live.
export type { IngestStatusResponse };

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:5000";
const TIMEOUT_MS = 30000;
const PROGRESS_TIMEOUT_MS = 10000; // shorter, because we ask again anyway

const TOO_MANY_REPOS = "You have started a lot of repos. Please try again in an hour.";
const UNAVAILABLE = "Footnote is not available right now. Please try again in a few minutes.";

// Its message is written for users, so it can be shown as it is.
export class ApiError extends Error {}

// Ask the backend to read a repo. The returned job id is used to follow the progress.
export async function startIngest(repoUrl: string): Promise<StartIngestResponse> {
  const body: IngestRequest = { repoUrl };

  let response: Response;
  try {
    response = await fetch(`${API_URL}/ingest`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new ApiError(UNAVAILABLE); // no answer at all: the backend is down or too slow
  }

  if (response.status === 429) throw new ApiError(TOO_MANY_REPOS);
  if (response.status === 400) {
    const { error }: ErrorResponse = await response.json(); // the backend says what is wrong
    throw new ApiError(error);
  }
  if (!response.ok) throw new ApiError(UNAVAILABLE);
  return response.json();
}

// Ask how far a job is. Returns null if the backend does not know the job, for example
// because it is too old. `signal` lets the caller cancel the request.
export async function getIngestStatus(
  jobId: string,
  signal: AbortSignal,
): Promise<IngestStatusResponse | null> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}/ingest/${encodeURIComponent(jobId)}`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(PROGRESS_TIMEOUT_MS)]),
    });
  } catch {
    throw new ApiError(UNAVAILABLE);
  }

  if (response.status === 404) return null;
  if (!response.ok) throw new ApiError(UNAVAILABLE);
  return response.json();
}
