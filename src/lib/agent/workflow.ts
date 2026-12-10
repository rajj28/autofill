import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import type { PortfolioStudy } from "../site/study";
import type { DiscoveredItem } from "../sources/types";
import type { CurationResult } from "../curation/heuristic";
import { destinationFor } from "../site/study-destination";
import { sectionForEvidence } from "../portfolio/sections";
import { shouldAutoPublish, type AutopilotSettings } from "../portfolio/autopilot";

type Decision = { item: DiscoveredItem; curation: CurationResult };
const State = Annotation.Root({
  study: Annotation<PortfolioStudy | undefined>(),
  items: Annotation<DiscoveredItem[]>(),
  decisions: Annotation<Decision[]>(),
});

export async function runPortfolioWorkflow(steps: {
  collect: () => Promise<PortfolioStudy | undefined>;
  inspect: () => Promise<DiscoveredItem[]>;
  judge: (item: DiscoveredItem, study?: PortfolioStudy) => Promise<CurationResult>;
  settings?: AutopilotSettings;
  progress?: (step: "collector" | "code" | "judge") => Promise<unknown>;
}) {
  const graph = new StateGraph(State)
    .addNode("knowledge_collector", async () => {
      await steps.progress?.("collector");
      return { study: await steps.collect() };
    })
    .addNode("code_master", async () => {
      await steps.progress?.("code");
      return { items: await steps.inspect() };
    })
    .addNode("judge", async ({ items, study }) => {
      await steps.progress?.("judge");
      const decisions: Decision[] = [];
      for (let offset = 0; offset < items.length; offset += 4) {
        decisions.push(...await Promise.all(items.slice(offset, offset + 4).map(async (item) => ({
          item, curation: await steps.judge(item, study),
        }))));
      }
      decisions.sort((a, b) =>
        Number(b.curation.recommendation === "add") - Number(a.curation.recommendation === "add") ||
        b.curation.significance - a.curation.significance || b.curation.confidence - a.curation.confidence ||
        a.item.externalId.localeCompare(b.item.externalId));
      const remaining = new Map<string, number>();
      const settings = steps.settings;
      if (study && settings) {
        for (const decision of decisions) {
          if (!shouldAutoPublish(settings, decision.curation)) continue;
          const section = sectionForEvidence(decision.item);
          const destination = destinationFor(study, section);
          if (destination?.capacity === undefined) continue;
          const slots = remaining.get(section) ?? (destination.capacity - destination.entries.length);
          if (slots > 0) remaining.set(section, slots - 1);
          else decision.curation = { ...decision.curation, uncertainFields: ["portfolio section capacity"] };
        }
      }
      return { decisions };
    })
    .addEdge(START, "knowledge_collector")
    .addEdge("knowledge_collector", "code_master")
    .addEdge("code_master", "judge")
    .addEdge("judge", END)
    .compile();
  return graph.invoke({ items: [], decisions: [] }, { runName: "Autofill portfolio workflow" });
}
