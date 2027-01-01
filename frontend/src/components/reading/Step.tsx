import type { ReactNode } from "react";
import type { ReadingStep, StepState } from "@/lib/reading-steps";
import { CheckMark } from "./CheckMark";

interface StepProps {
  number: number;
  step: ReadingStep;
  children?: ReactNode; // shown below the text, such as a progress bar
}

const ROW: Record<StepState, string> = {
  done: "border-transparent",
  active: "border-active-border bg-selected",
  todo: "border-transparent",
};

const DOT: Record<StepState, string> = {
  done: "border-strong-border bg-cited",
  active: "border-accent bg-accent text-on-accent",
  todo: "border-strong-border text-quiet",
};

// One row of the list: a number or a check mark, the text, and a count on the right.
export function Step({ number, step, children }: StepProps) {
  const { title, about, count, state } = step;
  return (
    <li
      aria-current={state === "active" ? "step" : undefined}
      className={`grid grid-cols-[32px_minmax(0,1fr)_auto] items-start gap-x-4.5 gap-y-1 rounded-[10px] border p-4.5 ${ROW[state]}`}
    >
      <span
        className={`flex size-[30px] items-center justify-center rounded-full border font-mono text-[15px] font-medium ${DOT[state]}`}
      >
        {state === "done" ? <CheckMark /> : number}
      </span>
      <span className="flex flex-col gap-[5px]">
        <span
          className={`font-heading text-[18px] leading-[1.6] font-semibold ${state === "todo" ? "text-quiet" : ""}`}
        >
          {title}
        </span>
        <span className="leading-[1.5] text-quiet">{about}</span>
      </span>
      <span
        className={`pt-[3px] font-mono text-[15px] ${state === "active" ? "text-accent" : "text-secondary"}`}
      >
        {count}
      </span>
      {children}
    </li>
  );
}
