// Agency-scoped start-form submissions (plan Task 6, spec §4.5). Prisma, client
// creation and the Brain write are mocked: nothing here touches the database.
const findFirst = jest.fn();
const findMany = jest.fn();
const updateMany = jest.fn();
const clientFindMany = jest.fn();
const prismaMock = {
  intakeSubmission: { findFirst, findMany, updateMany },
  clientAccount: { findMany: clientFindMany },
};
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: prismaMock, prisma: prismaMock }));

const createClientRecord = jest.fn();
jest.mock("@/lib/clients/create", () => ({ createClientRecord }));
const updateClientAiContextSections = jest.fn();
jest.mock("@/lib/clients/brain-api", () => ({ updateClientAiContextSections, SECTION_MAX_CHARS: 8000 }));
const loadCatalog = jest.fn();
jest.mock("@/lib/intake/catalog", () => ({ loadIntakeCatalog: loadCatalog }));

import {
  approveSubmission,
  findDuplicateClient,
  getSubmission,
  listSubmissions,
  rejectSubmission,
} from "../submissions";

const actor = { userId: "u1", name: "Ann Reviewer" };

const CATALOG = {
  groups: [],
  offeringsByGroup: {},
  commonSectionKeys: ["business"],
  sectionsByKey: {
    zzExtra: {
      key: "zzExtra",
      title: "Extra",
      position: 9,
      fields: [{ key: "budget", label: "Monthly budget", type: "text" }],
    },
    business: {
      key: "business",
      title: "Business",
      position: 0,
      fields: [
        { key: "companyName", label: "Business name", type: "text" },
        { key: "primaryGoal", label: "Main goal", type: "textarea" },
      ],
    },
    seo: {
      key: "seo",
      title: "SEO",
      position: 1,
      fields: [{ key: "seoKeywords", label: "Keywords you want to rank for", type: "textarea" }],
    },
  },
};

function row(over: Record<string, unknown> = {}) {
  return {
    id: "s1",
    agencyId: "A",
    status: "PENDING",
    businessName: "Acme",
    contactName: "Joe",
    contactEmail: "joe@acme.test",
    services: [],
    answers: {
      companyName: "Acme",
      clientName: "Joe",
      businessEmail: "joe@acme.test",
      website: "https://www.acme.test/",
      businessDescription: "We fix roofs.",
      primaryGoal: "More calls",
      c_abcdefghij: true,
    },
    questions: [{ id: "c_abcdefghij", label: "Has a website?" }],
    clientAccountId: null,
    rejectReason: null,
    createdAt: new Date("2026-12-14T10:00:00Z"),
    ...over,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  loadCatalog.mockResolvedValue(CATALOG);
  findFirst.mockResolvedValue(row());
  clientFindMany.mockResolvedValue([]);
  updateMany.mockResolvedValue({ count: 1 });
  createClientRecord.mockResolvedValue({ id: "c1" });
  updateClientAiContextSections.mockResolvedValue({});
});

