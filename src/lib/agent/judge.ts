import { curateItem } from "../curation/ai";
import type { CurationResult } from "../curation/heuristic";
import { sectionForEvidence } from "../portfolio/sections";
import { alreadyOnSite, destinationFor, type PortfolioStudy } from "../site/study";
import type { DiscoveredItem } from "../sources/types";
import { hasInspectedCode } from "./code-master";

export async function judgePortfolioItem(item: DiscoveredItem, study?: PortfolioStudy, targetRole?: string): Promise<CurationResult> {
  const curation = await curateItem(item, targetRole);
  if (study && (alreadyOnSite(study, item.title, item.url) || alreadyOnSite(study, curation.suggestedTitle, item.url))) {
    return { ...curation, recommendation: "skip", whyItMatters: "This item is already on your website." };
  }

  const uncertain = new Set(curation.uncertainFields);
  if (item.sourceType === "github" && item.kind === "project" && !hasInspectedCode(item)) {
    uncertain.add("implementation evidence");
  }
  const section = sectionForEvidence(item);
  if (study && !destinationFor(study, section)) {
    const matches = study.destinations.filter((destination) => destination.section === section);
    if (study.backends?.some((backend) => backend.sections.includes(section)) || (!matches.length && study.backends?.length)) {
      uncertain.add("portfolio backend access or confirmed destination");
    } else if (matches.length && matches.every(({ capacity, entries }) => capacity !== undefined && entries.length >= capacity)) {
      uncertain.add("portfolio section capacity");
    } else {
      uncertain.add("website destination");
    }
  }
  return { ...curation, uncertainFields: [...uncertain] };
}
