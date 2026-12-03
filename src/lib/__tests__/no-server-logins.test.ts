// No app code reads a server-setting login (Task B0, parity design §6.1). Magnet
// is a regular agency: its Gmail, Google, Ads, Drive, Meta, YouTube and WhatsApp
// come from its own agency connections, and the platform's neutral apps use
// PLATFORM_* names. docs/environment-variables.md is the source of truth: every
// name it marks `# removed` must not appear in app source (src/, outside tests
// and generated code), whether as process.env.X, a destructured { X }, a string
// "X" passed to process.env[...] or a template that builds one.
import fs from "fs";
import path from "path";
import ts from "typescript";

const ROOT = path.join(__dirname, "..", "..", "..");
const SRC = path.join(ROOT, "src");
const DOC = path.join(ROOT, "docs", "environment-variables.md");

export function removedEnvNames(doc: string): string[] {
  const names = new Set<string>();
  for (const line of doc.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z][A-Z0-9_]+)\b[^#]*#\s*removed\b/);
    if (m) names.add(m[1]);
  }
  return [...names].sort();
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__" || entry.name === "generated" || entry.name === "node_modules") continue;
      walk(full, out);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".d.ts") && !/\.test\.tsx?$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/** Every identifier or string in the file that names a removed env var (comments don't count). */
export function hitsIn(file: string, text: string, removed: string[]): string[] {
  if (!removed.some((n) => text.includes(n)) && !text.includes("env[`")) return [];
  const words = new RegExp(`\\b(${removed.join("|")})\\b`);
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const hits: string[] = [];
  const at = (node: ts.Node, what: string) => {
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    hits.push(`${path.relative(ROOT, file).replace(/\\/g, "/")}:${line + 1} ${what}`);
  };
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && removed.includes(node.text)) at(node, node.text);
    else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isJsxText(node)) {
      const m = node.text.match(words);
      if (m) at(node, m[1]);
    } else if (ts.isTemplateHead(node)) {
      // process.env[`GOOGLE_AGENCY_${key}_CLIENT_ID`]: a prefix of a removed name.
      const head = node.text;
      const m = head.match(words);
      if (m) at(node, m[1]);
      else if (/^[A-Z][A-Z0-9_]{3,}_$/.test(head) && removed.some((n) => n.startsWith(head))) at(node, `${head}\${...}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
}

describe("no server-setting logins (removed env names)", () => {
  const removed = removedEnvNames(fs.readFileSync(DOC, "utf8"));

  it("the doc marks the server-setting logins removed", () => {
    for (const name of [
      "GMAIL_CLIENT_ID",
      "GMAIL_CLIENT_SECRET",
      "GMAIL_REFRESH_TOKEN",
      "GMAIL_USER_EMAIL",
      "GOOGLE_GBP_CLIENT_ID",
      "GOOGLE_GBP_REFRESH_TOKEN",
      "GOOGLE_ADS_CLIENT_ID",
      "GOOGLE_ADS_REFRESH_TOKEN",
      "GOOGLE_ADS_DEVELOPER_TOKEN",
      "GOOGLE_LSA_MANAGER_CUSTOMER_ID",
      "GOOGLE_AGENCY_GBP_CLIENT_ID",
      "GOOGLE_AGENCY_ADS_CLIENT_ID",
      "GOOGLE_DRIVE_AI_IMAGES_PARENT_FOLDER_ID",
      "META_APP_ID",
      "META_APP_SECRET",
      "GOOGLE_YOUTUBE_CLIENT_ID",
      "GOOGLE_YOUTUBE_CLIENT_SECRET",
      "WHATSAPP_PROVIDER",
      "WHAPI_API_TOKEN",
      "WHAPI_WEBHOOK_SECRET",
    ]) {
      expect(removed).toContain(name);
    }
  });

  it("app source reads none of them", () => {
    const hits = walk(SRC).flatMap((f) => hitsIn(f, fs.readFileSync(f, "utf8"), removed));
    expect(hits).toEqual([]);
  });

  it("the scanner catches every way of reading one", () => {
    const names = ["GMAIL_CLIENT_ID", "GOOGLE_AGENCY_GBP_CLIENT_ID"];
    const src = [
      "// GMAIL_CLIENT_ID in a comment is fine",
      "const a = process.env.GMAIL_CLIENT_ID;",
      'const b = process.env["GMAIL_CLIENT_ID"];',
      "const { GMAIL_CLIENT_ID } = process.env;",
      "const c = process.env[`GOOGLE_AGENCY_${k}_CLIENT_ID`];",
    ].join("\n");
    const hits = hitsIn("x.ts", src, names);
    expect(hits).toHaveLength(4);
    expect(hits.some((h) => h.includes(":1 "))).toBe(false);
  });
});
