import type { Curation, Evidence } from "@prisma/client";
import { ReviewButtons } from "@/components/review-buttons";
import { SourceIcon } from "@/components/source-icon";
import { readCodeKnowledge } from "@/lib/agent/code-master";
import { monthYear } from "@/lib/format";
import { kindLabel } from "@/lib/portfolio/sections";
import { sourceName } from "@/lib/sources/catalog";

function strings(value: unknown) {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

export function EvidenceRow({ item, showStatus }: { item: Evidence & { curation: Curation | null }; showStatus?: boolean }) {
  const { curation } = item;
  const uncertain = strings(curation?.uncertainFields);
  const skills = strings(curation?.skills);
  const code = readCodeKnowledge(item.payload);
  const meta = [
    kindLabel(item.kind, item.payload),
    sourceName(item.sourceType, item.payload),
    item.occurredAt ? monthYear(item.occurredAt) : null,
    showStatus && item.status !== "pending" ? (item.status === "approved" ? "Added" : "Skipped") : null,
  ].filter(Boolean);

  return (
    <li className="py-5 break-words">
      <h3>
        {item.url ? (
          <a href={item.url} target="_blank" rel="noreferrer" className="link">
            {curation?.suggestedTitle || item.title}
          </a>
        ) : (
          curation?.suggestedTitle || item.title
        )}
      </h3>
      <p className="flex items-center gap-1.5 text-[13px] text-soft">
        <SourceIcon type={item.sourceType} size={13} />
        {meta.join(" · ")}
      </p>
      <p className="mt-2 line-clamp-4">{curation?.suggestedDescription || item.summary}</p>
      {uncertain.length && item.status !== "approved" ? <p className="mt-2 text-sm text-bad">Check before adding: {uncertain.join(", ")}</p> : null}
      <ReviewButtons id={item.id} status={item.status} />
      {curation ? (
        <details className="mt-3 text-sm text-soft">
          <summary className="w-fit">Why this?</summary>
          <div className="mt-2 space-y-1.5 border-l border-line pl-3">
            <p>{curation.whyItMatters}</p>
            {curation.evidenceNotes ? <p>{curation.evidenceNotes}</p> : null}
            {skills.length ? <p>Skills: {skills.join(", ")}</p> : null}
            <p>
              Worth showing: {curation.significance}/100. Confidence: {curation.confidence}/100.
            </p>
            {code ? (
              <>
                <p>
                  {code.testFiles} test files, {code.ciFiles} CI files. Read:
                </p>
                <ul>
                  {code.samples.map(({ path, symbols }) => (
                    <li key={path}>
                      <code className="text-[13px]">{path}</code>
                      {symbols.length ? ` (${symbols.join(", ")})` : ""}
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </div>
        </details>
      ) : null}
    </li>
  );
}
