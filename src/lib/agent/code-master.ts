import type { Octokit } from "octokit";
import type { DiscoveredItem } from "../sources/types";
import ts from "typescript";
import { z } from "zod";

const IMPLEMENTATION = /\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|swift|rb|php|cs|cpp|cc|c|vue|svelte)$/i;
const EXCLUDED = /(?:^|[/.])(?:vendor|node_modules|dist|build|fixtures?|examples?|generated|tests?|spec|__tests__|env|secrets?|credentials?|config|lock|mocks?)(?:[/.]|$)/i;
const TEST = /(?:^|\/)(?:tests?|__tests__)\/|(?:\.(?:test|spec)\.[^/]+|_test\.go|test_\w+\.py)$/i;

const sourceSignals = [
  ["HTTP requests or handlers", /\b(?:fetch\s*\(|axios\.|http\.(?:Handle|Get|Post)|(?:app|router)\.(?:get|post|put|patch)\s*\()/],
  ["Database queries", /\.(?:findMany|findOne|insertOne|updateOne|query|execute)\s*\(|\bSELECT\b[\s\S]{0,80}\bFROM\b/],
  ["Parallel or asynchronous work", /\bPromise\.(?:all|allSettled)\s*\(|\basyncio\.(?:gather|create_task)\b|^\s*go\s+\w+\(/m],
  ["Input validation", /\b(?:safeParse|z\.object|validate\w*Input|Schema\.validate|BaseModel)\b/],
  ["Rendering or UI state", /\b(?:useState|useEffect|createElement|requestAnimationFrame|drawImage|useFrame)\s*\(/],
  ["Binary or media processing", /\b(?:VideoEncoder|VideoDecoder|AudioContext|GPUDevice|MediaStream|image\.Decode)\b/],
] as const;

/** Mask comments and string literals before looking for implementation signals. */
function sourceWithoutTrivia(source: string, fileName: string): string {
  if (!/\.[cm]?[jt]sx?$/i.test(fileName)) return source;

  const chunks: string[] = [];
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, source);
  let kind: ts.SyntaxKind;
  while ((kind = scanner.scan()) !== ts.SyntaxKind.EndOfFileToken) {
    const text = scanner.getTokenText();
    switch (kind) {
      case ts.SyntaxKind.SingleLineCommentTrivia:
      case ts.SyntaxKind.MultiLineCommentTrivia:
      case ts.SyntaxKind.StringLiteral:
      case ts.SyntaxKind.NoSubstitutionTemplateLiteral:
        chunks.push(text.replace(/[^\r\n]/g, " "));
        break;
      default:
        chunks.push(text);
    }
  }
  return chunks.join("");
}

export function observeImplementation(source: string, fileName: string) {
  const symbols = new Set<string>();
  const dependencies = new Set<string>();
  if (/\.[cm]?[jt]sx?$/i.test(fileName)) {
    const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest);
    for (const statement of file.statements) {
      if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
        dependencies.add(statement.moduleSpecifier.text);
      }
      if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name) {
        symbols.add(statement.name.text);
      }
      if (ts.isVariableStatement(statement)) {
        for (const { name, initializer } of statement.declarationList.declarations) {
          if (ts.isIdentifier(name) && initializer && (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))) {
            symbols.add(name.text);
          }
        }
      }
    }
  } else {
    for (const match of source.matchAll(/^\s*(?:(?:export|pub|async|public|private|static)\s+)*(?:def|func|fn|class|struct)\s+(?:\([^)\r\n]+\)\s*)?([A-Za-z_$][\w$]*)/gm)) {
      symbols.add(match[1]);
    }
    for (const match of source.matchAll(/^\s*(?:from|import|use)\s+["']?([A-Za-z_.][\w./:-]*)/gm)) {
      if (match[1] !== "(") dependencies.add(match[1]);
    }
  }
  const implementation = sourceWithoutTrivia(source, fileName);
  return {
    symbols: [...symbols].filter((name) => name.length <= 80).slice(0, 10),
    dependencies: [...dependencies].filter((name) => /^[\w@./:-]{1,100}$/.test(name)).slice(0, 10),
    behavior: sourceSignals.flatMap(([label, pattern]) => pattern.test(implementation) ? [label] : []),
  };
}

const inspectedCodeSchema = z.object({
  samples: z.array(z.object({
    path: z.string(), sha: z.string(), lines: z.number().min(8),
    symbols: z.array(z.string()).default([]),
    dependencies: z.array(z.string()).default([]),
    behavior: z.array(z.string()).default([]),
  })),
  testFiles: z.number().default(0),
  ciFiles: z.number().default(0),
});

export function readCodeKnowledge(payload: unknown) {
  const code = payload && typeof payload === "object" && "code" in payload ? payload.code : null;
  const result = inspectedCodeSchema.safeParse(code);
  return result.success && result.data.samples.length ? result.data : null;
}

export async function inspectProjectCode(github: Octokit, repository: { owner: string; repo: string; branch: string }) {
  const { owner, repo, branch } = repository;
  const { data } = await github.rest.git.getTree({ owner, repo, tree_sha: branch, recursive: "true" });
  const blobs = data.tree.filter(({ path, type, mode }) => path && type === "blob" && mode === "100644");
  const candidates = blobs.filter(({ path, size, sha }) => sha && size && size >= 140 && size <= 32_000 &&
    IMPLEMENTATION.test(path!) && !EXCLUDED.test(path!) && !/\.(?:min|d)\.[jt]sx?$/i.test(path!));
  const score = ({ path, size }: typeof candidates[number]) => (
    (/(?:^|\/)(?:src|app|lib|server|engine|internal)\//i.test(path!) ? 4 : 0) +
    (/(?:^|\/)(?:main|index|app)\.[^.]+$/i.test(path!) ? 2 : 0) + Math.min((size ?? 0) / 1000, 4)
  );
  const samples = await Promise.all(candidates.sort((a, b) => score(b) - score(a) || a.path!.localeCompare(b.path!)).slice(0, 2)
    .map(async ({ path, sha }) => {
      const { data: blob } = await github.rest.git.getBlob({ owner, repo, file_sha: sha! });
      if (blob.encoding !== "base64" || (blob.size ?? 0) > 32_000 || blob.content.length > 45_000) return null;
      const source = Buffer.from(blob.content, "base64").toString("utf8");
      const lines = source.split(/\r?\n/).filter((line) => line.trim() && !/^\s*(?:\/\/|# |\*)/.test(line)).length;
      return { path: path!, sha: sha!, lines, ...observeImplementation(source, path!) };
    }));
  return {
    tree: data.sha,
    partial: Boolean(data.truncated),
    implementationFiles: candidates.length,
    samples: samples.filter((sample) => sample !== null && sample.lines >= 8),
    testFiles: blobs.filter(({ path }) => TEST.test(path!)).length,
    ciFiles: blobs.filter(({ path }) => /^(?:\.github\/workflows\/|\.gitlab-ci\.yml$)/.test(path!)).length,
  };
}

export function hasInspectedCode(item: DiscoveredItem) {
  return readCodeKnowledge(item.payload) !== null;
}
