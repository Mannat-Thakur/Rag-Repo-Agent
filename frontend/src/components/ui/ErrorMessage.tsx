interface ErrorMessageProps {
  id: string;
  message: string;
}

// role="alert" makes screen readers read the message as soon as it appears.
export function ErrorMessage({ id, message }: ErrorMessageProps) {
  return (
    <p id={id} role="alert" className="flex gap-2.5 leading-[1.5]">
      <svg
        aria-hidden="true"
        width="18"
        height="18"
        viewBox="0 0 18 18"
        fill="none"
        strokeWidth="2"
        strokeLinecap="round"
        className="mt-[3px] flex-none stroke-accent"
      >
        <circle cx="9" cy="9" r="8" />
        <path d="M9 5v4.5M9 12.8v.2" />
      </svg>
      {message}
    </p>
  );
}
