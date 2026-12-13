import { PORTFOLIO_SECTIONS } from "../portfolio/sections";
import type { PortfolioStudy } from "./study";

export function destinationFor(study: PortfolioStudy, section: string) {
  if (study.partial || study.backends?.some((backend) => backend.sections.includes(section))) return null;
  const matches = study.destinations.filter((entry) => entry.section === section);
  const eligible = matches.filter(({ appendable, capacity, entries, layoutUncertain, generatedBy }) =>
    appendable && !layoutUncertain && !generatedBy && (capacity === undefined || entries.length < capacity));
  const expandable = eligible.filter(({ capacity }) => capacity === undefined);
  if (expandable.length === 1 && matches.every((entry) => entry === expandable[0] || entry.capacity !== undefined)) {
    return expandable[0];
  }
  return matches.length === 1 ? eligible[0] ?? null : null;
}

/** Why nothing can be added to a section, in words for the person who owns the site. Null when it can. */
export function whyNoDestination(study: PortfolioStudy, section: string): string | null {
  if (destinationFor(study, section)) return null;
  const title = PORTFOLIO_SECTIONS.find(({ id }) => id === section)?.title ?? section;
  if (study.partial) return "your site’s code is too large for me to read completely";
  if (study.backends?.some((backend) => backend.sections.includes(section))) {
    const store = study.backends.find(({ name }) => name !== "Backend API")?.name;
    return `your site loads ${title} from ${store ?? "an API"}, not from a list in its code`;
  }
  const matches = study.destinations.filter((entry) => entry.section === section);
  if (!matches.length) {
    const page = study.handWritten?.find((entry) => entry.section === section)?.path.split("/").at(-1);
    return page ? `your ${title} are written by hand into ${page}, not kept in a list I can add to` : `your site’s code has no ${title} list`;
  }
  const generated = matches.find(({ generatedBy }) => generatedBy);
  if (generated && matches.every(({ appendable, generatedBy }) => !appendable || generatedBy)) {
    return `${generated.generatedBy} rewrites your ${title} list, so anything I added would be overwritten`;
  }
  if (matches.every(({ capacity, entries }) => capacity !== undefined && entries.length >= capacity)) return `the ${title} section is full`;
  if (matches.filter(({ appendable }) => appendable).length > 1) return `your site has more than one ${title} list and I can’t tell which to use`;
  return `entries in ${title} need details I can’t fill in reliably`;
}

/** What the website shows now, section by section. */
export function describeSite(study: PortfolioStudy) {
  return PORTFOLIO_SECTIONS.flatMap(({ id, title }) => {
    const lists = study.destinations.filter(({ section }) => section === id);
    if (!lists.length && !study.backends?.some(({ sections }) => sections.includes(id))) return [];
    return [{ title, entries: [...new Set(lists.flatMap(({ path, binding, entries }) =>
      entries.length
        ? entries.map((entry) => entry.title)
        : study.inventory?.find((found) => found.path === path && found.label === binding)?.entries ?? []
    ))], cannotAdd: whyNoDestination(study, id) }];
  });
}
