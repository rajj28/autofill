import type { PortfolioPayload } from "../portfolio/payload";
import type { AgentAnswer } from "./portfolio-agent";
import { searchItems, tokenize } from "./tools";

const RESULT_LIMIT = 3;
const QUESTION_WORDS = new Set(
  "any best build built can could examples experience expertise find know learn list made most portfolio project projects published recent recently see show skill skills some stack strongest use uses work worked would".split(" ")
);

function excerpt(text: string, limit: number): string {
  const compact = text.trim().replace(/\s+/g, " ");
  return compact.length > limit ? `${compact.slice(0, limit - 1).trimEnd()}…` : compact;
}

export function answerFromPortfolio(payload: PortfolioPayload, question: string): AgentAnswer {
  const words = tokenize(question);
  const nameWords = tokenize(payload.profile.name ?? "");
  const terms = words.filter((word) => !QUESTION_WORDS.has(word) && !nameWords.includes(word));
  const asksForSkills = terms.length === 0 && /\b(skills?|expertise|stack)\b/i.test(question);
  const asksForProjects = terms.length === 0 && /\bprojects?\b/i.test(question);
  const asksForWork =
    terms.length === 0 && /\b(portfolio|work|worked|built)\b/i.test(question);

  let results = searchItems(payload, terms.join(" "), RESULT_LIMIT);
  if (asksForSkills) {
    results = payload.items.filter((item) => item.skills.length > 0).slice(0, RESULT_LIMIT);
  } else if (asksForProjects) {
    results = payload.items.filter((item) => item.kind === "project").slice(0, RESULT_LIMIT);
  } else if (asksForWork) {
    results = payload.items.slice(0, RESULT_LIMIT);
  }

  if (results.length === 0) {
    return { answer: "I couldn't find a matching item in this portfolio.", citations: [] };
  }

  return {
    answer: results
      .map((item) => {
        const title = excerpt(item.title, 120);
        const details = excerpt(
          asksForSkills ? item.skills.join(", ") : item.summary.trim() || item.description,
          360
        );
        return details ? `${title}: ${details}` : title;
      })
      .join("\n\n"),
    citations: results.map(({ id, title, url }) => ({ id, title, url })),
  };
}
