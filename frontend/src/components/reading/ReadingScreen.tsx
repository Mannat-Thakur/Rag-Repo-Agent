"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { getReadingSteps, getTimeText } from "@/lib/reading-steps";
import { useIngestStatus } from "@/lib/use-ingest-status";
import { FailedJob } from "./FailedJob";
import { OfflineNotice } from "./OfflineNotice";
import { ReadingTitle } from "./ReadingTitle";
import { StepList } from "./StepList";
import { UnknownJob } from "./UnknownJob";

interface ReadingScreenProps {
  jobId: string;
}

// Follows one job and decides which screen fits its state.
export function ReadingScreen({ jobId }: ReadingScreenProps) {
  const router = useRouter();
  const { job, isUnknown, isOffline } = useIngestStatus(jobId);
  const finishedRepo = job?.status === "completed" ? job.repoId : null;

  useEffect(() => {
    // replace, not push: the Back button should not return to a finished job
    if (finishedRepo) router.replace(`/chat/${finishedRepo}`);
  }, [finishedRepo, router]);

  if (isUnknown) return <UnknownJob />;
  if (job?.status === "failed") return <FailedJob repoId={job.repoId} reason={job.error} />;

  return (
    <>
      <ReadingTitle repoId={job?.repoId ?? null} isWaiting={job?.status === "queued"} />
      {job && <StepList steps={getReadingSteps(job)} done={job.embeddedChunks} total={job.chunksToEmbed} />}
      {isOffline ? (
        <OfflineNotice />
      ) : (
        <p role="status" className="text-secondary">
          {job ? getTimeText(job) : "Looking up this repo"}
        </p>
      )}
    </>
  );
}
