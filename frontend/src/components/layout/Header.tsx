import Link from "next/link";
import { Logo } from "./Logo";

interface HeaderProps {
  linkHref: string;
  linkText: string;
}

// The bar at the top: the logo, and one link that is different on each page.
export function Header({ linkHref, linkText }: HeaderProps) {
  return (
    <header className="border-b border-divider">
      <div className="mx-auto flex max-w-[1160px] flex-wrap items-center justify-between gap-x-6 gap-y-2 px-6 py-3">
        <Logo />
        <Link href={linkHref} className="flex min-h-11 items-center text-secondary hover:text-ink">
          {linkText}
        </Link>
      </div>
    </header>
  );
}
