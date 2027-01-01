import type { Metadata } from "next";
import { Header } from "@/components/layout/Header";
import { ReadingScreen } from "@/components/reading/ReadingScreen";

export const metadata: Metadata = { title: "Reading a repo | Footnote" };

export default async function ReadPage({ params }: PageProps<"/read/[jobId]">) {
  const { jobId } = await params;

  return (
    <>
      <Header linkHref="/" linkText="Back to home" />
      <main className="mx-auto flex max-w-[768px] flex-col gap-8 px-6 pt-16 pb-18">
        {/* key: another job gets a fresh screen, without anything from the old one */}
        <ReadingScreen key={jobId} jobId={jobId} />
      </main>
    </>
  );
}
