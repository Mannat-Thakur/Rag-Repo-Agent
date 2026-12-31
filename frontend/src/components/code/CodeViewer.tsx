interface CodeViewerProps {
  fileName: string;
  lines: string[];
  firstLine: number; // the line number of lines[0] in the real file
  citedFrom: number; // the lines the answer used, first and last
  citedTo: number;
}

// Part of a file with its real line numbers. The cited lines are highlighted.
export function CodeViewer({ fileName, lines, firstLine, citedFrom, citedTo }: CodeViewerProps) {
  const range = citedFrom === citedTo ? `Line ${citedFrom}` : `Lines ${citedFrom} to ${citedTo}`;

  return (
    <figure className="min-w-0 overflow-hidden rounded-xl border border-card-border bg-code">
      <figcaption className="flex flex-wrap justify-between gap-x-4 gap-y-1 border-b border-card-border bg-surface px-5 py-3.5 text-[15px]">
        <span className="font-mono">{fileName}</span>
        <span className="text-accent">{range}</span>
      </figcaption>
      {/* Long lines scroll sideways. tabIndex lets keyboard users scroll them too. */}
      <div
        role="region"
        aria-label={`Code from ${fileName}`}
        tabIndex={0}
        className="overflow-x-auto py-3.5 [scrollbar-color:var(--color-strong-border)_var(--color-code)] [scrollbar-width:thin] focus-visible:-outline-offset-2"
      >
        <div className="min-w-max font-mono text-[14px] leading-[1.8] sm:text-[15px]">
          {lines.map((text, index) => {
            const lineNumber = firstLine + index;
            const isCited = lineNumber >= citedFrom && lineNumber <= citedTo;
            return (
              <div
                key={lineNumber}
                className={`flex gap-4.5 px-5 ${isCited ? "bg-cited text-cited-ink" : "text-secondary"}`}
              >
                <span
                  className={`w-7 flex-none text-right select-none ${isCited ? "text-accent" : "text-line-number"}`}
                >
                  {lineNumber}
                </span>
                <span className="whitespace-pre">{text || " "}</span>
              </div>
            );
          })}
        </div>
      </div>
    </figure>
  );
}
