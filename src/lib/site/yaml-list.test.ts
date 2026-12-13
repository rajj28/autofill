import { describe, expect, it } from "vitest";
import { yamlLists, yamlReport } from "./yaml-list";
import { inspectDestinations, inspectScouted } from "./study";
import { parserReport } from "./site-agents";

const CONFIG = `title: Me\nauthor:\n  name: X\nprojects:\n- title: Kiln\n  url: https://x.dev/kiln\n  tags:\n    - C++\n\n- title: "Loom & Co"\n  description: A long text wrapped\n    onto two lines.\n  url: https://x.dev/loom\nsocial:\n  - github\n`;

describe("YAML lists", () => {
  it("reads a keyed list, a whole-file list and a nested one, and nothing else", () => {
    expect(yamlLists(CONFIG)).toEqual([{ key: "projects", items: [
      { title: "Kiln", url: "https://x.dev/kiln", tags: ["C++"] },
      { title: "Loom & Co", description: "A long text wrapped\n  onto two lines.", url: "https://x.dev/loom" },
    ] }]);
    expect(yamlLists(`- name: A\n  link: a\n-   name: B\n    link: b\n`)).toEqual([{ key: "", items: [{ name: "A", link: "a" }, { name: "B", link: "b" }] }]);
    expect(yamlLists(`params:\n  portfolio:\n    items:\n      - title: One\n        img: 1.png\n`)[0].key).toBe("params.portfolio.items");
    expect(yamlLists(`a:\n\t- title: x\n`)).toEqual([]);
  });

  it("tells the reviewer what the change did", () => {
    expect(yamlReport(CONFIG, CONFIG.replace("social:", "- title: New\n  url: https://n.dev\nsocial:"))).toContain("2 entries before, 3 after");
    expect(yamlReport(CONFIG, CONFIG.replace("- title: Kiln\n  url", "- title: Kiln\n url"))).toContain("can't be read");
    expect(parserReport("_config.yml", CONFIG, CONFIG.replace("social:", "- title: New\n  url: https://n.dev\nsocial:"))).toContain("3 after");
  });

  it("finds a Jekyll list a page reads, and confirms one the scout names", () => {
    const files = [
      { path: "_config.yml", source: CONFIG },
      { path: "_data/experience.yml", source: `- company: Acme\n  title: Engineer\n- company: Beta\n  title: Lead\n` },
      { path: "_includes/projects.html", source: "{% for p in site.projects %}<h3>{{ p.title }}</h3>{% endfor %}" },
    ];
    const found = inspectDestinations(files).map(({ path, binding, section }) => ({ path, binding, section }));
    expect(found).toEqual([{ path: "_config.yml", binding: "projects", section: "projects" }]);
    expect(inspectScouted({ kind: "list", file: files[1], binding: "experience", related: [] }, "experience")).toMatchObject({ path: "_data/experience.yml", binding: "", scouted: true });
  });
});
