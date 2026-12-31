import Link from "next/link";

export function Logo() {
  return (
    <Link
      href="/"
      className="flex min-h-11 items-center gap-3 font-heading text-[20px] font-semibold"
    >
      <svg aria-hidden="true" width="20" height="18" viewBox="0 0 20 18" strokeLinecap="round">
        <path d="M1 2h18M1 16h12" strokeWidth="2" className="stroke-muted" />
        <path d="M1 9h15" strokeWidth="3" className="stroke-accent" />
      </svg>
      Footnote
    </Link>
  );
}
