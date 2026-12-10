import { FileText, Globe, PenLine } from "lucide-react";
import Image from "next/image";

const BRANDS = new Set(["github", "gitlab", "npm", "pypi", "devto", "orcid", "kaggle", "linkedin"]);

/** Decorative: always sits next to the source's name. */
export function SourceIcon({ type, size = 16 }: { type: string; size?: number }) {
  if (BRANDS.has(type)) {
    return <Image src={`/connectors/${type}.svg`} alt="" width={size} height={size} unoptimized className="shrink-0" />;
  }
  const Icon = type === "website" ? Globe : type === "arxiv" ? FileText : PenLine;
  return <Icon size={size} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />;
}
