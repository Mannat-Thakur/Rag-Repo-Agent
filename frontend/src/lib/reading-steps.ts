// Turns the numbers of a job into the words on the Reading screen. No React in here.
import type { IngestStatusResponse } from "./api";

export type StepState = "done" | "active" | "todo";

export interface ReadingStep {
  title: string;
  about: string;
  count: string; // empty until it is known
  state: StepState;
}

// The position of each stage in the list of steps. "done" is after the last one.
const STAGE_POSITION = {
  cloning: 0,
  filtering: 1,
  chunking: 2,
  embedding: 3,
  storing: 4,
  done: 5,
};

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

// "Three repeat" in the design. Text we stored earlier is skipped as well.
function aboutEmbedding({ chunks, chunksToEmbed }: IngestStatusResponse): string {
  const pace = "About 80 a minute";
  if (chunks === null || chunksToEmbed === null || chunks === chunksToEmbed) return pace;
  if (chunksToEmbed === 0) return "Nothing is new since last time, so this is quick";
  return `${pace}. ${chunks - chunksToEmbed} of ${chunks} repeat or are known already, so they are skipped`;
}

export function getReadingSteps(job: IngestStatusResponse): ReadingStep[] {
  const { status, stage, files, chunks, chunksToEmbed, embeddedChunks } = job;
  const current = stage ? STAGE_POSITION[stage] : status === "running" ? 0 : -1;

  const steps = [
    { title: "Download the repo", about: "Only the latest version, not its history", count: "" },
    {
      title: "Pick out code and docs",
      about: "Images, lockfiles and build output are left out",
      count: files === null ? "" : plural(files, "file"),
    },
    {
      title: "Split into pieces",
      about: "Each piece remembers its line numbers",
      count: chunks === null ? "" : plural(chunks, "piece"),
    },
    {
      title: "Work out what each piece means",
      about: aboutEmbedding(job),
      count: chunksToEmbed ? `${embeddedChunks ?? 0} of ${chunksToEmbed}` : "",
    },
    { title: "Save for searching", about: "Then you can start asking", count: "" },
  ];

  return steps.map((step, index) => ({
    ...step,
    state: index < current ? "done" : index === current ? "active" : "todo",
  }));
}

// The line below the steps: why we are waiting, or how long it still takes.
export function getTimeText(job: IngestStatusResponse): string {
  if (job.status === "queued") {
    if (job.willRetry) return "Something went wrong. It tries again by itself in a moment";
    if (job.jobsAhead) return `Waiting for ${plural(job.jobsAhead, "other repo")} to finish first`;
    return "Next in line";
  }
  if (job.status === "completed") return "Done. Opening the chat";
  if (job.stage === "storing" || job.stage === "done") return "Almost done";
  if (job.secondsLeft === null) return "Working out how long this takes";
  if (job.secondsLeft === 0) return "Taking a little longer than expected";
  if (job.secondsLeft < 45) return "Less than a minute left";
  const minutes = Math.round(job.secondsLeft / 60);
  return minutes <= 1 ? "About one minute left" : `About ${minutes} minutes left`;
}
