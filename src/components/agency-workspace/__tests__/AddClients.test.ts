/**
 * @jest-environment node
 */
// No jsdom or @testing-library in this repo: markup is checked with renderToStaticMarkup, and the
// interaction logic (ticking, footer count, Create and link) lives in add-clients-state.ts and
// is tested there directly with a mocked action.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

jest.mock("@/actions/agency-workspace", () => ({
  createAndLink: jest.fn(),
  startReportingLogin: jest.fn(),
}));
jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock("next/navigation", () => ({ useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }) }));

import { AddClients } from "../AddClients";
import {
  bucketOf,
  buildAddOneSelection,
  buildSelections,
  footerCounts,
  initialState,
  submitSelections,
  tick,
  pickProperty,
  chooseCandidate,
} from "@/lib/agency-workspace/add-clients-state";
import type { MatchRow } from "@/lib/agency-workspace/match";
import type { FoundProperty } from "@/lib/agency-workspace/lister";

const via = { kind: "reporting", loginId: "L1" } as const;
const prop = (service: FoundProperty["service"], externalId: string, label = "x"): FoundProperty => ({ service, externalId, label, website: null, via, viaLabel: "a@b.com" });
const mrow = (over: Partial<MatchRow>): MatchRow => ({
  key: "acme.com",
  businessName: "Acme",
  properties: {},
  client: null,
  candidates: [],
  confidence: "new",
  ticked: false,
  blocked: {},
  blockedClientName: {},
  alreadyLinked: {},
  ...over,
});
const matched = mrow({
  key: "acme.com",
  businessName: "Acme Plumbing",
  client: { id: "c1", businessName: "Acme Plumbing" },
  candidates: [{ id: "c1", businessName: "Acme Plumbing" }],
  confidence: "website",
  ticked: true,
  properties: { GOOGLE_GBP: [prop("GOOGLE_GBP", "g1")], GOOGLE_GSC: [prop("GOOGLE_GSC", "sc-domain:acme.com"), prop("GOOGLE_GSC", "https://acme.com/")] },
});
const fresh = mrow({ key: "bolt.com", businessName: "Bolt", properties: { GOOGLE_GA: [prop("GOOGLE_GA", "p9")] } });
const blockedRow = mrow({
  key: "cove.com",
  businessName: "Cove",
  client: { id: "c3", businessName: "Cove" },
  candidates: [{ id: "c3", businessName: "Cove" }],
  confidence: "website_and_name",
  ticked: true,
  properties: { GOOGLE_GBP: [prop("GOOGLE_GBP", "b1")], GOOGLE_GA: [prop("GOOGLE_GA", "b2")] },
  blocked: { GOOGLE_GBP: "linked_to_other_client" },
  blockedClientName: { GOOGLE_GBP: "Other Co" },
});

describe("state", () => {
  it("a website row starts ticked and a new row unticked", () => {
    const s = initialState([matched, fresh]);
    expect(s.ticked["acme.com"]).toBe(true);
    expect(s.ticked["bolt.com"]).toBe(false);
  });

  it("footer count updates when you tick", () => {
    const rows = [matched, fresh];
    let s = initialState(rows);
    expect(footerCounts(rows, s)).toEqual({ selected: 1, linked: 1, created: 0 });
    s = tick(s, "bolt.com", true);
    expect(footerCounts(rows, s)).toEqual({ selected: 2, linked: 1, created: 1 });
  });

  it("maps ticked rows to selections, default first pick, skipping blocked services", () => {
    const rows = [matched, fresh, blockedRow];
    let s = initialState(rows);
    s = tick(s, "bolt.com", true);
    s = pickProperty(s, "acme.com", "GOOGLE_GSC", "https://acme.com/");
    const sel = buildSelections(rows, s);
    expect(sel[0]).toEqual({
      clientAccountId: "c1",
      picks: [
        { service: "GOOGLE_GBP", externalId: "g1", via },
        { service: "GOOGLE_GSC", externalId: "https://acme.com/", via },
      ],
    });
    expect(sel[1]).toEqual({ clientAccountId: null, newClient: { businessName: "Bolt", website: "bolt.com", reportDay: null }, picks: [{ service: "GOOGLE_GA", externalId: "p9", via }] });
    expect(sel[2].picks.map((p) => p.service)).toEqual(["GOOGLE_GA"]); // GBP is blocked
  });

  it("never picks an already linked service", () => {
    const row = { ...matched, alreadyLinked: { GOOGLE_GBP: ["g1"] } };
    const sel = buildSelections([row], initialState([row]));
    expect(sel[0].picks.map((p) => p.service)).toEqual(["GOOGLE_GSC"]);
  });

  it("buckets rows", () => {
    expect(bucketOf(matched)).toBe("matched");
    expect(bucketOf(fresh)).toBe("new");
    expect(bucketOf({ ...matched, alreadyLinked: { GOOGLE_GBP: ["g1"], GOOGLE_GSC: ["sc-domain:acme.com"] } })).toBe("already");
    expect(bucketOf({ ...matched, confidence: "name_only" })).toBe("notsure");
    expect(bucketOf({ ...matched, client: null, candidates: [{ id: "a", businessName: "A" }, { id: "b", businessName: "B" }] })).toBe("notsure");
  });

  it("a not-sure row ticks only after a candidate is chosen, then links to it", () => {
    const row = mrow({ key: "name:zed", businessName: "Zed", confidence: "name_only", candidates: [{ id: "a", businessName: "Zed A" }, { id: "b", businessName: "Zed B" }], properties: { GOOGLE_GBP: [prop("GOOGLE_GBP", "z1")] } });
    let s = initialState([row]);
    expect(buildSelections([row], tick(s, row.key, true))).toEqual([]); // no candidate yet: nothing sent
    s = chooseCandidate(s, row.key, "b");
    expect(s.ticked[row.key]).toBe(true);
    expect(buildSelections([row], s)[0].clientAccountId).toBe("b");
  });

  it("Create and link calls the action with the mapped selections", async () => {
    const rows = [matched, fresh];
    const create = jest.fn(async () => ({ created: 1, linked: 1, skipped: [{ businessName: "Q", reason: "Not available to this agency" }] }));
    const s = tick(initialState(rows), "bolt.com", true);
    const out = await submitSelections("agA", rows, s, create);
    expect(create).toHaveBeenCalledWith("agA", buildSelections(rows, s));
    expect(out).toEqual({ ok: true, message: "Linked 1, created 1", skipped: ["Q: Not available to this agency"] });
  });

  it("shows an action error in the interface's voice, never raw", async () => {
    const create = jest.fn(async () => {
      throw new Error("PrismaClientKnownRequestError P2002 secret");
    });
    const out = await submitSelections("agA", [matched], initialState([matched]), create);
    expect(out).toEqual({ ok: false, message: "Couldn't create and link these clients. Try again." });
    const ro = jest.fn(async () => {
      throw new Error("Only admins and managers can change this");
    });
    expect((await submitSelections("agA", [matched], initialState([matched]), ro)).message).toBe("Only admins and managers can change this");
  });
});

