import ts from "typescript";
import { AppendError } from "./append";

/**
 * Append an entry to a hardcoded array inside a .ts/.tsx/.js/.jsx module.
 *
 * Many portfolios keep their content in a component or a data module rather
 * than a JSON file, so refusing to touch source would leave those users with
 * nothing. This does it safely, and the safety rests on four things:
 *
 *  1. A real TypeScript parser. Never a regular expression.
 *  2. The mutation is a SINGLE TEXT INSERTION at one offset. The rest of the
 *     file is copied byte-for-byte, by construction — so comments, formatting,
 *     imports, JSX and everything else cannot be disturbed. We never re-print
 *     the file through the TS emitter, which would reformat the whole thing.
 *  3. Post-parse validation. The result is re-parsed and rejected unless it is
 *     syntactically clean, still contains the same array, has exactly N more
 *     elements, and every pre-existing element's source text is unchanged.
 *  4. A conservative reader. Anything we cannot statically understand — a
 *     spread, a function call, a computed key, two candidate arrays — is a
 *     refusal, not a guess.
 *
 * What this still cannot verify is the member's full build: types, lint, and
 * their own invariants. That is why PR mode is the default, so their CI runs
 * before anything reaches their live site.
 */

export type TsArrayElement = {
  /** Exact source text of this element, used for the unchanged-check. */
  text: string;
  /** Statically extracted literal properties. Non-literals are not included. */
  value: Record<string, unknown>;
  /** Property names present but not statically readable (JSX, imports, calls). */
  opaqueKeys: string[];
};

export type TsArrayStyle = {
  /** Indentation string used for elements inside the array. */
  indent: string;
  /** Quote character used for string literals in this file. */
  quote: '"' | "'";
};

export type LocatedTsArray = {
  exportName: string;
  elements: TsArrayElement[];
  /** Offset to insert new element text at (immediately after the last element). */
  insertPos: number;
  /** True when the array is empty, which needs different insertion text. */
  empty: boolean;
  style: TsArrayStyle;
};

const SUPPORTED = /\.(tsx?|jsx?|mjs|cjs|vue|svelte|astro)$/i;
const COMPONENT = /\.(?:vue|svelte|astro)$/i;

/**
 * The script of a Vue or Svelte component (`<script>`) or an Astro page (its `---` fence), with the rest blanked to
 * spaces: offsets and lines stay those of the file, so a list found here is written into the file itself.
 */
export function scriptOf(source: string, fileName: string): string {
  if (!COMPONENT.test(fileName)) return source;
  const keep: [number, number][] = [];
  if (/\.astro$/i.test(fileName)) {
    const fence = /^(\s*---\r?\n)([\s\S]*?)\r?\n---/.exec(source);
    if (fence) keep.push([fence[1].length, fence[1].length + fence[2].length]);
  } else {
    for (const script of source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
      const start = script.index + script[0].length - "</script>".length - script[1].length;
      keep.push([start, start + script[1].length]);
    }
  }
  const blank = (text: string) => text.replace(/[^\r\n]/g, " ");
  let code = "";
  let at = 0;
  for (const [start, end] of keep) {
    code += blank(source.slice(at, start)) + source.slice(start, end);
    at = end;
  }
  return code + blank(source.slice(at));
}

const scriptName = (fileName: string) => (COMPONENT.test(fileName) ? `${fileName}.ts` : fileName);

export function isSourceModule(path: string) {
  return SUPPORTED.test(path);
}

function parse(source: string, fileName: string) {
  return ts.createSourceFile(
    scriptName(fileName),
    scriptOf(source, fileName),
    ts.ScriptTarget.Latest,
    /* setParentNodes */ true,
    fileName.endsWith(".tsx") || fileName.endsWith(".jsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );
}

/**
 * Syntactic validation via a public API. `transpileModule` reports syntax
 * diagnostics without needing a Program or type information.
 */
export function syntaxErrors(source: string, fileName: string): string[] {
  const result = ts.transpileModule(scriptOf(source, fileName), {
    fileName: scriptName(fileName),
    reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.Latest, jsx: ts.JsxEmit.Preserve, allowJs: true },
  });
  return (result.diagnostics ?? [])
    .filter((d) => d.category === ts.DiagnosticCategory.Error)
    .map((d) => ts.flattenDiagnosticMessageText(d.messageText, " "));
}

/** Read a literal initializer into a plain JS value, or report it opaque. */
function literalValue(node: ts.Expression): { ok: true; value: unknown } | { ok: false } {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return { ok: true, value: node.text };
  if (ts.isNumericLiteral(node)) return { ok: true, value: Number(node.text) };
  if (node.kind === ts.SyntaxKind.TrueKeyword) return { ok: true, value: true };
  if (node.kind === ts.SyntaxKind.FalseKeyword) return { ok: true, value: false };
  if (node.kind === ts.SyntaxKind.NullKeyword) return { ok: true, value: null };
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.operand)) {
    return { ok: true, value: -Number(node.operand.text) };
  }
  if (ts.isArrayLiteralExpression(node)) {
    const out: unknown[] = [];
    for (const el of node.elements) {
      const inner = literalValue(el);
      if (!inner.ok) return { ok: false };
      out.push(inner.value);
    }
    return { ok: true, value: out };
  }
  // `as const`, `satisfies T`, and parentheses wrap a value we can still read.
  if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node)) {
    return literalValue(node.expression);
  }
  return { ok: false };
}

