import { agencySetup, categoryCounts, categoryOf, fixTarget, nextStep, parseCategory, problemsByAgency, type OnboardingRow } from "../view";
import type { AgencyHealthRow, NeedsAttentionGroup } from "../read";

const item = (id: string, subjectKey = `login:AgencyConnection:${id}`, fixHref: string | null = null) => ({
  id,
  subjectKey,
  message: `m ${id}`,
  clientName: null,
  since: new Date("2026-12-03T00:00:00Z"),
  fixHref,
});
const group = (agencyId: string | null, agencyName: string, kind: string, ids: string[], more = 0): NeedsAttentionGroup => ({
  agencyId, agencyName, kind, items: ids.map((id) => item(id, kind === "AUTOMATION_FAILED" ? `run:c1:${id}` : `login:AgencyConnection:${id}`)), more,
});
const groups = [
  group(null, "Platform", "GREY_NOT_CONNECTED", ["p1"]),
  group("a1", "Alpha", "LOGIN_BROKEN", ["l1", "l2"], 3),
  group("b1", "Beta", "AUTOMATION_FAILED", ["r1"]),
];

describe("health view: Broken", () => {
  it("maps kinds to categories and parses the filter (client email is no longer a problem category)", () => {
    expect(categoryOf("ANALYTICS_STALE")).toBe("analytics");
    expect(categoryOf("SOMETHING_NEW")).toBe("logins");
    expect(parseCategory("automations")).toBe("automations");
    expect(parseCategory("email")).toBeNull();
    expect(parseCategory(undefined)).toBeNull();
  });

  it("counts problems per category, including the capped 'more'", () => {
    expect(categoryCounts(groups)).toEqual({ logins: 6, analytics: 0, automations: 1 });
  });

  it("regroups per agency in reader order, with what to do, and filters by category", () => {
    const all = problemsByAgency(groups);
    expect(all.map((g) => g.agencyName)).toEqual(["Platform", "Alpha", "Beta"]);
    expect(all[1].rows.map((r) => [r.id, r.category, r.next.action])).toEqual([
      ["l1", "logins", "Reconnect"],
      ["l2", "logins", "Reconnect"],
    ]);
    expect(all[1].more).toBe(3);
    expect(all[2].rows[0].next.todo).toMatch(/run it again/);
    expect(problemsByAgency(groups, "automations").map((g) => g.agencyName)).toEqual(["Beta"]);
  });

  it("says what to do for every kind of problem", () => {
    const cases: [string, string, RegExp, string][] = [
      ["GREY_NOT_CONNECTED", "grey:GOOGLE", /platform Google account/, "Reconnect"],
      ["LOGIN_BROKEN", "login:PlatformConnection:pc1", /platform Google account/, "Reconnect"],
      ["LOGIN_BROKEN", "login:AgencyConnection:ac1", /Connected accounts/, "Reconnect"],
      ["LOGIN_BROKEN", "login:ClientConnection:cc1", /client's own login/, "Open client"],
      ["LOGIN_BROKEN", "login:Agency:a1", /Turn Analytics on/, "Open agency"],
      ["LOGIN_BROKEN", "login:ClientAccount:c1", /can't see this account/, "Open client"],
      ["ANALYTICS_STALE", "stale:fetch-off", /ANALYTICS_FETCH/, ""],
      ["ANALYTICS_FAILING", "analytics:store", /analytics database/, ""],
      ["ANALYTICS_FAILING", "analytics:gsc:c1", /Check the error/, "Open client"],
      ["ANALYTICS_STALE", "stale:gsc:c1", /stopped updating/, "Open client"],
      ["AUTOMATION_FAILED", "publish:blog:b1", /WordPress/, "Open post"],
      ["AUTOMATION_FAILED", "publish:social:s1", /social account/, "Open post"],
      ["AUTOMATION_FAILED", "seofix:f1", /live page/, "Open fix"],
      ["AUTOMATION_FAILED", "run:c1:auto1", /run it again/, "Open run"],
    ];
    for (const [kind, key, todo, action] of cases) {
      const s = nextStep(kind, key);
      expect(s.todo).toMatch(todo);
      expect(s.action).toBe(action);
    }
  });

  it("opens an agency's broken login straight on its Connected accounts, and keeps other links", () => {
    expect(fixTarget("login:AgencyConnection:ac1", "/admin/agencies/a1")).toBe("/admin/agencies/a1?view=accounts#connected-accounts");
    expect(fixTarget("login:AgencyConnection:ac1", null)).toBeNull();
    expect(fixTarget("run:c1:x", "/automations/blog")).toBe("/automations/blog");
  });
});

describe("health view: Setup to finish", () => {
  const row = (id: string, name: string, o: Partial<AgencyHealthRow> = {}): AgencyHealthRow => ({
    id, name, clients: 2, logins: 0, analytics: 0, automations: 0, clientEmail: "ON", clientEmailReason: null, noticeEndsAt: null, setUp: true, ...o,
  });
  const ob = (agencyId: string, total: number, ok: Partial<OnboardingRow["ok"]> = {}): OnboardingRow => ({
    agencyId,
    agencyName: agencyId,
    complete: 0,
    total,
    ok: { GOOGLE_GBP: total, GOOGLE_GSC: total, GOOGLE_GA: total, WEBSITE: total, DRIVE: total, ...ok },
  });

  it("counts accounts, not whole clients, so progress moves as each one is linked", () => {
    const { todo } = agencySetup([row("a", "Alpha", { clients: 4 })], [ob("a", 4, { GOOGLE_GSC: 1, DRIVE: 0 })]);
    expect(todo[0]).toMatchObject({ linked: 13, needed: 20 });
    expect(todo[0].steps.map((s) => s.text)).toEqual(["All 4 clients need a Drive folder", "3 clients need Search Console"]);
  });

  it("puts client email first, in words, and keeps at most three steps", () => {
    const { todo } = agencySetup(
      [row("a", "Alpha", { clientEmail: "OFF", clientEmailReason: "Agency has no reply-to address for client email" })],
      [ob("a", 2, { GOOGLE_GBP: 0, GOOGLE_GSC: 1, GOOGLE_GA: 0, DRIVE: 1 })],
    );
    expect(todo[0].steps.map((s) => s.text)).toEqual([
      "Add a client reply-to email",
      "All 2 clients need Business Profile",
      "All 2 clients need Google Analytics",
    ]);
    expect(todo[0].steps[0].href).toBe("/admin/agencies/a");
  });

  it("names the sender step from the reason", () => {
    const step = (reason: string) =>
      agencySetup([row("a", "A", { clientEmail: "OFF", clientEmailReason: reason })], [ob("a", 2)]).todo[0].steps[0].text;
    expect(step("Agency sender not connected")).toMatch(/Connect the agency's Gmail/);
    expect(step("Agency Gmail is broken: reconnect it")).toBe("Reconnect the agency's Gmail");
    expect(step("notice not started")).toMatch(/7-day client email notice/);
  });

  it("orders least set up first, folds fully set up agencies and agencies with no clients, and counts broken separately", () => {
    const { todo, done, empty } = agencySetup(
      [
        row("a", "Alpha", { logins: 1, analytics: 1 }),
        row("b", "Beta"),
        row("c", "Gamma"),
        row("z", "Zed", { clients: 0, setUp: false }),
      ],
      [ob("a", 2, { DRIVE: 1 }), ob("b", 2, { DRIVE: 0, WEBSITE: 0 }), ob("c", 2), ob("z", 0)],
    );
    expect(todo.map((a) => a.id)).toEqual(["b", "a"]);
    expect(todo.find((a) => a.id === "a")!.problems).toBe(2);
    expect(done.map((a) => a.id)).toEqual(["c"]);
    expect(empty.map((a) => a.id)).toEqual(["z"]);
  });

  it("an agency whose client email is starting soon has nothing to do for email", () => {
    const { done } = agencySetup([row("a", "Alpha", { clientEmail: "NOTICE", noticeEndsAt: new Date("2026-12-12T00:00:00Z") })], [ob("a", 2)]);
    expect(done.map((a) => a.id)).toEqual(["a"]);
  });
});
