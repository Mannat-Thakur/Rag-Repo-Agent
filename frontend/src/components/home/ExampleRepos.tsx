interface ExampleReposProps {
  selectedUrl: string;
  onPick: (url: string) => void;
}

// The file counts are what the backend really reads. Counted on 31 December 2026.
const EXAMPLES = [
  {
    name: "expressjs/morgan",
    size: "JavaScript, 14 files",
    about: "How a request becomes a log line, and how to skip some of them.",
  },
  {
    name: "expressjs/cors",
    size: "JavaScript, 16 files",
    about: "Which websites are let in, and what happens before the real request.",
  },
  {
    name: "expressjs/body-parser",
    size: "JavaScript, 27 files",
    about: "How JSON and form data are read, and where size limits apply.",
  },
];

// Cards that fill in the link box. The box belongs to RepoForm, so a click only
// tells RepoForm which link was picked.
export function ExampleRepos({ selectedUrl, onPick }: ExampleReposProps) {
  return (
    <div className="flex flex-col gap-3.5">
      <h2 className="font-medium">Or start with an example</h2>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,230px),1fr))] gap-3.5">
        {EXAMPLES.map(({ name, size, about }) => {
          const url = `https://github.com/${name}`;
          const isSelected = url === selectedUrl;
          return (
            <button
              key={name}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onPick(url)}
              className={`flex cursor-pointer flex-col items-start gap-2 rounded-xl border p-5 text-left ${
                isSelected
                  ? "border-accent bg-selected"
                  : "border-card-border bg-surface hover:border-strong-border"
              }`}
            >
              <span className="font-mono font-medium">{name}</span>
              <span className="text-[15px] text-accent">{size}</span>
              <span className="leading-[1.5] text-secondary">{about}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
