"use client";

import { scanSiteContentAction, selectContentFileAction } from "@/app/actions";
import { Notice } from "@/components/ui";
import { useState, useTransition } from "react";

type Candidate = {
  path: string;
  entryCount: number;
  fields: string[];
  unmapped: string[];
  kind: "json" | "module";
  exportName: string | null;
  opaqueKeys: string[];
};

type Result = { candidates?: Candidate[]; rejected?: { path: string; reason: string }[]; error?: string };

/** Finds content files the site already renders, so nobody has to know where their generator looks. */
export function ContentScanner({ currentPath, strategy }: { currentPath: string; strategy: string }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<Result | null>(null);

  function scan() {
    start(async () => {
      setResult(null);
      setResult(await scanSiteContentAction());
    });
  }

  function choose(path: string) {
    start(async () => {
      const response = await selectContentFileAction(path);
      if (response.error) setResult({ error: response.error });
    });
  }

  return (
    <div className="space-y-2 text-sm">
      <p>
        {strategy === "append" ? "Adding to" : "Writing"} <code className="text-[13px] break-all">{currentPath}</code>.{" "}
        <button type="button" className="link" disabled={pending} onClick={scan}>
          {pending ? "Looking…" : "Find content files"}
        </button>
      </p>
      {result?.error ? <Notice tone="bad">{result.error}</Notice> : null}
      {result?.candidates?.length ? (
        <ul className="panel">
          {result.candidates.map((candidate) => {
            const skipped = [...candidate.unmapped, ...candidate.opaqueKeys];
            return (
              <li key={candidate.path} className="py-2">
                <div className="flex items-center justify-between gap-3">
                  <code className="min-w-0 text-[13px] break-all">{candidate.path}</code>
                  {candidate.path === currentPath && strategy === "append" ? (
                    <span className="text-ok">In use</span>
                  ) : (
                    <button type="button" className="link shrink-0" disabled={pending} onClick={() => choose(candidate.path)}>
                      Use this
                    </button>
                  )}
                </div>
                <p className="text-[13px] text-soft">
                  {candidate.entryCount} {candidate.entryCount === 1 ? "entry" : "entries"}. Fills in{" "}
                  {candidate.fields.join(", ") || "nothing"}
                  {skipped.length ? `. Leaves out ${skipped.join(", ")}` : ""}.
                </p>
              </li>
            );
          })}
        </ul>
      ) : result?.candidates ? (
        <p className="text-soft">No file with a plain list of entries was found.</p>
      ) : null}
      {result?.rejected?.length ? (
        <ul className="text-[13px] text-soft">
          {result.rejected.map(({ path, reason }) => (
            <li key={path}>
              <code>{path}</code>: {reason}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
