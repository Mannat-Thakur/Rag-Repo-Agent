import type { ReadingStep } from "@/lib/reading-steps";
import { ProgressBar } from "./ProgressBar";
import { Step } from "./Step";

interface StepListProps {
  steps: ReadingStep[];
  done: number | null; // pieces that are embedded
  total: number | null; // pieces that have to be embedded
}

const EMBEDDING_STEP = 3; // the only slow step, so the only one with a progress bar

export function StepList({ steps, done, total }: StepListProps) {
  return (
    <ol className="flex flex-col gap-1 rounded-2xl border border-card-border bg-surface p-3">
      {steps.map((step, index) => (
        <Step key={step.title} number={index + 1} step={step}>
          {index === EMBEDDING_STEP && step.state === "active" && total ? (
            <ProgressBar label="Pieces read" done={done ?? 0} total={total} />
          ) : null}
        </Step>
      ))}
    </ol>
  );
}
