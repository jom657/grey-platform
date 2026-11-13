/**
 * @jest-environment node
 */
import { CallrailApiError, getCall, listAccounts, listCompanies, listRecentCalls } from "../client";

const fetchMock = jest.fn();

function respond(body: unknown, status = 200) {
  fetchMock.mockResolvedValueOnce({ ok: status < 400, status, json: async () => body });
}

const CALL = {
  id: "CAL1",
  company_id: "COM1",
  direction: "inbound",
  answered: true,
  voicemail: false,
  start_time: "2026-11-10T14:05:00-05:00",
};

beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
});

it("sends the key in CallRail's header format", async () => {
  respond({ accounts: [] });
  await listAccounts("k");
  expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Token token="k"');
});

it("throws CallrailApiError without putting the key in the message", async () => {
  respond({}, 401);
  const err = await listAccounts("secret-key").catch((e) => e);
  expect(err).toBeInstanceOf(CallrailApiError);
  expect(err.status).toBe(401);
  expect(err.message).not.toContain("secret-key");
});

it("lists companies across pages", async () => {
  respond({ companies: [{ id: "COM1", name: "A" }], total_pages: 2 });
  respond({ companies: [{ id: "COM2", name: "B" }], total_pages: 2 });
  const companies = await listCompanies("k", "ACC");
  expect(companies.map((c) => c.id)).toEqual(["COM1", "COM2"]);
  expect(fetchMock.mock.calls[0][0]).toContain("/a/ACC/companies.json");
  expect(fetchMock.mock.calls[1][0]).toContain("page=2");
});

it("gets one call with the extra fields", async () => {
  respond(CALL);
  const call = await getCall("k", "ACC", "CAL1");
  expect(call.companyId).toBe("COM1");
  const url = fetchMock.mock.calls[0][0] as string;
  expect(url).toContain("/a/ACC/calls/CAL1.json");
  expect(url).toContain("company_id");
  expect(url).toContain("source");
});

it("lists recent calls for one company since a time", async () => {
  respond({ calls: [CALL], total_pages: 1 });
  const since = new Date("2026-11-10T10:00:00Z");
  const calls = await listRecentCalls("k", "ACC", "COM1", since);
  expect(calls).toHaveLength(1);
  const url = new URL(fetchMock.mock.calls[0][0] as string);
  expect(url.searchParams.get("company_id")).toBe("COM1");
  expect(url.searchParams.get("start_date")).toBe("2026-11-10T10:00:00.000Z");
});

it("skips a malformed call in a list instead of losing the rest", async () => {
  respond({ calls: [{ id: "bad" }, CALL], total_pages: 1 });
  expect(await listRecentCalls("k", "ACC", "COM1", new Date())).toHaveLength(1);
});
