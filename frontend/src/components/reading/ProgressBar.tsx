interface ProgressBarProps {
  label: string; // for screen readers
  done: number;
  total: number;
}

export function ProgressBar({ label, done, total }: ProgressBarProps) {
  return (
    <span
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
      className="col-span-2 col-start-2 mt-3 block h-1.5 overflow-hidden rounded-[3px] bg-track"
    >
      <span
        className="block h-full rounded-[3px] bg-accent transition-[width] duration-500 motion-reduce:transition-none"
        style={{ width: `${(done / total) * 100}%` }}
      />
    </span>
  );
}
