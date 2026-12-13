import type { Prisma } from "@prisma/client";
import type { Metadata } from "next";
import Link from "next/link";
import { EvidenceRow } from "@/components/evidence-row";
import { Button, PageTitle } from "@/components/ui";
import { prisma } from "@/lib/db";
import { sourceName } from "@/lib/sources/catalog";
import { requireUser } from "@/lib/session";

export const metadata: Metadata = { title: "Everything found" };

const LIMIT = 100;
const STATUSES = [
  ["pending", "Not decided"],
  ["approved", "Added"],
  ["rejected", "Skipped"],
] as const;

export default async function DiscoveriesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const params = await searchParams;
  const read = (key: string) => (typeof params[key] === "string" ? params[key].trim().slice(0, 100) : "");
  const [q, source, status] = [read("q"), read("source"), read("status")];

  const contains = { contains: q, mode: "insensitive" as const };
  const where: Prisma.EvidenceWhereInput = {
    userId: user.id,
    ...(source ? { sourceType: source } : {}),
    ...(status ? { status } : {}),
    ...(q ? { OR: [{ title: contains }, { summary: contains }, { curation: { suggestedTitle: contains } }] } : {}),
  };
  const [items, total, sources] = await Promise.all([
    prisma.evidence.findMany({
      where,
      include: { curation: true },
      orderBy: [{ occurredAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
      take: LIMIT,
    }),
    prisma.evidence.count({ where }),
    prisma.evidence.findMany({ where: { userId: user.id }, distinct: ["sourceType"], select: { sourceType: true } }),
  ]);

  return (
    <>
      <PageTitle title="Everything found">
        {total === 1 ? "1 item" : `${total} items`}
        {total > LIMIT ? `, showing the newest ${LIMIT}. Search to narrow it down.` : ""}
      </PageTitle>

      <form className="mb-6 flex flex-wrap items-end gap-3 text-sm">
        <label className="min-w-48 flex-1">
          Search
          <input type="search" name="q" defaultValue={q} className="input" />
        </label>
        <label>
          From
          <select name="source" defaultValue={source} className="input">
            <option value="">Anywhere</option>
            {sources.map(({ sourceType }) => (
              <option key={sourceType} value={sourceType}>
                {sourceName(sourceType)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Status
          <select name="status" defaultValue={status} className="input">
            <option value="">Any</option>
            {STATUSES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" variant="ghost">
          Search
        </Button>
      </form>

      {items.length ? (
        <ul className="panel">
          {items.map((item) => (
            <EvidenceRow key={item.id} item={item} showStatus />
          ))}
        </ul>
      ) : q || source || status ? (
        <p>
          No matches.{" "}
          <Link href="/app/discoveries" className="link">
            Clear search
          </Link>
        </p>
      ) : (
        <p>
          Nothing yet.{" "}
          <Link href="/app/sources" className="link">
            Connect a source
          </Link>
        </p>
      )}
    </>
  );
}