describe("add one client", () => {
  it("validates the name and reporting day", () => {
    expect(buildAddOneSelection([], { name: " ", website: "x.com", reportDay: "" })).toEqual({ ok: false, error: "Enter the business name." });
    expect(buildAddOneSelection([], { name: "X", website: "x.com", reportDay: "32" })).toEqual({ ok: false, error: "Reporting day must be a whole number from 1 to 31" });
  });
  it("creates with no picks when no row matches the domain", () => {
    expect(buildAddOneSelection([matched], { name: "New Co", website: "https://www.newco.com/x", reportDay: "5" })).toEqual({
      ok: true,
      row: null,
      selection: { clientAccountId: null, newClient: { businessName: "New Co", website: "newco.com", reportDay: 5 }, picks: [] },
    });
  });
  it("uses the matcher row for the domain: links the existing client or creates with its picks", () => {
    const r1 = buildAddOneSelection([matched], { name: "Acme", website: "acme.com", reportDay: "" });
    expect(r1.ok && r1.row?.key).toBe("acme.com");
    expect(r1.ok && r1.selection.clientAccountId).toBe("c1");
    const r2 = buildAddOneSelection([fresh], { name: "Bolt Co", website: "www.bolt.com", reportDay: "12" });
    expect(r2.ok && r2.selection).toEqual({
      clientAccountId: null,
      newClient: { businessName: "Bolt Co", website: "bolt.com", reportDay: 12 },
      picks: [{ service: "GOOGLE_GA", externalId: "p9", via }],
    });
  });
});

describe("markup", () => {
  const render = (over: Record<string, unknown> = {}) =>
    renderToStaticMarkup(
      React.createElement(AddClients, {
        agencyId: "agA",
        host: "portal",
        data: { rows: [matched, fresh, blockedRow], logins: [{ id: "L1", accountEmail: "a@b.com", status: "CONNECTED" }], errors: [{ via, viaLabel: "a@b.com", message: "Search Console: permission denied" }] },
        ...over,
      } as never),
    );

  it("renders copy, footer and the login error", () => {
    const html = render();
    expect(html).toContain("Google connected");
    expect(html).toContain("Check the matches");
    expect(html).toContain("Connect another Google login");
    expect(html).toContain("Add one client");
    expect(html).toContain("Create and link");
    expect(html).toContain("2 selected");
    expect(html).toContain("a@b.com");
    expect(html).toContain("permission denied");
  });
  it("tells an agency that a shared-account property with no website is linked by the platform team; not on the team host", () => {
    const hint = "A shared-account property with no website, such as a Google Ads account, shows here only next to a matching client website. Otherwise the platform team links it.";
    expect(render()).toContain(hint);
    expect(render({ scope: "team" })).not.toContain(hint);
  });
  it("renders a blocked service as text with no picker", () => {
    const html = render({ initialTab: "matched" });
    expect(html).toContain("Linked to Other Co");
    expect(html).not.toContain('aria-label="Business Profile for Cove"');
    expect(html).toContain('aria-label="Search Console for Acme Plumbing"'); // >1 property: a picker
  });
  it("disables the buttons when read-only", () => {
    const html = render({ readOnly: true });
    expect(html).toContain("Only admins and managers can change this");
    expect(html).toMatch(/<button[^>]*disabled[^>]*>[^<]*Create and link/);
  });
});
