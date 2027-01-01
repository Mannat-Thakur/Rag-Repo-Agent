import { Header } from "@/components/layout/Header";

// A placeholder. The real screen will answer questions about this repo.
export default async function ChatPage({ params }: PageProps<"/chat/[owner]/[repo]">) {
  const { owner, repo } = await params;

  return (
    <>
      <Header linkHref="/" linkText="Read another repo" />
      <main className="mx-auto flex max-w-[768px] flex-col gap-3.5 px-6 py-16">
        <h1 className="font-heading text-[clamp(30px,3.4vw,42px)] leading-[1.2] font-semibold tracking-[-0.02em] wrap-anywhere">
          Chat about {owner}/{repo}
        </h1>
        <p className="text-[18px] leading-[1.6] text-secondary">
          You can&apos;t ask questions here yet. That is the next step to build.
        </p>
      </main>
    </>
  );
}
