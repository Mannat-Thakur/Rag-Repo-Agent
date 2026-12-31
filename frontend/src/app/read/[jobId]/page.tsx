import { Header } from "@/components/layout/Header";

// A placeholder. The real screen will show the progress of this job.
export default async function ReadPage({ params }: PageProps<"/read/[jobId]">) {
  const { jobId } = await params;

  return (
    <>
      <Header linkHref="/" linkText="Back to home" />
      <main className="mx-auto flex max-w-[768px] flex-col gap-3.5 px-6 py-16">
        <h1 className="font-heading text-[clamp(30px,3.4vw,42px)] leading-[1.2] font-semibold tracking-[-0.02em]">
          Your repo is in the queue
        </h1>
        <p className="text-[18px] leading-[1.6] text-secondary">
          This page does not show progress yet. That is the next step to build.
        </p>
        <p className="font-mono text-[15px] break-all text-muted">Job {jobId}</p>
      </main>
    </>
  );
}
