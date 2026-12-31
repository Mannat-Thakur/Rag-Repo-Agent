import { ExampleAnswer } from "@/components/home/ExampleAnswer";
import { RepoForm } from "@/components/home/RepoForm";
import { Header } from "@/components/layout/Header";

export default function HomePage() {
  return (
    <>
      <Header linkHref="https://github.com/Mannat-Thakur/rag-repo-agent" linkText="How it was built" />
      <main className="mx-auto flex max-w-[1160px] flex-col gap-18 px-6 py-18">
        <section className="mx-auto flex w-full max-w-[840px] flex-col gap-10">
          <div className="flex flex-col gap-5">
            <h1 className="font-heading text-[clamp(38px,4.4vw,58px)] leading-[1.12] font-semibold tracking-[-0.02em]">
              Ask any public repo.
              <br />
              See the exact lines.
            </h1>
            <p className="max-w-[600px] text-[19px] leading-[1.6] text-secondary">
              Paste a GitHub link and ask how the code works. Every answer shows the file and line
              numbers it came from.
            </p>
          </div>
          <RepoForm />
        </section>
        <ExampleAnswer />
      </main>
    </>
  );
}
