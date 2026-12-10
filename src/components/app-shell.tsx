import { ExternalLink, LogOut } from "lucide-react";
import Link from "next/link";
import type { User } from "@prisma/client";
import { signOutAction } from "@/app/actions";
import { AppNav } from "@/components/app-nav";
import { APP_NAME } from "@/lib/brand";

const ICON_BUTTON = "grid size-8 place-items-center rounded-full text-soft hover:bg-black/[.06] hover:text-ink";

export function AppShell({ user, children }: { user: User; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-3xl px-4 sm:px-5">
      <header className="glass sticky top-3 z-20 mt-3 flex flex-wrap items-center justify-between gap-y-1 rounded-[22px] px-2 py-1.5">
        <Link href="/app" className="px-2.5 font-semibold">
          {APP_NAME}
        </Link>
        <AppNav />
        <div className="flex items-center">
          {user.publicPortfolio ? (
            <Link href={`/p/${user.slug}`} aria-label="Public page" title="Public page" className={ICON_BUTTON}>
              <ExternalLink size={16} strokeWidth={1.75} aria-hidden="true" />
            </Link>
          ) : null}
          <form action={signOutAction}>
            <button aria-label="Sign out" title="Sign out" className={ICON_BUTTON}>
              <LogOut size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </form>
        </div>
      </header>
      <main className="pt-8 pb-4">{children}</main>
    </div>
  );
}
