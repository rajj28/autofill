import { prisma } from "@/lib/db";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { env } from "@/lib/env";
import { groupIntoSections } from "@/lib/portfolio/sections";
import { sourceName } from "@/lib/sources/catalog";

export const revalidate = 60;

async function loadPortfolio(slug: string) {
  const user = await prisma.user.findUnique({ where: { slug } });
  if (!user || !user.publicPortfolio) return null;
  const items = await prisma.portfolioItem.findMany({
    where: { userId: user.id, published: true },
    include: { evidence: true },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
  });
  return { user, items };
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const data = await loadPortfolio(slug);
  if (!data) return { title: "Portfolio not found", robots: { index: false, follow: false } };

  const name = data.user.name || "Portfolio";
  const description =
    data.user.headline ||
    data.user.bio?.slice(0, 160) ||
    `Projects and writing by ${name}.`;
  const url = `${env.APP_URL}/p/${slug}`;

  return {
    title: { absolute: name },
    description,
    alternates: { canonical: url },
    openGraph: { title: name, description, url, type: "profile" },
    twitter: { card: "summary", title: name, description },
  };
}

export default async function PublicPortfolioPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const data = await loadPortfolio(slug);
  if (!data) notFound();
  const { user, items } = data;

  const skills = [
    ...new Set(
      items.flatMap((item) =>
        Array.isArray(item.skills) ? item.skills.filter((s): s is string => typeof s === "string") : []
      )
    ),
  ].slice(0, 16);

  // Every approved item lands in exactly one section, derived from its evidence
  // kind — so anything imported or discovered files itself automatically.
  const sections = groupIntoSections(items);

  return (
    <main className="mx-auto max-w-2xl px-5 pt-14 pb-20 break-words sm:pt-20">
      <h1 className="text-[30px]">{user.name || "Portfolio"}</h1>
      {user.headline ? <p className="mt-1 text-[17px]">{user.headline}</p> : null}
      {user.location ? <p className="text-soft">{user.location}</p> : null}
      {user.bio ? <p className="mt-5 whitespace-pre-line">{user.bio}</p> : null}
      {skills.length ? <p className="mt-5 text-sm text-soft">{skills.join(", ")}</p> : null}

      {items.length === 0 ? (
        <p className="mt-12 text-soft">Nothing here yet.</p>
      ) : (
        sections.map(({ section, items: sectionItems }) => (
          <section key={section.id} id={section.id} className="mt-12 scroll-mt-6">
            <h2 className="mb-2.5 px-1">{section.title}</h2>
            <ul className="panel">
              {sectionItems.map((item) => {
                const links = (Array.isArray(item.links) ? item.links : []) as { label?: string; url?: string }[];
                const extra = links.filter(({ url }) => url && url !== item.evidence.url);
                const from = item.evidence.sourceType === "manual" ? null : sourceName(item.evidence.sourceType);
                const meta = [item.role, from, item.evidence.occurredAt?.getUTCFullYear()].filter(Boolean);
                return (
                  <li key={item.id} className="py-5">
                    <h3>
                      {item.evidence.url ? (
                        <a href={item.evidence.url} className="link" target="_blank" rel="noreferrer">
                          {item.title}
                        </a>
                      ) : (
                        item.title
                      )}
                    </h3>
                    {meta.length ? <p className="text-[13px] text-soft">{meta.join(" · ")}</p> : null}
                    {item.description || item.summary ? (
                      <p className="mt-1.5">{item.description || item.summary}</p>
                    ) : null}
                    {item.impact ? <p className="mt-1.5">{item.impact}</p> : null}
                    {extra.length ? (
                      <p className="mt-1.5 flex flex-wrap gap-4 text-sm">
                        {extra.map(({ url, label }) => (
                          <a key={url} href={url} className="link" target="_blank" rel="noreferrer">
                            {label || "Link"}
                          </a>
                        ))}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}
    </main>
  );
}
