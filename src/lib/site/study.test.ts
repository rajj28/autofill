import { describe, expect, it } from "vitest";
import type { PortfolioPayload } from "../portfolio/payload";
import { inspectDestinations, inspectHandWritten, planStudiedChanges, PortfolioStudySchema } from "./study";

const page = (summary: string) => `
const PROJECTS = [
  {
    n: '01', name: 'Tide clock', year: '2025', role: 'C++', note: 'Shows the tide', url: 'https://example.com/tide',
    summary: 'A wall clock that shows the local tide.', where: ['Harbours'], how: ['Reads a table'], results: [{ v: '1', l: 'clock' }],
    stack: ['C++'], diagram: { alt: 'a' },
  },
]
const Study = ({ p }) => <>{p.note}${summary}{p.diagram && <i />}{p.where?.length > 0 && 1}{p.how?.length > 0 && 1}{p.results?.length > 0 && 1}{p.stack?.length > 0 && 1}</>
export default () => PROJECTS.map((p) => <Study key={p.n} p={p} />)
`;

function plan(source: string, item: { summary: string; description: string }) {
  const files = [{ path: "src/App.jsx", source }];
  const study = PortfolioStudySchema.parse({
    revision: "r", scannedAt: "", framework: "react", fileCount: 1, scannedFiles: 1, partial: false, routes: [], databaseFiles: [],
    destinations: inspectDestinations(files),
  });
  const items = [{ id: "a", title: "Kiln", url: "https://example.com/kiln", links: [], skills: ["Go"], role: null, occurredAt: "2026-01-02", source: "github", ...item }];
  const result = planStudiedChanges(study, files, { sections: [{ id: "projects", title: "Projects", items }] } as unknown as PortfolioPayload);
  expect(result.skipped).toEqual([]);
  return result.additions[0].text!;
}

describe("adding a case study", () => {
  const same = { summary: "Controls a kiln.", description: "Controls a kiln." };

  it("doesn't say the same thing twice", () => {
    const text = plan(page("{p.summary && <p>{p.summary}</p>}"), same);
    expect(text).toContain("note: 'Controls a kiln.'");
    expect(text).not.toContain("summary:");
  });

  it("keeps the summary when it says more, or when the page needs one", () => {
    expect(plan(page("{p.summary && <p>{p.summary}</p>}"), { ...same, description: "Controls a kiln over Wi-Fi." })).toContain("summary: 'Controls a kiln over Wi-Fi.'");
    expect(plan(page("<p>{p.summary.trim()}</p>"), same)).toContain("summary:");
  });
});

function planFiles(files: { path: string; source: string }[], handWritten?: { section: string; path: string }[]) {
  const study = PortfolioStudySchema.parse({
    revision: "r", scannedAt: "", framework: "react", fileCount: files.length, scannedFiles: files.length, partial: false, routes: [], databaseFiles: [],
    destinations: inspectDestinations(files), handWritten,
  });
  const item = { id: "a", title: "Kiln Control", url: "https://github.com/me/kiln", links: [], skills: ["Go"], role: null,
    occurredAt: "2026-03-02T10:00:00.000Z", source: "github", summary: "Controls a kiln.", description: "Controls a kiln over Wi-Fi." };
  return { study, ...planStudiedChanges(study, files, { sections: [{ id: "projects", title: "Projects", items: [item] }] } as unknown as PortfolioPayload) };
}