function readElement(node: ts.ObjectLiteralExpression, source: string): TsArrayElement {
  const value: Record<string, unknown> = {};
  const opaqueKeys: string[] = [];

  for (const prop of node.properties) {
    // A spread makes the element's real shape unknowable statically.
    if (ts.isSpreadAssignment(prop)) throw new AppendError("An entry uses a spread, so its shape cannot be read.");
    if (!ts.isPropertyAssignment(prop) && !ts.isShorthandPropertyAssignment(prop)) {
      throw new AppendError("An entry contains a method or accessor, which is not a plain data row.");
    }
    if (ts.isShorthandPropertyAssignment(prop)) {
      opaqueKeys.push(prop.name.text);
      continue;
    }
    if (ts.isComputedPropertyName(prop.name)) {
      throw new AppendError("An entry uses a computed key, which cannot be matched safely.");
    }
    const key = ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) ? prop.name.text : null;
    if (key === null) throw new AppendError("An entry has a property name we cannot read.");

    const read = literalValue(prop.initializer);
    if (read.ok) value[key] = read.value;
    else opaqueKeys.push(key);
  }

  return { text: source.slice(node.getStart(), node.end), value, opaqueKeys };
}

/** Detect the file's dominant quote style for string literals. */
function detectQuote(source: string): '"' | "'" {
  const singles = (source.match(/'/g) ?? []).length;
  const doubles = (source.match(/"/g) ?? []).length;
  return singles > doubles ? "'" : '"';
}

function detectIndent(source: string, arrayStart: number, firstElementStart: number): string {
  const between = source.slice(arrayStart, firstElementStart);
  const match = /\n([ \t]*)$/.exec(between);
  if (match) return match[1];
  return "  ";
}

type Candidate = { name: string; node: ts.ArrayLiteralExpression };

/**
 * Find the single array-of-objects this module exports.
 *
 * Only top-level `const`/`let` initializers and `export default` are
 * considered — an array nested inside a function or component is not a content
 * source we can reason about. Two candidates is a refusal, matching the JSON
 * path: guessing which array a site renders could append projects into a list
 * of blog posts.
 */
function literalArrays(source: string, fileName: string) {
  const sourceFile = parse(source, fileName);
  const candidates: Candidate[] = [];

  const unwrap = (expr: ts.Expression): ts.Expression => {
    let current = expr;
    while (ts.isAsExpression(current) || ts.isSatisfiesExpression(current) || ts.isParenthesizedExpression(current)) {
      current = current.expression;
    }
    return current;
  };

  // Many sites keep every list in one object, such as `DATA.projects`.
  const nested = (name: string, node: ts.ObjectLiteralExpression, depth: number) => {
    for (const prop of node.properties) {
      if (!ts.isPropertyAssignment(prop) || !(ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))) continue;
      const init = unwrap(prop.initializer);
      const path = `${name}.${prop.name.text}`;
      if (ts.isArrayLiteralExpression(init)) candidates.push({ name: path, node: init });
      else if (ts.isObjectLiteralExpression(init) && depth < 2) nested(path, init, depth + 1);
    }
  };
  const add = (name: string, expression: ts.Expression) => {
    const init = unwrap(expression);
    if (ts.isArrayLiteralExpression(init)) candidates.push({ name, node: init });
    else if (ts.isObjectLiteralExpression(init)) nested(name, init, 1);
  };

  for (const statement of sourceFile.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const decl of statement.declarationList.declarations) {
        if (decl.initializer && ts.isIdentifier(decl.name)) add(decl.name.text, decl.initializer);
      }
    } else if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
      add("default", statement.expression);
    }
  }

  return candidates;
}

export function readArrayInventory(source: string, fileName: string) {
  return literalArrays(source, fileName).map(({ name, node }) => ({
    name,
    rows: node.elements.flatMap((element): unknown[] => {
      if (ts.isObjectLiteralExpression(element)) {
        try {
          return [readElement(element, source).value];
        } catch (error) {
          if (!(error instanceof AppendError)) throw error;
          return [];
        }
      }
      const literal = literalValue(element);
      return literal.ok && typeof literal.value === "string" ? [literal.value] : [];
    }),
  }));
}

