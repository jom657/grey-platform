import { agencySetupSteps, clientFocusHref } from "../setup-steps";
import type { BoardRow, CellState } from "../board";

const cells = (o: Partial<Record<keyof BoardRow["cells"], CellState>> = {}): BoardRow["cells"] => ({
  GOOGLE_GBP: "linked",
  GOOGLE_GSC: "linked",
  GOOGLE_GA: "linked",
  GOOGLE_ADS: "not_used",
  ...o,
});
const row = (id: string, over: Partial<BoardRow> = {}): BoardRow => ({
  reportReady: false,
  clientAccountId: id,
  businessName: `Client ${id}`,
  website: null,
  cells: cells(),
  setup: "full",
  searchClicks30d: null,
  nextReport: "2026-12-10",
  access: { done: 0, offered: 0, state: "no_link" },
  ...over,
});
const base = { agencyId: "a1", reportingLogins: [{ status: "CONNECTED" }], gbp: "connected" as const, rows: [row("c1")] };

describe("agencySetupSteps", () => {
  it("is all done when logins, links and report days are in place", () => {
    const steps = agencySetupSteps(base);
    expect(steps.map((s) => s.key)).toEqual(["logins", "link", "report_day"]);
    expect(steps.every((s) => s.done)).toBe(true);
  });

  it("step 1 asks for the Analytics and Search Console login and sends to the Accounts tab", () => {
    const [logins] = agencySetupSteps({ ...base, reportingLogins: [] });
    expect(logins.done).toBe(false);
    expect(logins.detail).toBe("Still needed: the Analytics and Search Console login.");
    expect(logins.action).toEqual({ label: "Go to accounts", href: "/admin/agencies/a1?view=accounts#connected-accounts" });
  });

  it("step 1 has no Accounts button for a read-only viewer (a MEMBER gets a 404 there)", () => {
    const [logins] = agencySetupSteps({ ...base, reportingLogins: [], canWrite: false });
    expect(logins.done).toBe(false);
    expect(logins.action).toBeNull();
    expect(agencySetupSteps({ ...base, reportingLogins: [], canWrite: true })[0].action?.label).toBe("Go to accounts");
  });

  it("step 1: a broken reporting login or no Business Profile login is still needed; the platform account counts", () => {
    const [a] = agencySetupSteps({ ...base, reportingLogins: [{ status: "BROKEN" }], gbp: "off" });
    expect(a.detail).toBe("Still needed: reconnect the Analytics and Search Console login and the Business Profile login.");
    expect(agencySetupSteps({ ...base, gbp: "platform" })[0].done).toBe(true);
  });

  it("step 2 lists what each client is missing, with a link to that account's picker", () => {
    const rows = [
      row("c1", { cells: cells({ GOOGLE_GSC: "not_linked", GOOGLE_GA: "not_linked" }), setup: "partial" }),
      row("c2", { cells: cells({ GOOGLE_GBP: "connect_login" }), setup: "partial" }),
      row("c3"),
    ];
    const link = agencySetupSteps({ ...base, rows })[1];
    expect(link.done).toBe(false);
    expect(link.detail).toBe("2 of 3 clients need accounts linked.");
    expect(link.items).toEqual([
      {
        text: "Client c1: Search Console and Analytics aren't linked",
        action: { label: "Link Search Console", href: "/admin/agencies/a1/clients/c1?focus=GOOGLE_GSC" },
      },
      {
        text: "Client c2: its Business Profile login isn't working",
        action: { label: "Link Business Profile", href: "/admin/agencies/a1/clients/c2?focus=GOOGLE_GBP" },
      },
    ]);
  });

  it("step 2 caps the list at 3 and, with no clients, offers Add clients", () => {
    const rows = ["a", "b", "c", "d"].map((id) => row(id, { cells: cells({ GOOGLE_GA: "not_linked" }), setup: "partial" }));
    expect(agencySetupSteps({ ...base, rows })[1].items).toHaveLength(3);
    const empty = agencySetupSteps({ ...base, rows: [] });
    expect(empty[1].done).toBe(false);
    expect(empty[1].action).toEqual({ label: "Add clients", href: "/admin/agencies/a1/add-clients" });
    expect(empty[2].done).toBe(false);
  });

  it("step 3 links each client without a report day to its report day field", () => {
    const steps = agencySetupSteps({ ...base, rows: [row("c1", { nextReport: null }), row("c2")] });
    expect(steps[2].done).toBe(false);
    expect(steps[2].items).toEqual([
      { text: "Client c1", action: { label: "Set report day", href: "/admin/agencies/a1/clients/c1?focus=report-day" } },
    ]);
  });

  it("ignores Ads when the client doesn't use it", () => {
    expect(agencySetupSteps({ ...base, rows: [row("c1", { cells: cells({ GOOGLE_ADS: "not_used" }) })] })[1].done).toBe(true);
    expect(clientFocusHref("a1", "c9", "GOOGLE_ADS")).toBe("/admin/agencies/a1/clients/c9?focus=GOOGLE_ADS");
  });
});
