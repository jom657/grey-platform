import {
  MAX_DETAIL_CLIENTS,
  agencySetup,
  agencyStepChip,
  agencyStepState,
  categoryCounts,
  categoryOf,
  clientMix,
  fixTarget,
  nextStep,
  parseCategory,
  problemsByAgency,
  setupDetails,
  unlinkedText,
  type AgencyStep,
  type OnboardingRow,
  type SetupCellState,
} from "../view";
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
  const ob = (agencyId: string, total: number, ok: Partial<OnboardingRow["ok"]> = {}, none = 0): OnboardingRow => ({
    agencyId,
    agencyName: agencyId,
    complete: 0,
    total,
    none,
    ok: { GOOGLE_GBP: total, GOOGLE_GSC: total, GOOGLE_GA: total, WEBSITE: total, DRIVE: total, ...ok },
  });

  it("carries how many clients have nothing linked", () => {
    const { todo } = agencySetup([row("a", "Alpha", { clients: 4 })], [ob("a", 4, { GOOGLE_GSC: 0, DRIVE: 0 }, 2)]);
    expect(todo[0].unlinked).toBe(2);
    const empty = agencySetup([row("b", "Beta", { clients: 0 })], []);
    expect(empty.empty[0].unlinked).toBe(0);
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

describe("health view: the agency's own setup steps", () => {
  const base = { gbp: null, reporting: null, gmail: null, drive: null, replyTo: false, owner: false, greyOk: true } as const;
  const state = (o: Partial<Parameters<typeof agencyStepState>[0]> = {}) =>
    Object.fromEntries(agencyStepState({ ...base, ...o }).map((s) => [s.key, s.state]));

  it("is done only on the agency's own working login; the platform account is not done", () => {
    const steps = agencyStepState({ ...base, gbp: "OK", reporting: "OK", gmail: "OK", drive: "OK", replyTo: true, owner: true });
    expect(steps.map((s) => s.key)).toEqual(["gbp", "reporting", "email", "drive", "owner"]);
    expect(steps.every((s) => s.done)).toBe(true);
    const grey = agencyStepState(base);
    expect(grey.filter((s) => s.done)).toHaveLength(0);
    expect(state()).toEqual({ gbp: "PLATFORM", reporting: "PLATFORM", email: "PLATFORM", drive: "PLATFORM", owner: "NOT_YET" });
  });

  it("a broken own login is broken, never the platform account, and not done", () => {
    const s = agencyStepState({ ...base, gbp: "BROKEN", gmail: "BROKEN", replyTo: true });
    expect(s.find((x) => x.key === "gbp")).toMatchObject({ state: "BROKEN", done: false });
    expect(s.find((x) => x.key === "email")).toMatchObject({ state: "BROKEN", done: false });
  });

  it("with the platform account down, a step with no own login is Not yet", () => {
    expect(state({ greyOk: false })).toMatchObject({ gbp: "NOT_YET", reporting: "NOT_YET", drive: "NOT_YET" });
  });

  it("client email needs the agency's own Gmail and a reply-to", () => {
    expect(state({ gmail: "OK" }).email).toBe("NO_REPLY_TO");
    expect(state({ gmail: "OK", replyTo: true }).email).toBe("OWN");
    expect(state({ gmail: null, replyTo: true }).email).toBe("PLATFORM");
  });

  it("chips say Own login / Platform account / Broken / No reply-to / Not yet (owner: Invited)", () => {
    const chip = (key: AgencyStep["key"], state: AgencyStep["state"]) => agencyStepChip({ key, state });
    expect(chip("gbp", "OWN")).toBe("Own login");
    expect(chip("drive", "PLATFORM")).toBe("Platform account");
    expect(chip("gbp", "BROKEN")).toBe("Broken");
    expect(chip("email", "NO_REPLY_TO")).toBe("No reply-to");
    expect(chip("reporting", "NOT_YET")).toBe("Not yet");
    expect(chip("owner", "OWN")).toBe("Invited");
    expect(chip("owner", "NOT_YET")).toBe("Not yet");
  });
});

describe("health view: clients with nothing linked", () => {
  it("says how many have nothing linked, in words", () => {
    expect(unlinkedText(2, 4)).toEqual({ text: "2 of 4 have nothing linked", bad: true });
    expect(unlinkedText(1, 4)).toEqual({ text: "1 of 4 has nothing linked", bad: true });
    expect(unlinkedText(2, 2)).toEqual({ text: "Both have nothing linked", bad: true });
    expect(unlinkedText(5, 5)).toEqual({ text: "None of the 5 have anything linked", bad: true });
    expect(unlinkedText(1, 1)).toEqual({ text: "The client has nothing linked", bad: true });
    expect(unlinkedText(0, 4)).toEqual({ text: "All 4 have something linked", bad: false });
    expect(unlinkedText(0, 2)).toEqual({ text: "Both have something linked", bad: false });
  });

  it("splits clients into nothing / some / all five linked", () => {
    expect(clientMix({ total: 4, none: 2, complete: 1 })).toEqual({ none: 2, some: 1, all: 1 });
    expect(clientMix({ total: 3, none: 0, complete: 3 })).toEqual({ none: 0, some: 0, all: 3 });
    expect(clientMix(undefined)).toEqual({ none: 0, some: 0, all: 0 });
  });
});

describe("health view: Setup to finish with agency steps", () => {
  const row = (id: string, name: string, o: Partial<AgencyHealthRow> = {}): AgencyHealthRow => ({
    id, name, clients: 2, logins: 0, analytics: 0, automations: 0, clientEmail: "ON", clientEmailReason: null, noticeEndsAt: null, setUp: true, ...o,
  });
  const ob = (agencyId: string, total: number, ok: Partial<OnboardingRow["ok"]> = {}): OnboardingRow => ({
    agencyId, agencyName: agencyId, complete: total, total, none: 0,
    ok: { GOOGLE_GBP: total, GOOGLE_GSC: total, GOOGLE_GA: total, WEBSITE: total, DRIVE: total, ...ok },
  });
  const allOwn = agencyStepState({ gbp: "OK", reporting: "OK", gmail: "OK", drive: "OK", replyTo: true, owner: true, greyOk: true });

  it("puts agency steps first (broken first), then client email, then the client gap, at most three", () => {
    const steps = new Map([["a", agencyStepState({ gbp: null, reporting: "OK", gmail: "OK", drive: "BROKEN", replyTo: true, owner: true, greyOk: true })]]);
    const { todo } = agencySetup(
      [row("a", "Alpha", { clientEmail: "OFF", clientEmailReason: "notice not started" })],
      [ob("a", 2, { DRIVE: 0 })],
      steps,
    );
    expect(todo[0].agencyDone).toBe(3);
    expect(todo[0].steps.map((s) => s.text)).toEqual([
      "Reconnect the agency's Drive",
      "Connect the agency's own Business Profile login",
      "Open the agency page to start the 7-day client email notice",
    ]);
    expect(todo[0].steps[0].href).toBe("/admin/agencies/a?view=accounts#connected-accounts");
  });

  it("doesn't repeat client email when the agency's own email step already says it", () => {
    const steps = new Map([["a", agencyStepState({ gbp: "OK", reporting: "OK", gmail: "OK", drive: "OK", replyTo: false, owner: true, greyOk: true })]]);
    const { todo } = agencySetup(
      [row("a", "Alpha", { clientEmail: "OFF", clientEmailReason: "Agency has no reply-to address for client email" })],
      [ob("a", 2, { GOOGLE_GSC: 1 })],
      steps,
    );
    expect(todo[0].steps.map((s) => s.text)).toEqual(["Add a client reply-to email", "1 client needs Search Console"]);
  });

  it("an agency on the platform account still has setup to finish, even with every client linked", () => {
    const { todo, done } = agencySetup(
      [row("a", "Alpha"), row("b", "Beta")],
      [ob("a", 2), ob("b", 2)],
      new Map([["a", agencyStepState({ gbp: null, reporting: null, gmail: null, drive: null, replyTo: true, owner: true, greyOk: true })], ["b", allOwn]]),
    );
    expect(todo.map((r) => r.id)).toEqual(["a"]);
    expect(done.map((r) => r.id)).toEqual(["b"]);
  });

  it("orders least set up first, weighing agency steps and client accounts", () => {
    const { todo } = agencySetup(
      [row("a", "Alpha"), row("b", "Beta")],
      [ob("a", 2, { DRIVE: 1 }), ob("b", 2, { DRIVE: 1 })],
      new Map([["a", allOwn], ["b", agencyStepState({ gbp: null, reporting: null, gmail: null, drive: null, replyTo: false, owner: false, greyOk: true })]]),
    );
    expect(todo.map((r) => r.id)).toEqual(["b", "a"]);
  });
});

describe("health view: setup details (expanded row)", () => {
  const cells = (linked: number, extra: Partial<Record<string, SetupCellState>> = {}) => {
    const keys = ["GOOGLE_GBP", "GOOGLE_GSC", "GOOGLE_GA", "WEBSITE", "DRIVE"] as const;
    const out = Object.fromEntries(keys.map((k, i) => [k, i < linked ? "CONNECTED" : "MISSING"])) as Record<string, SetupCellState>;
    return { ...out, GOOGLE_ADS: "MISSING", LSA: "NOT_APPLICABLE", ...extra } as Record<
      "GOOGLE_GBP" | "GOOGLE_GSC" | "GOOGLE_GA" | "WEBSITE" | "DRIVE" | "GOOGLE_ADS" | "LSA",
      SetupCellState
    >;
  };
  const client = (id: string, linked: number, extra = {}) => ({ id, name: `Client ${id}`, cells: cells(linked, extra), complete: linked === 5 });

  it("puts clients with nothing linked first, then those missing the most, and caps the rows at 10", () => {
    const clients = [client("e", 5), client("b", 3), client("a", 0), client("d", 1), client("c", 0)];
    for (let i = 0; i < 10; i++) clients.push(client(`z${i}`, 4));
    const d = setupDetails({ agencyId: "a1", clients });
    expect(d.clients).toHaveLength(MAX_DETAIL_CLIENTS);
    expect(d.clients.slice(0, 4).map((c) => c.id)).toEqual(["a", "c", "d", "b"]);
    expect(d.more).toBe(5);
    expect(d.total).toBe(15);
    expect(d.clients.map((c) => c.id)).not.toContain("e");
  });

  it("shows Ads and LSA only when a client uses them; a broken cell stays broken", () => {
    const plain = setupDetails({ agencyId: "a1", clients: [client("a", 2)] });
    expect(plain.columns).toEqual(["GOOGLE_GBP", "GOOGLE_GSC", "GOOGLE_GA", "WEBSITE", "DRIVE"]);
    const ads = setupDetails({ agencyId: "a1", clients: [client("a", 2, { GOOGLE_ADS: "CONNECTED", GOOGLE_GBP: "BROKEN" })] });
    expect(ads.columns).toEqual(["GOOGLE_GBP", "GOOGLE_GSC", "GOOGLE_GA", "WEBSITE", "DRIVE", "GOOGLE_ADS"]);
    expect(ads.clients[0].cells.GOOGLE_GBP).toBe("BROKEN");
    expect(ads.clients[0].cells.LSA).toBeUndefined();
  });
});
