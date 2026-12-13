import { describe, expect, it } from "vitest";
import { appendToTsArray, listTsArrayNames, locateTsArray } from "./ts-append";
import { inspectDestinations } from "./study";
import { parserReport } from "./site-agents";

const VUE = `<template>\n  <div v-for="p in projects" :key="p.title"><h3>{{ p.title }}</h3></div>\n</template>\n\n<script setup lang="ts">\nconst projects: { title: string; url: string }[] = [\n  { title: "Kiln", url: "https://x.dev/kiln" },\n  { title: "Loom", url: "https://x.dev/loom" },\n];\n</script>\n`;
const SVELTE = `<script>\n  let projects = [\n    { title: "Kiln", url: "a" },\n    { title: "Loom", url: "b" },\n  ];\n</script>\n\n{#each projects as p}<h3>{p.title}</h3>{/each}\n`;
const ASTRO = `---\nimport Card from "../components/Card.astro";\nconst projects = [\n  { title: "Kiln", url: "a" },\n  { title: "Loom", url: "b" },\n];\n---\n<section>{projects.map((p) => <Card {...p} />)}</section>\n`;

describe("lists inside Vue, Svelte and Astro files", () => {
  it("finds the list in the script and writes into the file itself", () => {
    expect(listTsArrayNames(VUE, "src/components/Projects.vue")).toEqual(["projects"]);
    expect(listTsArrayNames(SVELTE, "src/lib/Projects.svelte")).toEqual(["projects"]);
    expect(listTsArrayNames(ASTRO, "src/pages/projects.astro")).toEqual(["projects"]);
    const after = appendToTsArray(VUE, "src/components/Projects.vue", [{ title: "Weft", url: "https://x.dev/weft" }], "projects");
    expect(after.startsWith(VUE.slice(0, VUE.indexOf(`{ title: "Loom"`)))).toBe(true);
    expect(after).toContain(`{ title: "Loom", url: "https://x.dev/loom" },\n  {`);
    expect(after.endsWith("</script>\n")).toBe(true);
    expect(locateTsArray(after, "src/components/Projects.vue", "projects").elements).toHaveLength(3);
  });

  it("is a destination when the template reads it, and the writer's change is checked as markup and script", () => {
    const found = inspectDestinations([{ path: "src/components/Projects.vue", source: VUE }]);
    expect(found.map(({ path, binding, section }) => ({ path, binding, section }))).toEqual([{ path: "src/components/Projects.vue", binding: "projects", section: "projects" }]);
    expect(parserReport("src/components/Projects.vue", VUE, VUE.replace(`  { title: "Loom"`, `  { title: "Loom",, `))).toMatch(/Tags balance\. Syntax errors: 0 before the change, [1-9]/);
    expect(parserReport("src/components/Projects.vue", VUE, VUE.replace("</h3>", ""))).toMatch(/Tags don't balance/);
  });
});