function contentArrays(source: string, fileName: string) {
  // Only arrays that look like content: object literals, or spreads. Spreads
  // are kept as candidates purely so the explicit check below can report the
  // real reason — filtering them out here would surface a misleading
  // "no array found" instead of "this array uses a spread".
  return literalArrays(source, fileName).filter(
    (c) =>
      c.node.elements.length === 0 ||
      c.node.elements.every((el) => ts.isObjectLiteralExpression(el) || ts.isSpreadElement(el))
  );
}

export function listTsArrayNames(source: string, fileName: string): string[] {
  return contentArrays(source, fileName).map(({ name }) => name);
}

/** Source text written into a row as it stands, such as a copy of a link that already exists, icon included. */
export class RawCode {
  constructor(readonly text: string) {}
}

export type LinkTemplate = {
  text: string;
  url: string;
  urlRange: [number, number];
  labels: { key: string; range: [number, number] }[];
  /** Holds something other than plain text, such as an icon. */
  opaque: boolean;
};

/** The links already in one field of a list, like `links: [{ type: "Source", href, icon: <Icon /> }]`. */
export function linkTemplates(source: string, fileName: string, arrayName: string, key: string): LinkTemplate[] {
  const array = literalArrays(source, fileName).find(({ name }) => name === arrayName);
  const templates: LinkTemplate[] = [];
  for (const element of array?.node.elements ?? []) {
    if (!ts.isObjectLiteralExpression(element)) continue;
    const prop = element.properties.find((entry): entry is ts.PropertyAssignment =>
      ts.isPropertyAssignment(entry) && (ts.isIdentifier(entry.name) || ts.isStringLiteral(entry.name)) && entry.name.text === key);
    let list: ts.Expression | undefined = prop?.initializer;
    while (list && (ts.isAsExpression(list) || ts.isParenthesizedExpression(list))) list = list.expression;
    if (!list || !ts.isArrayLiteralExpression(list)) continue;
    for (const link of list.elements) {
      if (!ts.isObjectLiteralExpression(link)) continue;
      const start = link.getStart();
      let url: LinkTemplate["url"] | null = null;
      let urlRange: [number, number] = [0, 0];
      const labels: LinkTemplate["labels"] = [];
      let opaque = false;
      for (const field of link.properties) {
        if (!ts.isPropertyAssignment(field) || !(ts.isIdentifier(field.name) || ts.isStringLiteral(field.name))) { opaque = true; continue; }
        const value = field.initializer;
        if (!ts.isStringLiteral(value) && !ts.isNoSubstitutionTemplateLiteral(value)) { opaque = true; continue; }
        const range: [number, number] = [value.getStart() - start, value.end - start];
        if (url === null && /^https?:\/\//i.test(value.text)) {
          url = value.text;
          urlRange = range;
        } else labels.push({ key: field.name.text, range });
      }
      if (url === null) continue;
      // Lines after the first lose the indent they had where they were, unless that would change a template string.
      const column = start - source.lastIndexOf("\n", start - 1) - 1;
      const own = source.slice(start, link.end);
      const text = own.includes("`") ? own : own.replace(new RegExp(`\\n[ \\t]{0,${column}}`, "g"), "\n");
      templates.push({ text, url, urlRange: [urlRange[0] - shift(own, urlRange[0], column), urlRange[1] - shift(own, urlRange[0], column)],
        labels: labels.map(({ key, range }) => ({ key, range: [range[0] - shift(own, range[0], column), range[1] - shift(own, range[0], column)] as [number, number] })),
        opaque });
    }
  }
  return templates;
}

/** How many indent characters before `offset` the re-indented copy dropped. */
function shift(text: string, offset: number, column: number) {
  if (text.includes("`")) return 0;
  return [...text.slice(0, offset).matchAll(new RegExp(`\\n([ \\t]{0,${column}})`, "g"))].reduce((sum, match) => sum + match[1].length, 0);
}

/** A string literal in the same quotes as the one it replaces. */
export function literalLike(original: string, text: string) {
  return renderString(text, original.startsWith("'") ? "'" : '"');
}

