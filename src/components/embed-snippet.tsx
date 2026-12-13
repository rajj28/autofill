"use client";

import { Button } from "@/components/ui";
import { useState } from "react";

/** For sites that are not built from a GitHub repository. Works with any framework. */
export function EmbedSnippet({ appUrl, slug }: { appUrl: string; slug: string }) {
  const [copied, setCopied] = useState(false);
  const snippet = `<div id="provenance"></div>\n<script src="${appUrl}/embed.js" data-slug="${slug}" data-styles="basic"></script>`;

  function copy() {
    navigator.clipboard?.writeText(snippet).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      },
      () => setCopied(false)
    );
  }

  return (
    <div className="space-y-2">
      <p className="text-soft">Paste this where you want your work to appear. It stays up to date by itself.</p>
      <pre className="overflow-x-auto rounded-xl border border-line bg-white/70 p-3 text-[13px] leading-5">
        <code>{snippet}</code>
      </pre>
      <div className="flex items-center gap-4 text-sm">
        <Button type="button" variant="ghost" onClick={copy}>
          {copied ? "Copied" : "Copy"}
        </Button>
        <a href={`${appUrl}/api/portfolio/${slug}`} target="_blank" rel="noreferrer" className="link">
          Same data as JSON
        </a>
      </div>
      <p className="text-[13px] text-soft">
        Remove <code>data-styles</code> to style it yourself with the <code>pv-</code> classes. Your public page must be
        on.
      </p>
    </div>
  );
}
