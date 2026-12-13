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

describe("databases a site uses without a package in its root manifest", () => {
  it("sees Supabase or Firebase loaded in a page", () => {
    const page = `<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script><script>const db = supabase.createClient(URL, KEY); db.from("projects").select()</script>`;
    expect(detectDataStore([{ path: "index.html", source: page }], [])).toMatchObject({ kind: "postgres", name: "PostgreSQL (Supabase)", table: "projects", evidence: ["index.html"] });
    const firebase = `<script src="https://www.gstatic.com/firebasejs/9.0.0/firebase-app-compat.js"></script>`;
    expect(detectDataStore([{ path: "index.html", source: firebase }], [])?.kind).toBe("firebase");
  });

  it("reads a Django or Flask backend's packages, settings and models", () => {
    const django = detectDataStore([
      { path: "api/requirements.txt", source: "Django==4.2\npsycopg2-binary>=2.9\n" },
      { path: "api/portfolio/models.py", source: "class Education(models.Model):\n    school = models.CharField()\n\nclass Project(models.Model):\n    title = models.CharField()\n" },
    ], []);
    expect(django).toMatchObject({ kind: "postgres", table: "portfolio_project" });
    const flask = detectDataStore([
      { path: "config.py", source: `SQLALCHEMY_DATABASE_URI = "mysql+pymysql://u:p@h/db"` },
      { path: "models/models.py", source: `class PortfolioItem(db.Model):\n    id = db.Column(db.Integer)\n` },
    ], []);
    expect(flask).toMatchObject({ kind: "mysql", table: "portfolio_item" });
    expect(detectDataStore([{ path: "requirements.txt", source: "flask\nrequests\n" }], [])).toBeNull();
  });
});
