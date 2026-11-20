// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose fixture rows
type Row = Record<string, any>;
let account: Row | null = null;
let overview: Row | null = null;

jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findUnique: jest.fn(async () => account) },
    projectOverview: {
      findUnique: jest.fn(async () => overview),
      update: jest.fn(async ({ data }: { data: Row }) => ({ ...overview, ...data })),
    },
  },
}));
jest.mock("@/lib/video-editor/brand-detect", () => ({ detectBrandFromSite: jest.fn() }));
// Full mock: the real module pulls in BullMQ/Redis. parseFrontPage mirrors upsert.ts.
jest.mock("@/lib/clients/upsert", () => ({
  parseFrontPage: (s: string | null) => (s ? (JSON.parse(s).frontPage ?? {}) : {}),
  upsertClientAccountForProject: jest.fn(async () => null),
}));

import prisma from "@/lib/prisma";
import { detectBrandFromSite } from "@/lib/video-editor/brand-detect";
import { upsertClientAccountForProject } from "@/lib/clients/upsert";
import { resolveClientBrand } from "@/lib/video-editor/brand";
import { NEUTRAL_ROLES } from "@/lib/video-editor/brand-roles";

const detect = detectBrandFromSite as jest.Mock;
const update = prisma.projectOverview.update as jest.Mock;
const savedFrontPage = () => JSON.parse(update.mock.calls[0][0].data.sectionData).frontPage;

function setup(opts: { frontPage?: Row; overviewColors?: string | null; agentClient?: Row | null; design?: Row | null; project?: boolean; agency?: Row } = {}) {
  overview =
    opts.project === false
      ? null
      : { projectId: "p1", brandColors: opts.overviewColors ?? null, sectionData: JSON.stringify({ frontPage: opts.frontPage ?? {}, other: { keep: 1 } }) };
  account = {
    id: "ca1",
    businessName: "Acme Roofing",
    website: "https://acme.com",
    phone: "(813) 315-9500",
    agency: opts.agency ?? { kind: "HOUSE" },
    agentClient: opts.agentClient ?? null,
    blogConfig: opts.design ? { design: opts.design } : null,
    project: opts.project === false ? null : { id: "p1", overview },
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  detect.mockResolvedValue(null);
});

test("Client Details colours + logo win over every other source", async () => {
  setup({ frontPage: { brandColors: "#0A2342, #C9A227", logo: "https://acme.com/l.png" }, agentClient: { primaryColor: "#FF0000", logoUrl: "https://x/other.png" } });
  const b = await resolveClientBrand("ca1");
  expect(b.colors).toEqual(["#0A2342", "#C9A227"]);
  expect(b.logoUrl).toBe("https://acme.com/l.png");
  expect(b.source).toEqual({ colors: "client-details", logo: "client-details" });
  expect(b.businessName).toBe("Acme Roofing");
});

test("per-field fallthrough: colours from overview column, logo from agents client", async () => {
  setup({ overviewColors: "Navy #0A2342", agentClient: { logoUrl: "https://x/l.png" } });
  const b = await resolveClientBrand("ca1");
  expect(b.colors).toEqual(["#0A2342"]);
  expect(b.source).toEqual({ colors: "overview", logo: "agents-client" });
});

test("agents client colours in primary, secondary, accent order", async () => {
  setup({ agentClient: { primaryColor: "#0A2342", secondaryColor: null, accentColor: "#C9A227" } });
  expect((await resolveClientBrand("ca1")).colors).toEqual(["#0A2342", "#C9A227"]);
});

test("blog design accent/dark used when nothing else has colours", async () => {
  setup({ design: { accent: "#C62828", dark: "#1B1B1B" } });
  const b = await resolveClientBrand("ca1");
  expect(b.colors).toEqual(["#1B1B1B", "#C62828"]);
  expect(b.source.colors).toBe("blog-design");
});

test("detect=false never touches the network", async () => {
  setup();
  const b = await resolveClientBrand("ca1");
  expect(detect).not.toHaveBeenCalled();
  expect(b.source).toEqual({ colors: "none", logo: "none" });
  expect(b.roles).toEqual(NEUTRAL_ROLES);
  expect(b.detectFailed).toBe(false);
});

test("detect=true saves found values into empty Client Details fields + brandDetectedAt, then hub sync", async () => {
  setup();
  detect.mockResolvedValue({ colors: ["#0A2342"], logoUrl: "https://acme.com/l.png" });
  const b = await resolveClientBrand("ca1", { detect: true });
  expect(detect).toHaveBeenCalledWith("https://acme.com", undefined, { colors: true });
  const saved = savedFrontPage();
  expect(saved.brandColors).toBe("#0A2342");
  expect(saved.logo).toBe("https://acme.com/l.png");
  expect(typeof saved.brandDetectedAt).toBe("string");
  expect(JSON.parse(update.mock.calls[0][0].data.sectionData).other).toEqual({ keep: 1 });
  expect(upsertClientAccountForProject).toHaveBeenCalledWith("p1");
  expect(b.source).toEqual({ colors: "detected", logo: "detected" });
});

