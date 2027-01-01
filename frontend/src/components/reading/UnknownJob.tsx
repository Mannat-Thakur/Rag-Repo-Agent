import Link from "next/link";
import { ReadingProblem } from "./ReadingProblem";

export function UnknownJob() {
  return (
    <ReadingProblem
      title="We can't find this reading"
      text="The link may be wrong, or the reading is too old: finished ones are kept for a day. Start the repo again from the home page. If nothing changed, it is quick."
    >
      <Link href="/" className="flex min-h-11 items-center text-accent hover:text-accent-hover">
        Go to the home page
      </Link>
    </ReadingProblem>
  );
}
