import type { ReactNode } from "react";

interface ButtonProps {
  children: ReactNode; // what is written on the button
  type?: "button" | "submit";
  disabled?: boolean;
}

export function Button({ children, type = "button", disabled = false }: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled}
      className="h-14 cursor-pointer rounded-lg bg-accent px-7 text-[17px] font-semibold text-on-accent hover:bg-accent-hover disabled:cursor-default disabled:opacity-70"
    >
      {children}
    </button>
  );
}
