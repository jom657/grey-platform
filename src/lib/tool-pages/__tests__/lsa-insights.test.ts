import { fakeLsaDb, type LsaTables } from "./fake-lsa-db";

let db: ReturnType<typeof fakeLsaDb>;
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  get default() {
    return db.root;
  },
}));

import { loadLsaInsights, median } from "../lsa-insights";

const now = new Date("2026-12-30T18:00:00Z");
const ago = (days: number, minutes = 0) => new Date(now.getTime() - days * 86_400_000 + minutes * 60_000);
const lead = (id: string, over: Record<string, unknown>) => ({
  id, lsaCustomerId: "111", leadType: "MESSAGE", status: "NEW", contactName: null, serviceId: null, leadCreatedAt: ago(1), lastInboundAt: ago(1), ...over,
});
const base = (over: Partial<LsaTables> = {}): LsaTables => ({
  agency: [], clientAccount: [], ids: [], portalRunNow: [], lsaMessage: [], lsaLead: [],
  lsaAutomationConfig: [{ lsaCustomerId: "111", initialTemplate: "Hi", afterHoursTemplate: " ", noPhoneTemplate: "Your number?", followups: [{ delayMinutes: 60, template: "Still need help?" }, { bad: 1 }], timezone: "America/New_York" }],
  ...over,
});
const ready = new Map([["111", { login: true, link: null }]]);
const load = (t: LsaTables, ids = ["111"]) => {
  db = fakeLsaDb(t);
  return loadLsaInsights(ids, ready, now);
};

it("counts each lead once on its own day, by kind, for the last 30 days", async () => {
  const r = await load(base({
    lsaLead: [
      lead("a", {}),
      lead("b", { leadType: "PHONE_CALL" }),
      lead("c", { leadType: "BOOKING", leadCreatedAt: ago(29.9) }),
      lead("old", { leadCreatedAt: ago(31) }),
      lead("theirs", { lsaCustomerId: "999" }),
    ],
  }));
  expect(r.days).toHaveLength(30);
  expect(r.days.at(-1)!.day).toBe("2026-12-30");
  expect(r.days.find((d) => d.day === "2026-12-29")).toEqual({ day: "2026-12-29", message: 1, call: 1, other: 0 });
  expect(r.days[0].other).toBe(1);
  expect(r.days.reduce((n, d) => n + d.message + d.call + d.other, 0)).toBe(3);
  expect(r.byAccount["111"].leads).toBe(3);
  expect(JSON.stringify(r)).not.toContain("theirs");
});

it("waiting: only recent open message leads whose newest message is the customer's", async () => {
  const out = (leadId: string, at: Date) => ({ id: `m-${leadId}`, leadId, direction: "OUTBOUND", source: "AUTO_REPLY", body: "x", sentAt: at });
  const r = await load(base({
    lsaLead: [
      lead("never", {}),
      lead("answered", {}),
      lead("wroteAgain", { status: "RESPONDED", lastInboundAt: ago(0.5) }),
      lead("booked", { status: "BOOKED" }),
      lead("call", { leadType: "PHONE_CALL" }),
      lead("tooOld", { leadCreatedAt: ago(9), lastInboundAt: ago(9) }),
      lead("notRead", { lastInboundAt: null }),
    ],
    lsaMessage: [out("answered", ago(1, 4)), out("wroteAgain", ago(1, 10))],
  }));
  const i = r.byAccount["111"];
  expect(i.waiting).toBe(2);
  expect(i.recent.filter((l) => l.waiting).map((l) => l.id).sort()).toEqual(["never", "wroteAgain"]);
  expect(i.replyMinutes).toBe(7);
});

it("the reply flow drops blank templates and broken follow-ups; no settings means no flow", async () => {
  const r = await load(base(), ["111", "222"]);
  expect(r.byAccount["111"].flow).toEqual({ initial: "Hi", afterHours: null, noPhone: "Your number?", followups: [{ delayMinutes: 60, template: "Still need help?" }] });
  expect(r.byAccount["111"].setup).toEqual({ login: true, link: null, settings: true });
  expect(r.byAccount["222"]).toMatchObject({ flow: null, replyMinutes: null, leads: 0, setup: { login: false, link: null, settings: false } });
});

it("a time zone typed wrong in the settings doesn't break the page", async () => {
  const t = base({ lsaLead: [lead("a", {})] });
  t.lsaAutomationConfig[0].timezone = "Nowhere/Place";
  expect((await load(t)).byAccount["111"].leads).toBe(1);
});

it("median", () => {
  expect(median([])).toBeNull();
  expect(median([9, 1, 5])).toBe(5);
  expect(median([1, 3])).toBe(2);
});
