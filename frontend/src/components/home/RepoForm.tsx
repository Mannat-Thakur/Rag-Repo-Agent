"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { ErrorMessage } from "@/components/ui/ErrorMessage";
import { TextInput } from "@/components/ui/TextInput";
import { ApiError, startIngest } from "@/lib/api";
import { checkRepoUrl } from "@/lib/repo-url";
import { ExampleRepos } from "./ExampleRepos";

const ERROR_ID = "repo-error";

// The link box, the button and the examples that fill in the box.
export function RepoForm() {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(false);

  function changeUrl(newUrl: string) {
    setUrl(newUrl);
    setError(null); // the old message was about the old link
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); // stop the browser from reloading the page

    const problem = checkRepoUrl(url);
    setError(problem);
    if (problem) return;

    setIsStarting(true);
    try {
      const { jobId } = await startIngest(url.trim());
      router.push(`/read/${encodeURIComponent(jobId)}`);
      // The button stays disabled until the next page opens.
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
      setIsStarting(false);
    }
  }

  return (
    <>
      {/* noValidate: we show our own messages instead of the browser's */}
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <TextInput
            id="repo"
            type="url"
            label="Public GitHub repo"
            placeholder="https://github.com/owner/repo"
            value={url}
            onChange={changeUrl}
            errorId={error ? ERROR_ID : undefined}
          />
          <Button type="submit" disabled={isStarting}>
            {isStarting ? "Starting..." : "Read this repo"}
          </Button>
        </div>
        {error && <ErrorMessage id={ERROR_ID} message={error} />}
      </form>
      <ExampleRepos selectedUrl={url} onPick={changeUrl} />
    </>
  );
}
