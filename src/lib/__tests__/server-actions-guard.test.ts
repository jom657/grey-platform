/** @jest-environment node */
// Next.js turns every export of a "use server" file into something a browser can call, whether or not
// a screen uses it. So each one checks who is asking; a helper for our own code belongs in src/lib.
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const SRC = path.join(__dirname, "..", "..");

/** Open on purpose, to people who aren't signed in. Each checks its own token, code or password. */
const PUBLIC: Record<string, string[]> = {
  "actions/auth.ts": ["registerUser", "requestPasswordReset", "resetPassword", "loginUser"],
  "actions/client-auth.ts": ["requestClientCode", "verifyClientCode"],
  "actions/invitations.ts": ["verifyInvitation", "useInvitation"],
  "actions/client-access-public.ts": [
    "getAccessPage",
    "refreshAccessItems",
    "checkAccessNow",
    "skipAccessItem",
    "submitAdsId",
    "submitWordPressAccess",
  ],
  "actions/intake.ts": ["submitIntake"],
};

const CHECK = /\bauth\(\)|\bportalAuth\(\)|\brequire[A-Z]\w*\(|\brejectIfClient\(|\bwebsiteUser\(|\bsignedIn\w*\(|\bisActiveTeamUser\(/;

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "__tests__" || e.name === "generated" ? [] : walk(p);
    return /\.tsx?$/.test(e.name) ? [p] : [];
  });

const isExported = (n: ts.Node) => !!ts.canHaveModifiers(n) && !!ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);

/** The exports of a "use server" file that never check who is asking, themselves or through a helper in the file. */
function unchecked(src: string): string[] {
  const sf = ts.createSourceFile("x.ts", src, ts.ScriptTarget.Latest, true);
  const first = sf.statements[0];
  if (!first || !ts.isExpressionStatement(first) || !ts.isStringLiteral(first.expression) || first.expression.text !== "use server") return [];
  const fns: { name: string; body: string; exported: boolean }[] = [];
  for (const n of sf.statements) {
    if (ts.isFunctionDeclaration(n) && n.name) fns.push({ name: n.name.text, body: n.body?.getText() ?? "", exported: isExported(n) });
    if (ts.isVariableStatement(n))
      for (const d of n.declarationList.declarations)
        if (ts.isIdentifier(d.name) && d.initializer) fns.push({ name: d.name.text, body: d.initializer.getText(), exported: isExported(n) });
  }
  const checks = new Set<string>();
  for (let before = -1; before !== checks.size; ) {
    before = checks.size;
    for (const f of fns)
      if (CHECK.test(f.body) || [...checks].some((c) => new RegExp(`\\b${c}\\(`).test(f.body))) checks.add(f.name);
  }
  return fns.filter((f) => f.exported && !checks.has(f.name)).map((f) => f.name);
}

const found = Object.fromEntries(
  walk(SRC)
    .map((f) => [path.relative(SRC, f).replace(/\\/g, "/"), unchecked(fs.readFileSync(f, "utf8"))] as const)
    .filter(([, names]) => names.length > 0),
);

it("every server action checks who is asking, but for the public ones", () => {
  const surprises = Object.entries(found).flatMap(([file, names]) =>
    names.filter((n) => !PUBLIC[file]?.includes(n)).map((n) => `${file}: ${n}`),
  );
  expect(surprises).toEqual([]);
});

it("the public list has no leftovers", () => {
  for (const [file, names] of Object.entries(PUBLIC)) expect([file, names.filter((n) => !found[file]?.includes(n))]).toEqual([file, []]);
});

it("catches an unchecked action, and follows a check through a helper", () => {
  const src = `"use server";
    async function gate() { return auth(); }
    export async function good() { await gate(); }
    export const alsoGood = async () => { await requireAdmin(); };
    export async function bad() { return prisma.user.findMany(); }`;
  expect(unchecked(src)).toEqual(["bad"]);
  expect(unchecked(src.replace('"use server";', ""))).toEqual([]);
});