describe("approveSubmission", () => {
  it("returns not_found for another agency's id", async () => {
    findFirst.mockResolvedValue(null);
    expect(await approveSubmission("B", "s1", actor)).toEqual({ ok: false, error: "not_found" });
    expect(findFirst.mock.calls[0][0].where).toEqual({ id: "s1", agencyId: "B" });
    expect(createClientRecord).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("returns already_reviewed for a row that is not PENDING", async () => {
    findFirst.mockResolvedValue(row({ status: "APPROVED" }));
    expect(await approveSubmission("A", "s1", actor)).toEqual({ ok: false, error: "already_reviewed" });
    expect(createClientRecord).not.toHaveBeenCalled();
  });

  it("creates the client in the submission's agency with syncMagnet false", async () => {
    expect(await approveSubmission("A", "s1", actor)).toEqual({ ok: true, clientAccountId: "c1" });
    expect(createClientRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        agencyId: "A",
        businessName: "Acme",
        contactName: "Joe",
        contactEmail: "joe@acme.test",
        website: "https://www.acme.test/",
      }),
      { syncMagnet: false }
    );
    // Claim, then the client id; both scoped to the agency.
    expect(updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: "s1", agencyId: "A", status: "PENDING" },
      data: { status: "APPROVED", reviewedById: "u1" },
    });
    expect(updateMany.mock.calls[0][0].data.reviewedAt).toBeInstanceOf(Date);
    expect(updateMany.mock.calls[1][0]).toEqual({ where: { id: "s1", agencyId: "A" }, data: { clientAccountId: "c1" } });
  });

  it("loses the race cleanly", async () => {
    updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await approveSubmission("A", "s1", actor)).toEqual({ ok: false, error: "already_reviewed" });
    expect(createClientRecord).not.toHaveBeenCalled();
    expect(updateClientAiContextSections).not.toHaveBeenCalled();
  });

  it("stops on a same-agency duplicate and proceeds with force", async () => {
    clientFindMany.mockResolvedValue([{ id: "old", businessName: "Acme Roofing", website: "acme.test" }]);
    expect(await approveSubmission("A", "s1", actor)).toEqual({
      ok: false,
      duplicate: { clientAccountId: "old", name: "Acme Roofing" },
    });
    expect(createClientRecord).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();

    expect(await approveSubmission("A", "s1", actor, { force: true })).toEqual({ ok: true, clientAccountId: "c1" });
    expect(createClientRecord).toHaveBeenCalledTimes(1);
  });

  it("does not look at other agencies for duplicates", async () => {
    await approveSubmission("A", "s1", actor);
    expect(clientFindMany).toHaveBeenCalledTimes(1);
    expect(clientFindMany.mock.calls[0][0].where).toEqual({ agencyId: "A" });
  });

  it("puts the row back to PENDING when client creation throws", async () => {
    createClientRecord.mockRejectedValue(new Error("db down"));
    await expect(approveSubmission("A", "s1", actor)).rejects.toThrow("db down");
    expect(updateMany).toHaveBeenCalledTimes(2);
    expect(updateMany.mock.calls[1][0]).toEqual({
      where: { id: "s1", agencyId: "A" },
      data: { status: "PENDING", reviewedById: null, reviewedAt: null },
    });
    expect(updateClientAiContextSections).not.toHaveBeenCalled();
  });

  it("rethrows the create error even when putting the row back fails", async () => {
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    createClientRecord.mockRejectedValue(new Error("db down"));
    updateMany.mockResolvedValueOnce({ count: 1 }).mockRejectedValueOnce(new Error("revert failed"));
    await expect(approveSubmission("A", "s1", actor)).rejects.toThrow("db down");
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it("still reports the client when storing its id on the row fails", async () => {
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    updateMany.mockResolvedValueOnce({ count: 1 }).mockRejectedValueOnce(new Error("link failed"));
    expect(await approveSubmission("A", "s1", actor)).toEqual({ ok: true, clientAccountId: "c1" });
    expect(err).toHaveBeenCalled();
    expect(updateClientAiContextSections).toHaveBeenCalled();
    err.mockRestore();
  });

  it("stamps the Brain write as intake", async () => {
    await approveSubmission("A", "s1", actor);
    const [clientId, edits, opts] = updateClientAiContextSections.mock.calls[0];
    expect(clientId).toBe("c1");
    expect(opts).toMatchObject({ source: "intake", by: actor.name });
    expect(edits).toEqual([
      { section: "businessSnapshot", mode: "append", content: "We fix roofs." },
      { section: "Start form answers", mode: "replace", content: "Main goal: More calls\nHas a website?: Yes" },
    ]);
  });

  it("keeps the approval when the Brain write fails", async () => {
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    updateClientAiContextSections.mockRejectedValue(new Error("brain"));
    expect(await approveSubmission("A", "s1", actor)).toEqual({ ok: true, clientAccountId: "c1" });
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it("labels old long-form answers from every catalog section and cuts long Brain lines", async () => {
    findFirst.mockResolvedValue(
      row({ answers: { companyName: "Acme", seoKeywords: "roofer austin", extra: "x".repeat(9000) }, questions: null })
    );
    await approveSubmission("A", "s1", actor);
    const edits = updateClientAiContextSections.mock.calls[0][1];
    expect(edits).toHaveLength(1);
    expect(edits[0].section).toBe("Start form answers");
    expect(edits[0].content.startsWith("Keywords you want to rank for: roofer austin\nextra: x")).toBe(true);
    expect(edits[0].content).toHaveLength(8000);
    expect(edits[0].content.endsWith("…")).toBe(true);
  });

  it("leaves out an optional field that fails validation and keeps its answer in the Brain", async () => {
    findFirst.mockResolvedValue(row({ answers: { companyName: "Acme", businessPhone: "5".repeat(100) }, questions: null }));
    await approveSubmission("A", "s1", actor, { force: true });
    const input = createClientRecord.mock.calls[0][0];
    expect(input.phone).toBeUndefined();
    expect(input.businessName).toBe("Acme");
    const edits = updateClientAiContextSections.mock.calls[0][1];
    expect(edits[0].content).toBe(`businessPhone: ${"5".repeat(100)}`);
  });
});

describe("findDuplicateClient", () => {
  it("matches on the normalised domain when there is a website", async () => {
    clientFindMany.mockResolvedValue([
      { id: "c9", businessName: "Acme", website: "other.test" },
      { id: "c2", businessName: "Different name", website: "http://acme.test/home" },
    ]);
    expect(await findDuplicateClient("A", { website: "www.ACME.test", businessName: "Acme" })).toEqual({
      clientAccountId: "c2",
      name: "Different name",
    });
    expect(clientFindMany.mock.calls[0][0].where).toEqual({ agencyId: "A" });
  });

  it("matches on the normalised name without a website", async () => {
    clientFindMany.mockResolvedValue([{ id: "c3", businessName: "Acme, LLC", website: null }]);
    expect(await findDuplicateClient("A", { website: null, businessName: "acme" })).toEqual({
      clientAccountId: "c3",
      name: "Acme, LLC",
    });
    expect(await findDuplicateClient("A", { businessName: "Zeta" })).toBeNull();
  });
});

describe("form order (stored jsonb keys come back scrambled)", () => {
  // Shorter keys first, as Postgres jsonb returns them.
  const scrambled = {
    c_bbbbbbbbbb: "two",
    c_aaaaaaaaaa: "one",
    budget: "$500",
    zzLeft: "z",
    aaLeft: "a",
    seoKeywords: "roofer",
    primaryGoal: "More calls",
    companyName: "Acme",
  };
  const questions = [
    { id: "c_bbbbbbbbbb", label: "Second custom" },
    { id: "c_aaaaaaaaaa", label: "First custom" },
  ];
  // Common section, then other sections by position, then the snapshot order, then leftovers A-Z.
  const expected = [
    ["Business name", "Acme"],
    ["Main goal", "More calls"],
    ["Keywords you want to rank for", "roofer"],
    ["Monthly budget", "$500"],
    ["Second custom", "two"],
    ["First custom", "one"],
    ["aaLeft", "a"],
    ["zzLeft", "z"],
  ];

  it("lists answers in form order", async () => {
    findFirst.mockResolvedValueOnce(row({ answers: scrambled, questions }));
    const sub = await getSubmission("A", "s1");
    expect(sub!.answers.map((a) => [a.label, a.value])).toEqual(expected);
  });

  it("writes the Brain lines in form order", async () => {
    findFirst.mockResolvedValue(row({ answers: scrambled, questions }));
    await approveSubmission("A", "s1", actor);
    const edits = updateClientAiContextSections.mock.calls[0][1];
    expect(edits[0].content).toBe(
      expected
        .filter(([label]) => label !== "Business name")
        .map(([label, value]) => `${label}: ${value}`)
        .join("\n")
    );
  });
});

describe("list, get and reject", () => {
  it("list and reject always filter on agencyId", async () => {
    findMany.mockResolvedValue([row()]);
    const list = await listSubmissions("A", "PENDING");
    expect(findMany.mock.calls[0][0]).toMatchObject({
      where: { agencyId: "A", status: "PENDING" },
      take: 200,
    });
    expect(list[0]).toMatchObject({ id: "s1", status: "PENDING", businessName: "Acme", createdAt: "2026-12-14T10:00:00.000Z" });
    // Catalog fields, then the question snapshot, then leftovers alphabetically.
    expect(list[0].answers).toEqual([
      { label: "Business name", value: "Acme" },
      { label: "Main goal", value: "More calls" },
      { label: "Has a website?", value: "Yes" },
      { label: "businessDescription", value: "We fix roofs." },
      { label: "businessEmail", value: "joe@acme.test" },
      { label: "clientName", value: "Joe" },
      { label: "website", value: "https://www.acme.test/" },
    ]);

    await listSubmissions("B");
    expect(findMany.mock.calls[1][0].where).toEqual({ agencyId: "B", status: "PENDING" });
    expect(findMany.mock.calls[2][0].where).toEqual({ agencyId: "B", status: { in: ["APPROVED", "REJECTED"] } });

    expect(await rejectSubmission("A", "s1", { userId: "u1" }, "  spam  ")).toEqual({ ok: true });
    expect(findFirst.mock.calls[0][0].where).toEqual({ id: "s1", agencyId: "A" });
    expect(updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: "s1", agencyId: "A", status: "PENDING" },
      data: { status: "REJECTED", rejectReason: "spam", reviewedById: "u1" },
    });
  });

  it("with no status lists every pending row (oldest first) then the 10 most recently reviewed", async () => {
    const pending = Array.from({ length: 60 }, (_, i) => row({ id: `p${i}` }));
    const reviewed = [row({ id: "r1", status: "APPROVED" }), row({ id: "r2", status: "REJECTED" })];
    findMany.mockResolvedValueOnce(pending).mockResolvedValueOnce(reviewed);
    const list = await listSubmissions("A");
    expect(findMany).toHaveBeenCalledTimes(2);
    expect(findMany.mock.calls[0][0]).toEqual({
      where: { agencyId: "A", status: "PENDING" },
      orderBy: { createdAt: "asc" },
      take: 200,
    });
    expect(findMany.mock.calls[1][0]).toEqual({
      where: { agencyId: "A", status: { in: ["APPROVED", "REJECTED"] } },
      orderBy: { reviewedAt: { sort: "desc", nulls: "last" } },
      take: 10,
    });
    expect(list.map((r) => r.id)).toEqual([...pending.map((r) => r.id), "r1", "r2"]);
  });

  it("reject returns not_found for another agency's id and already_reviewed when beaten", async () => {
    findFirst.mockResolvedValueOnce(null);
    expect(await rejectSubmission("B", "s1", { userId: "u1" }, "x")).toEqual({ ok: false, error: "not_found" });
    expect(updateMany).not.toHaveBeenCalled();
    updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await rejectSubmission("A", "s1", { userId: "u1" }, "x")).toEqual({ ok: false, error: "already_reviewed" });
  });

  it("get filters on agencyId", async () => {
    findFirst.mockResolvedValueOnce(null);
    expect(await getSubmission("B", "s1")).toBeNull();
    expect(findFirst.mock.calls[0][0].where).toEqual({ id: "s1", agencyId: "B" });
  });
});
