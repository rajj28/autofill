"use client";

import { LayoutGrid, MessageCircle, Plug, Settings2 } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/app", label: "Agent", Icon: MessageCircle, also: "/app/discoveries" },
  { href: "/app/portfolio", label: "Portfolio", Icon: LayoutGrid },
  { href: "/app/sources", label: "Sources", Icon: Plug },
  { href: "/app/settings", label: "Settings", Icon: Settings2 },
];

export function AppNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="order-last flex w-full justify-between text-xs sm:order-none sm:w-auto sm:gap-1 sm:text-[13px]">
      {LINKS.map(({ href, label, Icon, also }) => {
        const active = pathname === href || pathname === also;
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={`flex items-center gap-1 rounded-full px-2 py-1.5 sm:gap-1.5 sm:px-3 ${active ? "bg-black/[.06]" : "text-soft hover:text-ink"}`}
          >
            <Icon size={14} strokeWidth={1.75} aria-hidden="true" />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