export function locateTsArray(source: string, fileName: string, arrayName?: string): LocatedTsArray {
  const errors = syntaxErrors(source, fileName);
  if (errors.length) throw new AppendError(`File does not parse: ${errors[0]}`);
  const arrays = contentArrays(source, fileName);
  const topLevel = arrays.filter(({ name }) => !name.includes("."));
  const nonEmpty = topLevel.filter((c) => c.node.elements.length > 0);
  const chosenSet = arrayName
    ? arrays.filter(({ name }) => name === arrayName)
    : nonEmpty.length > 0 ? nonEmpty : topLevel;

  if (chosenSet.length === 0) throw new AppendError("No exported array of entries found in this file.");
  if (chosenSet.length > 1) {
    throw new AppendError(
      `Found several possible content arrays (${chosenSet.map((c) => c.name).join(", ")}). Split them into separate files.`
    );
  }

  const chosen = chosenSet[0];
  for (const el of chosen.node.elements) {
    if (ts.isSpreadElement(el)) throw new AppendError("The array uses a spread, so entries cannot be counted safely.");
    if (!ts.isObjectLiteralExpression(el)) throw new AppendError("The array contains a non-object entry.");
  }

  const elements = chosen.node.elements.map((el) => readElement(el as ts.ObjectLiteralExpression, source));
  const empty = elements.length === 0;
  const last = chosen.node.elements[chosen.node.elements.length - 1];

  return {
    exportName: chosen.name,
    elements,
    // Immediately after the final element, which lands before any trailing
    // comma — so the same insertion works with or without one.
    insertPos: empty ? chosen.node.getStart() + 1 : last.end,
    empty,
    style: {
      indent: empty ? "  " : detectIndent(source, chosen.node.getStart(), chosen.node.elements[0].getStart()),
      quote: detectQuote(source),
    },
  };
}

/** Serialise one row as source text in the file's own style. */
export function renderRow(row: Record<string, unknown>, style: TsArrayStyle, baseIndent: string): string {
  const inner = `${baseIndent}  `;
  // Only copied code can hold a line break (strings escape theirs); indent it to sit in the new entry.
  const lines = Object.entries(row).map(([key, value]) => `${inner}${renderKey(key)}: ${renderValue(value, style).replace(/\n/g, `\n${inner}`)},`);
  return `{\n${lines.join("\n")}\n${baseIndent}}`;
}

function renderKey(key: string) {
  // A plain identifier stays bare; anything else must be quoted.
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? key : JSON.stringify(key);
}

function renderValue(value: unknown, style: TsArrayStyle): string {
  if (value instanceof RawCode) return value.text;
  if (value === null) return "null";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return `[${value.map((v) => renderValue(v, style)).join(", ")}]`;
  return renderString(String(value), style.quote);
}

/**
 * Emit a string literal safely. JSON.stringify handles escaping for double
 * quotes; for single-quote files we escape the quote and backslashes ourselves.
 * Either way the result cannot terminate the literal early.
 */
function renderString(text: string, quote: '"' | "'"): string {
  if (quote === '"') return JSON.stringify(text);
  const escaped = text
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'")
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r");
  return `'${escaped}'`;
}

/**
 * Insert rows and prove the result is sound. Throws rather than returning
 * anything questionable.
 */
export function appendToTsArray(source: string, fileName: string, rows: Record<string, unknown>[], arrayName?: string): string {
  if (rows.length === 0) return source;
  const located = locateTsArray(source, fileName, arrayName);
  const { indent } = located.style;

  const rendered = rows.map((row) => renderRow(row, located.style, indent));

  const insertion = located.empty
    ? `\n${indent}${rendered.join(`,\n${indent}`)},\n`
    : `,\n${indent}${rendered.join(`,\n${indent}`)}`;

  // The single mutation: everything before and after the offset is untouched.
  const updated = source.slice(0, located.insertPos) + insertion + source.slice(located.insertPos);

  verifyTsAppend(source, updated, fileName, rows.length, arrayName);
  return updated;
}

/**
 * Post-parse validation. This is the gate that makes writing into someone
 * else's source acceptable.
 */
export function verifyTsAppend(before: string, after: string, fileName: string, expectedAdded: number, arrayName?: string): void {
  const errors = syntaxErrors(after, fileName);
  if (errors.length) throw new AppendError(`Result would not parse: ${errors[0]}. Refusing to write.`);

  const a = locateTsArray(before, fileName, arrayName);
  const b = locateTsArray(after, fileName, arrayName);

  if (a.exportName !== b.exportName) throw new AppendError("Append targeted a different array. Refusing to write.");
  if (b.elements.length !== a.elements.length + expectedAdded) {
    throw new AppendError(
      `Expected ${a.elements.length + expectedAdded} entries after append, found ${b.elements.length}.`
    );
  }
  for (let i = 0; i < a.elements.length; i += 1) {
    if (a.elements[i].text !== b.elements[i].text) {
      throw new AppendError(`Append modified existing entry at index ${i}. Refusing to write.`);
    }
  }

  // Nothing outside the array may have moved. Everything before the insertion
  // point, and everything after it, must be byte-identical.
  const tail = before.length - a.insertPos;
  if (after.slice(0, a.insertPos) !== before.slice(0, a.insertPos)) {
    throw new AppendError("Append altered content before the array. Refusing to write.");
  }
  if (after.slice(after.length - tail) !== before.slice(before.length - tail)) {
    throw new AppendError("Append altered content after the array. Refusing to write.");
  }
}
