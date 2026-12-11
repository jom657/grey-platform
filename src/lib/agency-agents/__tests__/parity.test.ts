import { PARITY_JOBS, parityChecklist, parityFolderName, paritySlugOk } from "../parity";

describe("parity helpers", () => {
  it("slug rule", () => {
    expect(paritySlugOk("gbp-audit-and-posts")).toBe(true);
    for (const j of PARITY_JOBS) expect(paritySlugOk(j)).toBe(true);
    expect(paritySlugOk("../x")).toBe(false);
    expect(paritySlugOk("Has Space")).toBe(false);
    expect(paritySlugOk("-lead")).toBe(false);
    expect(paritySlugOk("")).toBe(false);
  });

  it("folder name uses the UTC date", () => {
    expect(parityFolderName(new Date("2026-12-10T23:30:00-05:00"), "ads-report")).toBe("2026-12-11-ads-report");
    expect(parityFolderName(new Date("2026-12-10T00:10:00Z"), "ads-report")).toBe("2026-12-10-ads-report");
  });

  it("checklist has the four checks and no agency name or client id", () => {
    const md = parityChecklist({
      job: "monthly-seo-report",
      agencyName: "Zyxwv Distinctive Agency",
      clientAccountId: "client-id-q9w8e7r6",
      agentKey: "seo",
      channel: "edge",
      date: "2026-12-10",
      prompt: "Write the report.",
    });
    for (const h of ["Correct facts", "Complete", "Format", "Would the team send it"]) expect(md).toContain(h);
    expect(md).toContain("Same as Discord");
    expect(md).toContain("Platform worse");
    expect(md).toContain("Platform better");
    expect(md).toContain("Verdict: match / not yet");
    expect(md).toContain("Reviewer:");
    expect(md).not.toContain("Zyxwv Distinctive Agency");
    expect(md).not.toContain("client-id-q9w8e7r6");
  });
});
