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

  it("the scan covers the client email templates and the client portal pages (E2)", () => {
    const scanned = walk(SRC).map((f) => path.relative(SRC, f).replace(/\\/g, "/"));
    for (const f of [
      "lib/email-templates/client-invite.tsx",
      "lib/email-templates/client-code.tsx",
      "lib/email-templates/client-update/base-layout.tsx",
      "lib/email-templates/task-email/task-email.tsx",
      "lib/email-templates/base-layout.tsx",
      "app/(auth)/client-login/page.tsx",
      "app/(dashboard)/layout.tsx",
      "app/(portal)/portal/layout.tsx",
      "components/agencies/ClientEmailNotice.tsx",
    ]) {
      expect(scanned).toContain(f);
      expect(f in ALLOWLIST).toBe(false);
    }
  });
});

// Rendered, not just scanned (E2): a white-label agency's client email and
// client portal, with Magnet as the second agency. Magnet's own brand may show
// only for Magnet's clients.
jest.mock("next-auth/react", () => ({ signIn: jest.fn() }));
jest.mock("@/lib/auth", () => ({ auth: jest.fn(async () => null), clientAuth: jest.fn(async () => null) }));
jest.mock("@/actions/client-auth", () => ({ requestClientCode: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    agency: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
        ({
          E2_agency_bravo: { brandName: "Bravo Digital", logoUrl: null },
          agency_magnet: { brandName: "Magnet Marketing", logoUrl: null },
        })[where.id] ?? null,
      ),
    },
  },
}));

describe("rendered client email and portal for two agencies (E2)", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require("react") as typeof import("react");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { renderToStaticMarkup } = require("react-dom/server") as typeof import("react-dom/server");
  const BRAVO = { name: "Bravo Digital", logoUrl: "https://cdn.bravo.test/logo.png" };
  const MAGNET = { name: "Magnet Marketing", logoUrl: null };

  async function emails(brand: { name: string; logoUrl: string | null }): Promise<string[]> {
    const t = await import("@/lib/email-templates");
    const { withEmailBrand } = await import("@/lib/email-templates/base-layout");
    const { TaskEmailTemplate } = await import("@/lib/email-templates/task-email/task-email");
    const { ClientUpdateEmail } = await import("@/lib/email-templates/client-update/client-update");
    const { PasswordResetEmail } = await import("@/lib/email-templates/password-reset");
    const u = "https://app.test/x";
    const els = [
      t.ClientInviteEmail({ projectName: "Acme", portalUrl: u, agencyName: brand.name, brandName: brand.name, logoUrl: brand.logoUrl }),
      withEmailBrand(t.ClientCodeEmail({ code: "123456", expiresInMinutes: 10 }), brand),
      withEmailBrand(t.TaskAssignedEmail({ recipientName: "Sam", taskTitle: "Hero", projectName: "Acme", assignerName: "Ann", taskUrl: u, unsubscribeUrl: u }), brand),
      withEmailBrand(t.CommentAddedEmail({ recipientName: "Sam", commenterName: "Ann", taskTitle: "Hero", projectName: "Acme", commentPreview: "Looks good", taskUrl: u, unsubscribeUrl: u } as never), brand),
      withEmailBrand(t.DailyDigestEmail({ recipientName: "Sam", date: "Today", tasks: [], unsubscribeUrl: u }), brand),
      withEmailBrand(t.WeeklyDigestEmail({ recipientName: "Sam", weekRange: "This week", stats: { tasksCompleted: 1, tasksAssigned: 1, commentsReceived: 0, overdueCount: 0 }, upcomingTasks: [], overdueTasks: [], unsubscribeUrl: u }), brand),
      React.createElement(PasswordResetEmail, { resetUrl: u, expiresInMinutes: 60, brandName: brand.name }),
      React.createElement(TaskEmailTemplate, { agencyName: brand.name, agencyLogoUrl: brand.logoUrl, agencyPrimaryColor: "#0EA5E9", clientName: "Acme", subject: "Done", bodyHtml: "<p>Done</p>", inlineAttachments: [] }),
      React.createElement(ClientUpdateEmail, {
        agencyName: brand.name,
        agencyLogoUrl: brand.logoUrl,
        agencyPrimaryColor: "#0EA5E9",
        clientName: "Acme",
        subject: "Week",
        bodyHtml: "<p>Week</p>",
        completedEntries: [],
        ongoingEntries: [],
        issueEntries: [],
        links: [],
        inlineAttachments: [],
        reporterName: brand.name,
      }),
    ];
    return els.map((el) => renderToStaticMarkup(el));
  }

  it("a white-label agency's client email never says Magnet", async () => {
    for (const html of await emails(BRAVO)) {
      expect(html).toContain("Bravo Digital");
      expect(html).not.toMatch(/magnet/i);
    }
  });

  it("Magnet's own clients see Magnet's brand (Magnet is their agency)", async () => {
    for (const html of await emails(MAGNET)) expect(html).toContain("Magnet Marketing");
  });

  it("the client sign-in page for a white-label agency's signed link shows only that agency", async () => {
    process.env.AUTH_SECRET = "E2_test_secret";
    const { signBrandToken } = await import("@/lib/platform/brand-link");
    const { default: ClientLoginPage } = await import("@/app/(auth)/client-login/page");
    const email = "owner@bravo-client.test";
    const page = async (b: string) => renderToStaticMarkup(await ClientLoginPage({ searchParams: Promise.resolve({ email, b }) }));
    const html = await page(signBrandToken("E2_agency_bravo", email)!);
    expect(html).toContain("Bravo Digital");
    expect(html).not.toMatch(/magnet/i);
    // Spoofed (a bare id) or tampered (Magnet's id on Bravo's mac): the neutral page, no brand at all.
    const mac = signBrandToken("E2_agency_bravo", email)!.split(".").pop();
    for (const b of ["agency_magnet", `agency_magnet.${mac}`, "E2_agency_bravo"]) {
      const neutral = await page(b);
      expect(neutral).not.toMatch(/magnet/i);
      expect(neutral).not.toContain("Bravo Digital");
      expect(neutral).not.toContain("client-login-agency-brand");
    }
  });

  it("the client portal brand (sidebar logo) is the agency's", async () => {
    const { BrandProvider } = await import("@/components/shared/brand-context");
    const { BrandLogo } = await import("@/components/shared/brand-logo");
    const html = renderToStaticMarkup(
      React.createElement(
        BrandProvider as unknown as React.FC<{ brand: unknown }>,
        { brand: { name: BRAVO.name, logoLightUrl: BRAVO.logoUrl, logoDarkUrl: BRAVO.logoUrl, houseName: BRAVO.name } },
        React.createElement(BrandLogo, { variant: "full", tagline: "CLIENT PORTAL" }),
      ),
    );
    expect(html).toContain("Bravo Digital");
    expect(html).not.toMatch(/magnet/i);
  });

  it("the agency's 7-day notice names no one else", async () => {
    const { ClientEmailNotice } = await import("@/components/agencies/ClientEmailNotice");
    const html = renderToStaticMarkup(
      React.createElement(ClientEmailNotice, { state: { state: "SCHEDULED", startsAt: new Date("2026-12-09T12:00:00Z") } }),
    );
    expect(html).toContain("Your clients will start receiving updates in your name on December 9, 2026");
    expect(html).not.toMatch(/magnet/i);
  });
});
