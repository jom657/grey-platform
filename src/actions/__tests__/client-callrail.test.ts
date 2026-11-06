/**
 * @jest-environment node
 */
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn() },
    clientAccount: { findUnique: jest.fn(), update: jest.fn() },
  },
}));
jest.mock("@/lib/agencies/connections", () => ({ getConnectionSecrets: jest.fn(async () => ({ apiKey: "k" })) }));
jest.mock("@/lib/callrail/client", () => ({
  listAccounts: jest.fn(async () => [{ id: "A", name: "Acc" }]),
  listCompanies: jest.fn(async () => [{ id: "COM1", name: "Co" }]),
}));

import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { listCallrailCompanies, setClientCallrail } from "@/actions/client-callrail";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;

function client(over: Record<string, unknown> = {}) {
  db.clientAccount.findUnique.mockResolvedValue({
    callrailCompanyId: null,
    callrailLeadsEnabledAt: null,
    agency: { id: "a1", kind: "WHITE_LABEL" },
    project: { whatsappGroup: { id: "g1" } },
    ...over,
  });
}

const INPUT = { accountId: "A", companyId: "COM1", leadsEnabled: true };

beforeEach(() => {
  jest.clearAllMocks();
  (auth as jest.Mock).mockResolvedValue({ user: { id: "u" } });
  db.user.findUnique.mockResolvedValue({ role: "ADMIN" });
  client();
});

it("rejects a MEMBER", async () => {
  db.user.findUnique.mockResolvedValue({ role: "MEMBER" });
  await expect(setClientCallrail("c1", INPUT)).rejects.toThrow("Forbidden");
});

it("turning leads on stamps callrailLeadsEnabledAt", async () => {
  await setClientCallrail("c1", INPUT);
  expect(db.clientAccount.update.mock.calls[0][0].data.callrailLeadsEnabledAt).toBeInstanceOf(Date);
});

it("saving again while on keeps the original time, so old calls stay excluded", async () => {
  const at = new Date("2026-01-01");
  client({ callrailCompanyId: "COM1", callrailLeadsEnabledAt: at });
  await setClientCallrail("c1", INPUT);
  expect(db.clientAccount.update.mock.calls[0][0].data.callrailLeadsEnabledAt).toBe(at);
});

it("changing company restamps, so the new company's history isn't sent", async () => {
  const at = new Date("2026-01-01");
  client({ callrailCompanyId: "OLD", callrailLeadsEnabledAt: at });
  await setClientCallrail("c1", INPUT);
  expect(db.clientAccount.update.mock.calls[0][0].data.callrailLeadsEnabledAt).not.toBe(at);
});

it("turning leads off clears it", async () => {
  await setClientCallrail("c1", { ...INPUT, leadsEnabled: false });
  expect(db.clientAccount.update.mock.calls[0][0].data.callrailLeadsEnabledAt).toBeNull();
});

it("can't turn leads on without a company", async () => {
  expect(await setClientCallrail("c1", { accountId: null, companyId: null, leadsEnabled: true })).toMatchObject({ ok: false });
  expect(db.clientAccount.update).not.toHaveBeenCalled();
});

it("refuses a house client", async () => {
  client({ agency: { id: "h", kind: "HOUSE" } });
  expect(await setClientCallrail("c1", INPUT)).toMatchObject({ ok: false });
});

it("refuses a company already linked to another client", async () => {
  db.clientAccount.update.mockRejectedValueOnce(Object.assign(new Error("x"), { code: "P2002" }));
  expect(await setClientCallrail("c1", INPUT)).toEqual({
    ok: false,
    error: "That CallRail company is already linked to another client",
  });
});

it("warns when no WhatsApp group is linked", async () => {
  client({ project: { whatsappGroup: null } });
  expect(await setClientCallrail("c1", INPUT)).toEqual({ ok: true, noGroup: true });
});

it("lists companies across the agency's accounts", async () => {
  expect(await listCallrailCompanies("c1")).toEqual([
    { accountId: "A", companyId: "COM1", name: "Co", accountName: "Acc" },
  ]);
});
