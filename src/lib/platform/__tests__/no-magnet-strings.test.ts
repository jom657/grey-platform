// No "MagnetOS" / "Magnet Marketing" in any string the app can render or send.
// Comments don't count (they never reach anyone). Magnet's own name lives in
// one place: src/lib/platform/brand.ts (houseBrandName), plus the files below
// that store the HOUSE agency's own record.
import fs from "fs";
import path from "path";
import ts from "typescript";

const SRC = path.join(__dirname, "..", "..", "..");
const PATTERN = /MagnetOS|Magnet Marketing/;

// Exact files allowed to contain the house name, each with the reason.
const ALLOWLIST: Record<string, string> = {
  "lib/platform/brand.ts": "houseBrandName() default: the one home of Magnet's name",
  // Sidecar job headers: sent only to our own Claude sidecar, never shown to
  // anyone; its client-video-pack skill keys off "MagnetOS blog video job".
  "lib/blog/video/prompt.ts": "sidecar skill trigger phrase",
  "lib/video-editor/prompt.ts": "sidecar skill trigger phrase",
};

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__" || entry.name === "generated" || entry.name === "node_modules") continue;
      walk(full, out);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) {
      out.push(full);
    }
  }
  return out;
}

function hitsIn(file: string): string[] {
  const text = fs.readFileSync(file, "utf8");
  if (!PATTERN.test(text)) return [];
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const hits: string[] = [];
  const visit = (node: ts.Node) => {
    let value: string | undefined;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) value = node.text;
    else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) value = node.text;
    else if (ts.isJsxText(node)) value = node.text;
    if (value !== undefined && PATTERN.test(value)) {
      const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
      hits.push(`${path.relative(SRC, file).replace(/\\/g, "/")}:${line + 1}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
}

describe("no Magnet branding in rendered or sent strings", () => {
  it("has no MagnetOS / Magnet Marketing literals outside the allowlist", () => {
    const hits = walk(SRC)
      .filter((f) => !(path.relative(SRC, f).replace(/\\/g, "/") in ALLOWLIST))
      .flatMap(hitsIn);
    expect(hits).toEqual([]);
  });
});
