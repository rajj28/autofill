import { describe, expect, it } from "vitest";
import { detectDataStore } from "./data-store";
import { entriesOf, isPrivateAddress, parseDatabaseUrl, pickTable, publicAddresses, readableError } from "./database";

describe("the site's database", () => {
  it("finds the table a site keeps its projects in, and nothing when there is no table", () => {
    const prisma = { path: "prisma/schema.prisma", source: `datasource db {\n  provider = "postgresql"\n}\nmodel Project {\n  id Int @id\n  title String\n}\n` };
    expect(detectDataStore([prisma], ["@prisma/client"])).toMatchObject({ kind: "postgres", table: "Project" });
    const mongo = { path: "models/project.js", source: `const Project = mongoose.model("Project", schema);` };
    expect(detectDataStore([mongo], ["mongoose"])).toMatchObject({ kind: "mongodb", table: "Project" });
    expect(detectDataStore([{ path: "src/app.ts", source: "export {}" }], ["react"])).toBeNull();
  });

  it("reads connection strings, and refuses anything else", () => {
    expect(parseDatabaseUrl("postgresql://u:p@db.example.com:5432/site?sslmode=require")).toMatchObject({ kind: "postgres", hosts: ["db.example.com"], database: "site" });
    expect(parseDatabaseUrl("mongodb+srv://u:p@cluster0.example.net/site")).toMatchObject({ kind: "mongodb", srv: true, database: "site" });
    expect(parseDatabaseUrl("mysql://u:p@h/db")).toHaveProperty("error");
    expect(parseDatabaseUrl("postgres://u:p@ /db")).toHaveProperty("error");
    expect(parseDatabaseUrl("")).toHaveProperty("error");
  });

  it("never connects to a private network", async () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"])
      expect(isPrivateAddress(ip), ip).toBe(true);
    expect(isPrivateAddress("8.8.8.8")).toBe(false);
    const local = parseDatabaseUrl("postgres://u:p@127.0.0.1:5432/db");
    if ("error" in local) throw new Error(local.error);
    await expect(publicAddresses(local, false)).rejects.toThrow();
  });

  it("picks the projects table and reads titles and links from its rows", () => {
    expect(pickTable(["users", "public.projects", "posts"], null)).toBe("public.projects");
    expect(pickTable(["users", "Work"], "Work")).toBe("Work");
    expect(entriesOf([{ name: "Kiln", repo_url: "https://x.dev/kiln" }, { name: "" }, { name: "Loom" }], ["id", "name", "repo_url"])).toEqual([
      { title: "Kiln", url: "https://x.dev/kiln" },
      { title: "Loom", url: null },
    ]);
  });

  it("explains a failure without the connection string or its password", () => {
    const url = "postgres://admin:s3cret@db.example.com/site";
    const text = readableError(new Error(`connect failed for ${url}`), url);
    expect(text).not.toContain("s3cret");
    expect(readableError(new Error("password authentication failed for user admin"), url)).toBe("The user name or password was refused.");
  });
});
