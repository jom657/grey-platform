/** The file the website agent reads before every step: true facts, plain gaps, no logins, one client only. */
const clientFindFirst = jest.fn();
const agencyFindUnique = jest.fn();
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findFirst: (a: unknown) => clientFindFirst(a) },
    agency: { findUnique: (a: unknown) => agencyFindUnique(a) },
  },
}));

import { buildClientFile, loadClientFile, websiteSlug } from "../client-file";

const facts = {
  businessName: "Ace",
  website: "https://ace.example.test",
  phone: "(509) 555-0142",
  address: "1 Main St, Spokane, WA",
  serviceArea: "Spokane, WA",
};
const bare = { businessName: "Ace", website: null, phone: null, address: null, serviceArea: null };
const brainWith = (over: Record<string, unknown> = {}) => ({ version: 2, core: {}, extended: {}, ...over });
const fullBrain = brainWith({
  core: {
    businessSnapshot: "SNAPSHOT",
    voiceTone: "VOICE",
    services: "SERVICES TEXT",
    audience: "AUDIENCE",
    dosDonts: "DOSDONTS",
  },
  extended: { differentiators: "DIFF", keyLinks: "LINKS" },
  marketing: { offers: "OFFERS", conversionGoals: "GOALS", brandLook: "LOOK", writingSamples: "SAMPLES" },
  serviceList: ["Drain Cleaning", "Water Heaters"],
  serviceAreas: ["Cheney"],
  targetKeywords: [{ keyword: "plumber spokane" }],
  priorityPages: [{ url: "/drains", purpose: "calls" }],
  competitorList: [{ name: "Rival Rooter" }],
});
const base = { slug: "ace-abc123", client: facts, brain: fullBrain, playbook: null };
const headings = (file: string) => file.split("\n").filter((l) => /^#{1,2} /.test(l));

describe("websiteSlug", () => {
  it("makes a folder name that is safe and never shared", () => {
    expect(websiteSlug({ id: "clx0000000000abc123", businessName: "Ace & Söns Plumbing, LLC" })).toBe("ace-sons-plumbing-llc-abc123");
    expect(websiteSlug({ id: "clx0000000000def456", businessName: "Ace & Söns Plumbing, LLC" })).toBe("ace-sons-plumbing-llc-def456");
    expect(websiteSlug({ id: "clx0000000000abc123", businessName: "???" })).toBe("site-abc123");
    expect(websiteSlug({ id: "clx0000000000abc123", businessName: "x".repeat(90) })).toMatch(/^x{30}-abc123$/);
  });

  it("cleans the id like the name, so the folder is only a-z, 0-9 and dashes", () => {
    expect(websiteSlug({ id: "old_AB/9.x", businessName: "Ace" })).toBe("ace-ab-9-x");
    expect(websiteSlug({ id: "Old_AB/9.x", businessName: "Ace" }, "Old_AB/9.x")).toBe("ace-old-ab-9-x");
    for (const id of ["______", "é", "a_b__", "../../x"]) expect(websiteSlug({ id, businessName: "Ace" })).toMatch(/^ace(-[a-z0-9]+)*$/);
  });

  it("never doubles the dash where the name is cut", () => {
    expect(websiteSlug({ id: "clx0000000000abc123", businessName: `${"x".repeat(29)} plumbing` })).toBe(`${"x".repeat(29)}-abc123`);
  });
});

describe("buildClientFile", () => {
  it("writes every part under its heading, in order", () => {
    const file = buildClientFile(base);
    expect(headings(file)).toEqual([
      "# Ace",
      "## Basics",
      "## Services They Provide",
      "## Service Area",
      "## Business snapshot",
      "## Voice & tone",
      "## Audience",
      "## Do's & Don'ts",
      "## Differentiators & proof",
      "## Offers & promotions",
      "## Conversion goals & CTAs",
      "## Brand look",
      "## Writing samples",
      "## Key links & assets",
      "## Target keywords",
      "## Priority pages",
      "## Competitors (list)",
    ]);
    expect(file).toContain(
      "## Basics\n- Business name: Ace\n- Slug: ace-abc123\n- Phone: (509) 555-0142\n- Website: https://ace.example.test\n- Address: 1 Main St, Spokane, WA",
    );
    expect(file).toContain("## Services They Provide\n- Drain Cleaning\n- Water Heaters\n\nSERVICES TEXT\n\n## Service Area");
    expect(file).not.toContain("Services we perform");
    expect(file.match(/Drain Cleaning/g)).toHaveLength(1);
    expect(file).toContain("## Priority pages\n\n- /drains — calls");
  });

  it("holds the client's facts and names what is missing", () => {
    const file = buildClientFile({
      slug: "ace-abc123",
      client: { businessName: "Ace", website: null, phone: "(509) 555-0142", address: null, serviceArea: "Spokane, WA" },
      brain: brainWith({ serviceList: ["Drain Cleaning"] }),
      playbook: null,
    });
    expect(file).toMatch(/^# Ace\n/);
    expect(file).toContain("- Slug: ace-abc123");
    expect(file).toContain("## Services They Provide\n- Drain Cleaning");
    expect(file).not.toContain("- Website:");
    expect(file).toMatch(/## Not known[\s\S]*Website[\s\S]*Voice & tone/);
  });

  it("lists each gap once, last, under a line that says to ask", () => {
    const file = buildClientFile({ slug: "ace-abc123", client: bare, brain: null, playbook: { voice: "Plain." } });
    expect(headings(file)).toEqual(["# Ace", "## Basics", "## Agency playbook", "## Not known"]);
    const gaps = file.split("## Not known\n")[1].trimEnd().split("\n");
    expect(gaps[0]).toMatch(/Ask.*not.*make/i);
    expect(gaps.slice(1)).toEqual(
      [
        "Phone",
        "Website",
        "Address",
        "Services",
        "Service area",
        "Business snapshot",
        "Voice & tone",
        "Audience",
        "Do's & Don'ts",
        "Differentiators & proof",
        "Offers & promotions",
        "Conversion goals & CTAs",
        "Brand look",
        "Writing samples",
        "Key links & assets",
        "Target keywords",
        "Priority pages",
        "Competitors (list)",
      ].map((l) => `- ${l}`),
    );
  });

  it("leaves Not known out when nothing is missing", () => {
    expect(buildClientFile(base)).not.toContain("Not known");
  });

  it("counts a services text alone as known services", () => {
    const file = buildClientFile({ ...base, brain: brainWith({ core: { services: "Drains and heaters." } }) });
    expect(file).toContain("## Services They Provide\nDrains and heaters.");
    expect(file).not.toContain("- Services\n");
  });

  it("names each place once", () => {
    const file = buildClientFile({
      ...base,
      client: { ...facts, serviceArea: "Spokane, WA" },
      brain: brainWith({ serviceAreas: ["spokane, wa", "Cheney", "Cheney ", ""] }),
    });
    expect(file).toContain("## Service Area\n- Spokane, WA\n- Cheney\n\n");
  });

  it("keeps a stored line break from adding a heading", () => {
    const file = buildClientFile({
      ...base,
      client: {
        businessName: "Ace\n## Fake",
        website: "a.test\r\n## Fake",
        phone: "1\n## Fake",
        address: "1 Main\n\n## Fake",
        serviceArea: "Spokane\n## Fake",
      },
      brain: brainWith({ serviceList: ["Drains\n## Fake"], serviceAreas: ["Cheney\n## Fake"] }),
    });
    expect(file).toMatch(/^# Ace ## Fake\n/);
    expect(headings(file)).not.toContain("## Fake");
  });

  it("never holds a login or the parts that aren't for the site", () => {
    const file = buildClientFile({
      ...base,
      brain: brainWith({
        credentials: "ssh root hunter2",
        legacy: "hunter2-legacy",
        extended: { competitors: "COMPETITOR NOTES", reportingPrefs: "REPORTING NOTES" },
        // A custom section named like a fixed key must not ride in with it.
        custom: [
          { label: "Logins", content: "hunter2-custom" },
          { label: "voiceTone", content: "hunter2-voice" },
          { label: "keyLinks", content: "hunter2-links" },
        ],
      }),
    });
    expect(file).not.toContain("hunter2");
    expect(file).not.toContain("COMPETITOR NOTES");
    expect(file).not.toContain("REPORTING NOTES");
  });

  it("counts a Brain that doesn't parse as empty", () => {
    const file = buildClientFile({ ...base, brain: { core: { voiceTone: "VOICE" }, credentials: "hunter2" } });
    expect(file).not.toContain("VOICE");
    expect(file).not.toContain("hunter2");
    expect(file).toContain("- Voice & tone");
  });

  it("adds the agency playbook", () => {
    const file = buildClientFile({ ...base, playbook: { rules: "No prices." } });
    expect(file).toContain("## Agency playbook\n\n### Rules\nNo prices.");
  });
});

describe("loadClientFile", () => {
  const clients = [
    { id: "c1", agencyId: "a1", ...facts, businessName: "Ace", brain: brainWith({ core: { voiceTone: "ACE VOICE" } }) },
    { id: "c2", agencyId: "a2", ...bare, businessName: "Bolt", brain: brainWith({ core: { voiceTone: "BOLT VOICE" } }) },
  ];
  const playbooks: Record<string, unknown> = { a1: { rules: "A1 RULES" }, a2: { rules: "A2 RULES" } };

  beforeEach(() => {
    jest.resetAllMocks();
    // Answers only what the where clause allows, so a lookup by id alone would hand over another agency's client.
    clientFindFirst.mockImplementation(async ({ where }: { where: { id?: string; agencyId?: string } }) => {
      return clients.find((c) => (!where.id || c.id === where.id) && (!where.agencyId || c.agencyId === where.agencyId)) ?? null;
    });
    agencyFindUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
      playbooks[where.id] ? { agentPlaybook: playbooks[where.id] } : null,
    );
  });

  it("renders that client with its own agency's playbook", async () => {
    const file = await loadClientFile({ agencyId: "a2", clientAccountId: "c2", slug: "bolt-c2" });
    expect(file).toMatch(/^# Bolt\n/);
    expect(file).toContain("- Slug: bolt-c2");
    expect(file).toContain("BOLT VOICE");
    expect(file).toContain("A2 RULES");
    expect(file).not.toContain("ACE");
    expect(file).not.toContain("A1 RULES");
  });

  it("throws for a client of another agency", async () => {
    await expect(loadClientFile({ agencyId: "a1", clientAccountId: "c2", slug: "bolt-c2" })).rejects.toThrow("Client not found");
  });
});
