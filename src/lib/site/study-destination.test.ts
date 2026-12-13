import { describe, expect, it } from "vitest";
import { inspectDestinations, type PortfolioStudy } from "./study";
import { describeSite, whyNoDestination } from "./study-destination";

const source = `const projects = [{ title: "Tide clock", description: "Shows the tide.", url: "https://example.test/a" }];
export default () => projects.map((p) => p.title);`;
const study = (partial: Partial<PortfolioStudy> = {}): PortfolioStudy => ({
  revision: "r", scannedAt: "", framework: "Vite", fileCount: 1, scannedFiles: 1, partial: false, routes: [], databaseFiles: [],
  destinations: inspectDestinations([{ path: "src/App.jsx", source }]),
  ...partial,
});

describe("what the website can take", () => {
  it("lists what is there and where items can go", () => {
    expect(describeSite(study())).toEqual([{ title: "Projects", entries: ["Tide clock"], cannotAdd: null }]);
  });

  it("still names entries in a list it cannot add to", () => {
    const [projects] = study().destinations;
    const experience = { ...projects, section: "experience", binding: "EXPERIENCE", appendable: false, entries: [] };
    const inventory = [{ label: "EXPERIENCE", path: projects.path, entries: ["Harbour Labs"] }];
    expect(describeSite(study({ destinations: [experience], inventory }))[0].entries).toEqual(["Harbour Labs"]);
  });

  it("names the database a section comes from", () => {
    const backends = [{ name: "Supabase", paths: [], sections: [] }, { name: "Backend API", paths: [], sections: ["projects"] }];
    expect(whyNoDestination(study({ destinations: [], backends }), "projects")).toBe("your site loads Projects from Supabase, not from a list in its code");
    expect(describeSite(study({ destinations: [], backends }))).toHaveLength(1);
  });

  it("explains missing, full and partly read sites", () => {
    const [projects] = study().destinations;
    expect(whyNoDestination(study(), "credentials")).toContain("has no Credentials list");
    expect(whyNoDestination(study({ destinations: [{ ...projects, capacity: 1 }] }), "projects")).toContain("full");
    expect(whyNoDestination(study({ destinations: [{ ...projects, appendable: false }] }), "projects")).toContain("can’t fill in");
    expect(whyNoDestination(study({ partial: true }), "projects")).toContain("too large");
  });
});
