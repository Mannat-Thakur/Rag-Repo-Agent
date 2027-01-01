import { useEffect, useState } from "react";
import { getIngestStatus, type IngestStatusResponse } from "./api";

const ASK_EVERY_MS = 2500;

interface IngestStatus {
  job: IngestStatusResponse | null; // the latest answer, or null before the first one
  isUnknown: boolean; // the backend does not know this job
  isOffline: boolean; // the last question got no answer, we keep trying
}

// Follow one job by asking the backend for its progress again and again (polling).
export function useIngestStatus(jobId: string): IngestStatus {
  const [job, setJob] = useState<IngestStatusResponse | null>(null);
  const [isUnknown, setIsUnknown] = useState(false);
  const [isOffline, setIsOffline] = useState(false);

  useEffect(() => {
    const controller = new AbortController(); // cancels the request that is under way
    let timer: ReturnType<typeof setTimeout> | undefined;
    let isAsking = false;
    let isOver = false; // the job ended, so there is nothing more to ask

    async function ask() {
      isAsking = true;
      try {
        const latest = await getIngestStatus(jobId, controller.signal);
        if (controller.signal.aborted) return;
        setIsOffline(false);
        if (latest) setJob(latest);
        else setIsUnknown(true);
        isOver = !latest || latest.status === "completed" || latest.status === "failed";
      } catch {
        if (controller.signal.aborted) return; // we cancelled it ourselves
        setIsOffline(true); // keep what is on the screen, and try again
      } finally {
        isAsking = false;
      }
      // Plan the next question only after the answer, so slow answers never pile up.
      if (!isOver && !document.hidden) timer = setTimeout(ask, ASK_EVERY_MS);
    }

    function handleVisibilityChange() {
      clearTimeout(timer);
      if (!document.hidden && !isOver && !isAsking) ask(); // back again: ask at once
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);
    if (!document.hidden) ask();

    // Cleanup: React runs this when the page closes.
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [jobId]);

  return { job, isUnknown, isOffline };
}
