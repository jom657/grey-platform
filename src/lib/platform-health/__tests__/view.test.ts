import { agencySummaries, categoryCounts, categoryOf, parseCategory, problemsByAgency } from "../view";
import type { AgencyHealthRow, NeedsAttentionGroup } from "../read";

const item = (id: string) => ({ id, message: `m ${id}`, clientName: null, since: new Date("2026-12-03T00:00:00Z"), fixHref: null });
const group = (agencyId: string | null, agencyName: string, kind: string, ids: string[], more = 0): NeedsAttentionGroup => ({
  agencyId, agencyName, kind, items: ids.map(item), more,
});
const groups = [
  group(null, "Platform", "GREY_NOT_CONNECTED", ["p1"]),
  group("a1", "Alpha", "LOGIN_BROKEN", ["l1", "l2"], 3),
  group("a1", "Alpha", "CLIENT_EMAIL_OFF", ["e1"]),
  group("b1", "Beta", "AUTOMATION_FAILED", ["r1"]),
];

describe("health view", () => {
  it("maps kinds to categories and parses the filter", () => {
    expect(categoryOf("ANALYTICS_STALE")).toBe("analytics");
    expect(categoryOf("SOMETHING_NEW")).toBe("logins");
    expect(parseCategory("email")).toBe("email");
    expect(parseCategory("nope")).toBeNull();
    expect(parseCategory(undefined)).toBeNull();
  });

  it("counts problems per category, including the capped 'more'", () => {
    expect(categoryCounts(groups)).toEqual({ logins: 6, analytics: 0, automations: 1, email: 1 });
  });

  it("regroups per agency in reader order, and filters by category", () => {
    const all = problemsByAgency(groups);
    expect(all.map((g) => g.agencyName)).toEqual(["Platform", "Alpha", "Beta"]);
    expect(all[1].rows.map((r) => [r.id, r.category])).toEqual([["l1", "logins"], ["l2", "logins"], ["e1", "email"]]);
    expect(all[1].more).toBe(3);
    const email = problemsByAgency(groups, "email");
    expect(email.map((g) => g.agencyName)).toEqual(["Alpha"]);
    expect(email[0].more).toBe(0);
  });

  it("merges onboarding, sorts problems first and folds agencies with no clients", () => {
    const row = (id: string, name: string, o: Partial<AgencyHealthRow> = {}): AgencyHealthRow => ({
      id, name, clients: 2, logins: 0, analytics: 0, automations: 0, clientEmail: "ON", clientEmailReason: null, noticeEndsAt: null, setUp: true, ...o,
    });
    const { active, empty } = agencySummaries(
      [row("a", "Alpha"), row("b", "Beta", { logins: 1, clientEmail: "OFF" }), row("z", "Zed", { clients: 0, setUp: false })],
      [{ agencyId: "a", agencyName: "Alpha", complete: 1, total: 2 }],
    );
    expect(active.map((a) => [a.id, a.problems])).toEqual([["b", 2], ["a", 0]]);
    expect(active[1]).toMatchObject({ connected: 1, connectTotal: 2 });
    expect(active[0]).toMatchObject({ connected: 0, connectTotal: 0 });
    expect(empty.map((a) => a.id)).toEqual(["z"]);
  });
});
