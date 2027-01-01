import type { ReactNode } from "react";

interface ReadingProblemProps {
  title: string;
  text: string;
  children: ReactNode; // what the visitor can do about it
}

// The layout for a reading that cannot continue.
export function ReadingProblem({ title, text, children }: ReadingProblemProps) {
  return (
    <div role="alert" className="flex flex-col gap-3.5">
      <h1 className="font-heading text-[clamp(30px,3.4vw,42px)] leading-[1.2] font-semibold tracking-[-0.02em] wrap-anywhere">
        {title}
      </h1>
      <p className="max-w-[600px] text-[18px] leading-[1.6] text-secondary">{text}</p>
      <div className="mt-3 flex flex-col gap-3">{children}</div>
    </div>
  );
}
