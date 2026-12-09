/**
 * @jest-environment node
 */
// Discord digest for platform problems (operator console Task 7).
// Prisma is an in-memory fake; notifyDiscord runs for real against a mocked fetch,
// so the OUTBOUND_MODE refusal is the real one.
type Row = {
  id: string;
  kind: string;
  agencyId: string | null;
  message: string;
  firstSeenAt: Date;
  lastSeenAt: Date;
  resolvedAt: Date | null;
  lastAlertedAt: Date | null;
};

const store: Row[] = [];
const prismaMock = {
  platformIssue: {
    findMany: jest.fn(async ({ where }: { where?: { resolvedAt?: null; kind?: { notIn: string[] } } } = {}) =>
      store.filter(
        (r) => (where?.resolvedAt === null ? r.resolvedAt === null : true) && !(where?.kind?.notIn ?? []).includes(r.kind),
      ),
    ),
    updateMany: jest.fn(async ({ where, data }: { where: { id: { in: string[] } }; data: { lastAlertedAt: Date } }) => {
      let count = 0;
      for (const r of store) {
        if (where.id.in.includes(r.id)) {
          r.lastAlertedAt = data.lastAlertedAt;
          count++;
        }
      }
      return { count };
    }),
  },
  agency: {
    findMany: jest.fn(async () => [
      { id: "agA", name: "Alpha Agency", brandName: "Alpha" },
      { id: "agB", name: "Magnet Marketing", brandName: "Magnet Marketing" },
    ]),
  },
};
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: prismaMock, prisma: prismaMock }));

import { sendHealthDigest } from "../alerts";

const NOW = new Date("2026-12-03T12:00:00.000Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

let n = 0;
function add(over: Partial<Row> = {}): Row {
  const r: Row = {
    id: `i${++n}`,
    kind: "LOGIN_BROKEN",
    agencyId: "agA",
    message: "Google login broken",
    firstSeenAt: hoursAgo(1),
    lastSeenAt: NOW,
    resolvedAt: null,
    lastAlertedAt: null,
    ...over,
  };
  store.push(r);
  return r;
}

const fetchMock = jest.fn(async () => ({ ok: true, status: 204 }) as Response);
const origEnv = process.env;

beforeEach(() => {
  store.length = 0;
  n = 0;
  fetchMock.mockClear();
  global.fetch = fetchMock as unknown as typeof fetch;
  process.env = {
    ...origEnv,
    OUTBOUND_MODE: "live",
    DISCORD_WEBHOOK_PLATFORM_HEALTH: "https://discord.com/api/webhooks/health",
  };
});
afterAll(() => {
  process.env = origEnv;
});

const body = () => JSON.parse((fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1].body);

describe("sendHealthDigest", () => {
  it("sends new issues once, and not again an hour later", async () => {
    add();
    add({ agencyId: "agB" });
    expect(await sendHealthDigest(NOW)).toEqual({ sent: true, count: 2 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(store.every((r) => r.lastAlertedAt?.getTime() === NOW.getTime())).toBe(true);

    const later = new Date(NOW.getTime() + 3_600_000);
    expect(await sendHealthDigest(later)).toEqual({ sent: false, count: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("resends an issue unresolved for more than 24 hours, once", async () => {
    add({ firstSeenAt: hoursAgo(30), lastAlertedAt: hoursAgo(25) });
    expect(await sendHealthDigest(NOW)).toEqual({ sent: true, count: 1 });
    expect(await sendHealthDigest(new Date(NOW.getTime() + 3_600_000))).toEqual({ sent: false, count: 0 });
  });

  it("does not resend when alerted under 24 hours ago", async () => {
    add({ firstSeenAt: hoursAgo(30), lastAlertedAt: hoursAgo(5) });
    expect(await sendHealthDigest(NOW)).toEqual({ sent: false, count: 0 });
  });

  it("never sends resolved issues", async () => {
    add({ resolvedAt: hoursAgo(1) });
    expect(await sendHealthDigest(NOW)).toEqual({ sent: false, count: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses under OUTBOUND_MODE=off and leaves lastAlertedAt unchanged", async () => {
    process.env.OUTBOUND_MODE = "off";
    const r = add();
    expect(await sendHealthDigest(NOW)).toEqual({ sent: false, count: 1 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(r.lastAlertedAt).toBeNull();
  });

  it("leaves lastAlertedAt unchanged when Discord rejects", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, text: async () => "x" } as unknown as Response);
    const r = add();
    expect((await sendHealthDigest(NOW)).sent).toBe(false);
    expect(r.lastAlertedAt).toBeNull();
  });

  it("never alerts setup still to finish (client email not set up)", async () => {
    const e = add({ kind: "CLIENT_EMAIL_OFF", message: "Client email is off: no reply-to" });
    expect(await sendHealthDigest(NOW)).toEqual({ sent: false, count: 0 });
    expect(prismaMock.platformIssue.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { resolvedAt: null, kind: { notIn: ["CLIENT_EMAIL_OFF"] } } }),
    );
    expect(e.lastAlertedAt).toBeNull();
  });

  it("groups by agency, caps at 25 lines with 'and N more'", async () => {
    for (let i = 0; i < 30; i++) add({ message: `Problem ${i}` });
    expect(await sendHealthDigest(NOW)).toEqual({ sent: true, count: 30 });
    const text: string = body().content;
    expect(text).toContain("Alpha Agency");
    expect(text).toContain("and 5 more");
    expect(text.split("\n").filter((l) => l.startsWith("- ")).length).toBe(25);
  });

  it("only says Magnet when it is an agency's name", async () => {
    add({ agencyId: "agA", message: "Google login broken" });
    add({ agencyId: null, message: "Grey account not connected" });
    await sendHealthDigest(NOW);
    expect(body().content).not.toMatch(/magnet/i);

    fetchMock.mockClear();
    add({ agencyId: "agB" });
    await sendHealthDigest(NOW);
    expect(body().content).toContain("Magnet Marketing");
    expect(body().content.replace(/Magnet Marketing/g, "")).not.toMatch(/magnet/i);
  });
});
