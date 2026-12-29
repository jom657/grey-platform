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

/** The shared checks that throw unless the caller is allowed in. A new one goes here once you've read it. */
const CHECKS = new Set([
  "requireAdmin",
  "requireAdminOrManager",
  "requireApprovalAccess",
  "requireClientTicketAccess",
  "requireOnboardingAccess",
  "requireProjectAnalyticsAccess",
  "requireProjectMembership",
]);
/** These answer instead (who it is, null, or a refusal): calling one and dropping the answer checks nothing. */
const LOOKUPS = new Set([
  "auth",
  "portalAuth",
  "rejectIfClient",
  "isActiveTeamUser",
  "requirePortalWrite",
  "requireTeamChatWrite",
  "websiteUser",
]);
/** Actions written inside a component ("use server" in a function). Each only calls a checked action. */
const INLINE = ["app/(portal)/portal/tools/content/page.tsx"];

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "__tests__" || e.name === "generated" ? [] : walk(p);
    return /\.tsx?$/.test(e.name) ? [p] : [];
  });

const isExported = (n: ts.Node) => !!ts.canHaveModifiers(n) && !!ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);

const isUseServer = (n?: ts.Node) =>
  !!n && ts.isExpressionStatement(n) && ts.isStringLiteral(n.expression) && n.expression.text === "use server";
const parse = (src: string) => ts.createSourceFile("x.tsx", src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const some = (n: ts.Node, test: (n: ts.Node) => boolean): boolean => test(n) || !!ts.forEachChild(n, (c) => some(c, test) || undefined);

/**
 * The exports of a "use server" file that never check who is asking, themselves or through a helper in
 * the file. Exports it can't follow (`export { x }`, a default, a destructured one) count as unchecked.
 * It can't see a check that comes too late, or a helper's answer that is dropped: read those yourself.
 */
function unchecked(src: string): string[] {
  const sf = parse(src);
  if (!isUseServer(sf.statements[0])) return [];
  const fns: { name: string; body: ts.Node; exported: boolean }[] = [];
  const unclear: string[] = [];
  for (const n of sf.statements) {
    if (ts.isExportAssignment(n)) unclear.push("export default");
    if (ts.isExportDeclaration(n) && !n.isTypeOnly) unclear.push(n.getText());
    if (ts.isFunctionDeclaration(n)) fns.push({ name: n.name?.text ?? "export default", body: n, exported: isExported(n) });
    if (ts.isVariableStatement(n))
      for (const d of n.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.initializer) fns.push({ name: d.name.text, body: d.initializer, exported: isExported(n) });
        else if (isExported(n)) unclear.push(d.getText());
      }
  }
  const checked = new Set<string>();
  const checks = (n: ts.Node) => {
    if (!ts.isCallExpression(n) || !ts.isIdentifier(n.expression)) return false;
    const name = n.expression.text;
    if (LOOKUPS.has(name)) return !ts.isExpressionStatement(ts.isAwaitExpression(n.parent) ? n.parent.parent : n.parent);
    return CHECKS.has(name) || checked.has(name);
  };
  for (let before = -1; before !== checked.size; ) {
    before = checked.size;
    for (const f of fns) if (some(f.body, checks)) checked.add(f.name);
  }
  return [...fns.filter((f) => f.exported && !checked.has(f.name)).map((f) => f.name), ...unclear];
}

const inlineActions = (src: string) =>
  src.includes("use server") && some(parse(src), (n) => ts.isBlock(n) && isUseServer(n.statements[0]));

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

it("no new action is written inside a component", () => {
  const files = walk(SRC).filter((f) => inlineActions(fs.readFileSync(f, "utf8")));
  expect(files.map((f) => path.relative(SRC, f).replace(/\\/g, "/"))).toEqual(INLINE);
});

it("follows a check through a helper in the file, and leaves other files and types alone", () => {
  const src = `"use server";
    async function gate() { return auth(); }
    export async function good() { await gate(); }
    export const alsoGood = async () => { await requireAdminOrManager(); };
    export type { Row } from "./rows";
    export async function bad() { return prisma.user.findMany(); }`;
  expect(unchecked(src)).toEqual(["bad"]);
  expect(unchecked(src.replace('"use server";', ""))).toEqual([]);
});

it.each([
  ["a list of names", "async function x() {}\nexport { x };"],
  ["a list from another file", 'export { x } from "./x";'],
  ["everything from another file", 'export * from "./x";'],
  ["a default", "async function x() {}\nexport default x;"],
  ["an unnamed default function", "export default async function () {}"],
  ["a destructured export", "export const { x } = helpers;"],
  ["a check only named in a comment", "export async function x() { /* requireAdminOrManager() */ }"],
  ["a sign-in read whose answer is dropped", "export async function x() { await auth(); }"],
  ["a require… that isn't a sign-in check", 'export async function x() { requireEnv("A"); }'],
  ["a database call named like a checked helper", "async function update() { return auth(); }\nexport async function x() { await prisma.user.update({}); }"],
])("counts %s as unchecked", (_what, body) => {
  expect(unchecked(`"use server";\n${body}`)).toHaveLength(1);
});

it("sees an action written inside a component", () => {
  expect(inlineActions('export default function P() { async function save() { "use server"; } return <form action={save} />; }')).toBe(true);
  expect(inlineActions('"use server"; export async function x() {}')).toBe(false);
});
