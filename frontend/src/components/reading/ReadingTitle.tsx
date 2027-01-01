interface ReadingTitleProps {
  repoId: string | null; // null until the first answer
  isWaiting: boolean;
}

export function ReadingTitle({ repoId, isWaiting }: ReadingTitleProps) {
  return (
    <div className="flex flex-col gap-3.5">
      <h1 className="font-heading text-[clamp(30px,3.4vw,42px)] leading-[1.2] font-semibold tracking-[-0.02em] wrap-anywhere">
        {isWaiting ? "Waiting to read" : "Reading"} {repoId ?? "your repo"}
      </h1>
      <p className="max-w-[600px] text-[18px] leading-[1.6] text-balance text-secondary">
        You can leave this page and come back. The reading carries on without you.
      </p>
    </div>
  );
}
