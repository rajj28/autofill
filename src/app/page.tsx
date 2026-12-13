import { Globe, MessageCircle, Plug } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui";
import { APP_NAME } from "@/lib/brand";
import { optionalUser } from "@/lib/session";
import { findConnectorSetup } from "@/lib/sources/setup";
import { authPageHref, findWorkspaceView, workspaceHref } from "@/lib/workspace";

const STEPS = [
  [Globe, "Connect your website", "Point it at the GitHub repository your portfolio is built from."],
  [Plug, "Connect your work", "GitHub, GitLab, npm, PyPI, Dev.to, arXiv, ORCID or Kaggle."],
  [MessageCircle, "Leave the rest to the agent", "It adds your strongest new work to your site and tells you. Don’t like something? Say “undo”."],
] as const;

export default async function HomePage({ searchParams }: PageProps<"/">) {
  const [user, params] = await Promise.all([optionalUser(), searchParams]);
  // Older links and bookmarks put the whole workspace on "/" behind ?view= and ?setup=.
  const setup = findConnectorSetup(params.setup)?.id;
  const view = findWorkspaceView(params.view);
  if (user) redirect(setup ? workspaceHref("sources", { setup }) : workspaceHref(view ?? "overview"));
  if (setup || view) redirect(authPageHref("login", { setup, view }));

  return (
    <div className="mx-auto max-w-2xl px-5">
      <header className="flex items-center justify-between py-5">
        <span className="font-semibold">{APP_NAME}</span>
        <Link href="/login" className="link text-sm">
          Sign in
        </Link>
      </header>

      <main className="pt-16 pb-24 sm:pt-24">
        <h1 className="text-[32px] sm:text-[38px]">Your portfolio is out of date.</h1>
        <p className="mt-4 max-w-lg text-[17px] text-soft">
          {APP_NAME} finds the projects, packages and articles you’ve already published and adds them to the website
          you already have.
        </p>
        <div className="mt-7">
          <Button href="/signup">Create an account</Button>
        </div>

        <ol className="panel mt-16">
          {STEPS.map(([Icon, title, body]) => (
            <li key={title} className="flex gap-3.5 py-4">
              <Icon size={18} strokeWidth={1.75} aria-hidden="true" className="mt-0.5 shrink-0 text-accent" />
              <div>
                <h2 className="text-[15px]">{title}</h2>
                <p className="text-soft">{body}</p>
              </div>
            </li>
          ))}
        </ol>

        <p className="mt-6 text-sm text-soft">
          It only adds entries. Your design, components and existing content stay as they are.{" "}
          <a href="https://github.com/rajj28/autofill" className="link">
            Source code
          </a>
        </p>
      </main>
    </div>
  );
}
