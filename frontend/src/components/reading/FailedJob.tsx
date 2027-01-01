import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { ErrorMessage } from "@/components/ui/ErrorMessage";
import { ApiError, startIngest } from "@/lib/api";
import { ReadingProblem } from "./ReadingProblem";

interface FailedJobProps {
  repoId: string;
  reason: string | null; // written by the backend, safe to show
}

// A failed job stays failed, so trying again starts a new job with its own page.
export function FailedJob({ repoId, reason }: FailedJobProps) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(false);

  async function tryAgain() {
    setError(null);
    setIsStarting(true);
    try {
      const { jobId } = await startIngest(`https://github.com/${repoId}`);
      router.replace(`/read/${encodeURIComponent(jobId)}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
      setIsStarting(false);
    }
  }

  return (
    <ReadingProblem title={`Could not read ${repoId}`} text={reason ?? "Something went wrong."}>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <Button onClick={tryAgain} disabled={isStarting}>
          {isStarting ? "Starting..." : "Try again"}
        </Button>
        <Link href="/" className="flex min-h-11 items-center text-accent hover:text-accent-hover">
          Read another repo
        </Link>
      </div>
      {error && <ErrorMessage id="retry-error" message={error} />}
    </ReadingProblem>
  );
}
