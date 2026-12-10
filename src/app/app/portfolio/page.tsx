import type { Metadata } from "next";
import Link from "next/link";
import { LinkedInShare } from "@/components/linkedin-share";
import { PortfolioEditor } from "@/components/portfolio-editor";
import { SourceIcon } from "@/components/source-icon";
import { PageTitle } from "@/components/ui";
import { prisma } from "@/lib/db";
import { getLinkedInAccount } from "@/lib/linkedin/account";
import { groupIntoSections } from "@/lib/portfolio/sections";
import { requireUser } from "@/lib/session";
import { sourceName } from "@/lib/sources/catalog";

export const metadata: Metadata = { title: "Portfolio" };

export default async function PortfolioPage() {
  const user = await requireUser();
  const [items, linkedin, shares] = await Promise.all([
    prisma.portfolioItem.findMany({
      where: { userId: user.id },
      include: { evidence: true },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
    }),
    getLinkedInAccount(user.id),
    prisma.linkedinPost.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
      select: { portfolioItemId: true, postUrl: true },
    }),
  ]);

  // Most recent share per item.
  const lastShare = new Map<string, string>();
  for (const share of shares) {
    if (share.portfolioItemId && !lastShare.has(share.portfolioItemId)) {
      lastShare.set(share.portfolioItemId, share.postUrl);
    }
  }

  return (
    <>
      <PageTitle title="Portfolio">
        {items.length ? (
          <>
            What you’ve added.{" "}
            {user.publicPortfolio ? (
              <Link href={`/p/${user.slug}`} className="link">
                See the public page
              </Link>
            ) : (
              <Link href="/app/settings" className="link">
                Your public page is off
              </Link>
            )}
          </>
        ) : null}
      </PageTitle>

      {items.length === 0 ? (
        <p>
          Nothing here yet. Items appear once you{" "}
          <Link href="/app" className="link">
            approve them
          </Link>
          .
        </p>
      ) : (
        <div className="space-y-10">
          {groupIntoSections(items).map(({ section, items: sectionItems }) => (
            <section key={section.id}>
              <h2 className="px-1">{section.title}</h2>
              <ul className="panel mt-2.5">
                {sectionItems.map((item) => (
                  <li key={item.id} className="py-4 break-words">
                    <h3>{item.title}</h3>
                    <p className="flex items-center gap-1.5 text-[13px] text-soft">
                      <SourceIcon type={item.evidence.sourceType} size={13} />
                      {sourceName(item.evidence.sourceType, item.evidence.payload)}
                      {item.published ? "" : " · Hidden"}
                    </p>
                    <p className="mt-1 line-clamp-2">{item.summary || item.description}</p>
                    <div className="mt-2 space-y-2 text-sm">
                      <details>
                        <summary className="w-fit text-soft">Edit</summary>
                        <PortfolioEditor item={item} />
                      </details>
                      {linkedin ? (
                        <LinkedInShare
                          portfolioItemId={item.id}
                          needsReconnect={linkedin.expired || !linkedin.canPublish}
                          alreadySharedUrl={lastShare.get(item.id) ?? null}
                        />
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </>
  );
}