test("detect=true with everything already known does not detect", async () => {
  setup({ frontPage: { brandColors: "#0A2342", logo: "https://acme.com/l.png" } });
  await resolveClientBrand("ca1", { detect: true });
  expect(detect).not.toHaveBeenCalled();
});

test("team-typed logo is never overwritten", async () => {
  setup({ frontPage: { logo: "https://team/l.png" } });
  detect.mockResolvedValue({ colors: ["#0A2342"], logoUrl: "https://acme.com/other.png" });
  const b = await resolveClientBrand("ca1", { detect: true });
  expect(savedFrontPage().logo).toBe("https://team/l.png");
  expect(b.logoUrl).toBe("https://team/l.png");
});

test("words without hex get detected hexes appended, text kept", async () => {
  setup({ frontPage: { brandColors: "navy and gold", logo: "https://acme.com/l.png" } });
  detect.mockResolvedValue({ colors: ["#0A2342", "#C9A227"], logoUrl: null });
  await resolveClientBrand("ca1", { detect: true });
  expect(savedFrontPage().brandColors).toBe("navy and gold (detected: #0A2342, #C9A227)");
});

test("white-label: agency logo is never used, roles never Magnet's", async () => {
  setup({ agency: { kind: "WHITE_LABEL", logoUrl: "https://agency/logo.png" } });
  const b = await resolveClientBrand("ca1");
  expect(b.logoUrl).toBeNull();
  expect([b.roles.bg, b.roles.accent]).not.toContain("#1962A3");
  expect([b.roles.bg, b.roles.accent]).not.toContain("#FF7700");
});

test("no project: detects, saves nothing, does not throw", async () => {
  setup({ project: false });
  detect.mockResolvedValue({ colors: ["#0A2342"], logoUrl: null });
  const b = await resolveClientBrand("ca1", { detect: true });
  expect(update).not.toHaveBeenCalled();
  expect(b.source.colors).toBe("detected");
  expect(b.colors).toEqual(["#0A2342"]);
});

test("detection finds nothing → detectFailed, only the attempt is stamped", async () => {
  setup({ frontPage: { brandColors: "navy" } });
  const b = await resolveClientBrand("ca1", { detect: true });
  expect(b.detectFailed).toBe(true);
  const saved = savedFrontPage();
  expect(typeof saved.brandDetectAttemptedAt).toBe("string");
  expect(saved.brandDetectedAt).toBeUndefined();
  expect(saved.brandColors).toBe("navy");
  expect(upsertClientAccountForProject).not.toHaveBeenCalled();
});

test("a recent attempt (under 7 days) skips detection, not a failure", async () => {
  setup({ frontPage: { brandDetectAttemptedAt: new Date(Date.now() - 86_400_000).toISOString() } });
  const b = await resolveClientBrand("ca1", { detect: true });
  expect(detect).not.toHaveBeenCalled();
  expect(b.detectFailed).toBe(false);
});

test("an attempt older than 7 days detects again", async () => {
  setup({ frontPage: { brandDetectAttemptedAt: new Date(Date.now() - 8 * 86_400_000).toISOString() } });
  await resolveClientBrand("ca1", { detect: true });
  expect(detect).toHaveBeenCalled();
});

test("only the logo missing → home page only (no colour fetches)", async () => {
  setup({ frontPage: { brandColors: "#0A2342" } });
  await resolveClientBrand("ca1", { detect: true });
  expect(detect).toHaveBeenCalledWith("https://acme.com", undefined, { colors: false });
});

test("detection that hangs is given up after 20 s", async () => {
  jest.useFakeTimers();
  try {
    setup();
    detect.mockReturnValue(new Promise(() => undefined));
    const p = resolveClientBrand("ca1", { detect: true });
    await jest.advanceTimersByTimeAsync(20_000);
    const b = await p;
    expect(b.detectFailed).toBe(true);
  } finally {
    jest.useRealTimers();
  }
});

test("no website → no detection, not a failure", async () => {
  setup();
  account!.website = null;
  const b = await resolveClientBrand("ca1", { detect: true });
  expect(detect).not.toHaveBeenCalled();
  expect(b.detectFailed).toBe(false);
});

test("the client's phone comes through for the call to action", async () => {
  setup();
  expect((await resolveClientBrand("ca1")).phone).toBe("(813) 315-9500");
  account!.phone = "  ";
  expect((await resolveClientBrand("ca1")).phone).toBeNull();
});