describe("other people's site layouts", () => {
  it("adds to a list inside an object, copying a link to the same website", () => {
    const data = `export const DATA = {
  name: "Sam",
  projects: [
    {
      title: "Magic",
      href: "https://magic.dev",
      dates: "June 2023 - Present",
      active: true,
      description: "Components.",
      technologies: ["React"],
      links: [
        { type: "Website", href: "https://magic.dev", icon: <Icons.globe className="size-3" /> },
        { type: "Source", href: "https://github.com/sam/magic", icon: <Icons.github className="size-3" /> },
      ],
      image: "",
      video: "https://cdn.dev/magic.mp4",
    },
    {
      title: "Chat",
      href: "https://chat.dev",
      dates: "Jan 2024 - Feb 2024",
      active: true,
      description: "A chat.",
      technologies: ["Next.js"],
      links: [{ type: "Website", href: "https://chat.dev", icon: <Icons.globe className="size-3" /> }],
      image: "/chat.png",
      video: "",
    },
  ],
} as const;
`;
    const page = `import { DATA } from "@/data/resume";\nimport { ProjectCard } from "@/components/project-card";\nexport default () => DATA.projects.map((p) => <ProjectCard key={p.title} {...p} />);`;
    const card = `interface Props { title: string; image?: string; video?: string; links?: readonly { href: string }[] }`;
    const { changes, skipped } = planFiles([
      { path: "src/data/resume.tsx", source: data }, { path: "src/app/page.tsx", source: page }, { path: "src/components/project-card.tsx", source: card },
    ]);
    expect(skipped).toEqual([]);
    const added = changes.get("src/data/resume.tsx")!.slice(data.indexOf("  ],\n} as const"));
    expect(added).toContain('title: "Kiln Control"');
    expect(added).toContain('dates: "Mar 2026"');
    expect(added).toContain("active: true");
    expect(added).toContain('{ type: "Source", href: "https://github.com/me/kiln", icon: <Icons.github className="size-3" /> }');
    expect(added).toContain('image: ""');
  });

  it("leaves out what the page checks for, and labels a new link plainly", () => {
    const portfolio = `const bigProjects = {
  title: "Big Projects",
  projects: [
    { image: require("./a.webp"), projectName: "Saaya", projectDesc: "Health.", footerLink: [{ name: "Visit Website", url: "http://saaya.com/" }] },
    { image: require("./b.webp"), projectName: "Nextu", projectDesc: "School.", footerLink: [{ name: "Visit Website", url: "http://nextu.se/" }] },
  ],
  display: true
};
export { bigProjects };
`;
    const view = `import { bigProjects } from "../../portfolio";
export default () => bigProjects.projects.map((project) => <div>{project.image ? <img src={project.image} /> : null}{project.projectName}{project.projectDesc}</div>);`;
    const { changes, skipped } = planFiles([{ path: "src/portfolio.js", source: portfolio }, { path: "src/containers/StartupProject.js", source: view }]);
    expect(skipped).toEqual([]);
    const added = changes.get("src/portfolio.js")!;
    expect(added).toContain('projectName: "Kiln Control"');
    expect(added).toContain('projectDesc: "Controls a kiln."');
    expect(added).toContain('footerLink: [{ name: "GitHub", url: "https://github.com/me/kiln" }]');
    expect(added.match(/require\(/g)).toHaveLength(2);
  });

  it("adds a Markdown file in the folder's own style, and undo deletes it", async () => {
    const entry = (title: string, show: boolean, external: string) =>
      `---\ndate: '2019-11-12'\ntitle: '${title}'\ngithub: 'https://github.com/b/${title}'\nexternal: '${external}'\ntech:\n  - Vue\n  - JS\nshowInProjects: ${show}\n---\n\nA ${title}.\n`;
    const files = [
      { path: "content/projects/Halcyon.md", source: entry("Halcyon", true, "") },
      { path: "content/projects/Moms.md", source: entry("Moms", false, "https://moms.org") },
      { path: "src/components/projects.js", source: `const q = graphql\`{ allMarkdownRemark(filter: { fileAbsolutePath: { regex: "/content/projects/" } }) { nodes { frontmatter { title github external tech } } } }\`;` },
    ];
    const { changes, skipped, additions } = planFiles(files);
    expect(skipped).toEqual([]);
    expect([...changes.keys()]).toEqual(["content/projects/KilnControl.md"]);
    expect(changes.get("content/projects/KilnControl.md")).toBe(
      "---\ndate: '2026-03-02'\ntitle: 'Kiln Control'\ngithub: 'https://github.com/me/kiln'\nexternal: ''\ntech:\n  - Go\nshowInProjects: true\n---\n\nControls a kiln over Wi-Fi.\n"
    );
    const { removeAddition } = await import("./undo");
    expect(removeAddition(changes.get("content/projects/KilnControl.md")!, additions[0])).toBeNull();
    expect(() => removeAddition("edited", additions[0])).toThrow(/edited/);
  });

  it("refuses a list a script rewrites, and says why", () => {
    const { skipped } = planFiles([
      { path: "src/shared/opensource/projects.json", source: `[{ "id": "1", "name": "a", "url": "https://github.com/a/a", "description": "x" }]` },
      { path: "src/pages/Projects.js", source: `import ProjectsData from "../shared/opensource/projects.json";` },
      { path: "git_data_fetcher.mjs", source: `fs.writeFile("./src/shared/opensource/projects.json", data, () => {});` },
    ]);
    expect(skipped).toEqual(["Kiln Control: git_data_fetcher.mjs rewrites your Projects list, so anything I added would be overwritten"]);
  });

  it("explains cards written by hand", () => {
    const page = `export default () => <><ProjectCard title="A" ghLink="x" /><ProjectCard title="B" ghLink="y" /></>;`;
    const files = [{ path: "src/components/Projects/Projects.js", source: page }];
    expect(inspectHandWritten(files)).toEqual([{ section: "projects", path: "src/components/Projects/Projects.js" }]);
    expect(planFiles(files, inspectHandWritten(files)).skipped).toEqual(["Kiln Control: your Projects are written by hand into Projects.js, not kept in a list I can add to"]);
  });
});
