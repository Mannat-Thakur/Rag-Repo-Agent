import { CodeViewer } from "@/components/code/CodeViewer";

// Real lines of expressjs/morgan, at commit b1272e7.
const LINES = [
  "    function logRequest () {",
  "      if (skip !== false && skip(req, res)) {",
  "        debug('skip request')",
  "        return",
  "      }",
  "",
  "      var line = formatLine(morgan, req, res)",
  "",
  "      if (line == null) {",
];

// Shows visitors what an answer looks like before they try it.
export function ExampleAnswer() {
  return (
    <section aria-labelledby="example-title" className="flex flex-col gap-4.5">
      <h2 id="example-title" className="font-medium text-secondary">
        An answer from expressjs/morgan
      </h2>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,380px),1fr))] gap-4">
        <div className="flex flex-col justify-between gap-7 rounded-xl border border-card-border bg-surface p-7">
          <div className="flex flex-col gap-4">
            <h3 className="font-heading text-[25px] leading-[1.3] font-semibold tracking-[-0.01em] text-balance">
              Where is the skip option checked?
            </h3>
            <p className="text-[18px] leading-[1.65] text-answer">
              Inside <code className="font-mono text-[16px] text-accent">logRequest</code>. It calls
              your function first. If the result is true, it returns before the log line is even
              built.{" "}
              <span className="inline-block rounded-sm bg-accent px-[7px] py-px font-mono text-[14px] font-medium text-on-accent">
                1
              </span>
            </p>
          </div>
          <span className="self-start rounded-lg border border-strong-border px-3 py-2 font-mono text-[15px]">
            <span className="text-accent">1</span>&nbsp; index.js:146-149
          </span>
        </div>
        <CodeViewer
          fileName="index.js"
          lines={LINES}
          firstLine={145}
          citedFrom={146}
          citedTo={149}
        />
      </div>
    </section>
  );
}
