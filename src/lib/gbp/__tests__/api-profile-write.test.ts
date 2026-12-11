/**
 * @jest-environment node
 */
// The Business Profile write and status helpers (W3 Task 13). fetch and the client login are mocked;
// outbound.ts is real, so OUTBOUND_MODE decides.
jest.mock("@/lib/agencies/google", () => ({ getAgencyGoogleToken: jest.fn(), dropAgencyGoogleToken: jest.fn() }));
jest.mock("@/lib/platform/data-source-ids", () => ({ ownerOfExternalId: jest.fn(async () => null) }));
jest.mock("@/lib/platform/client-login", () => ({
  resolveClientLogin: jest.fn(async () => ({ token: "tok", credentialKey: "AGENCY:x" })),
  forgetClientLogin: jest.fn(async () => {}),
  accessTokenOf: (l: { token: string }) => l.token,
}));

import { resolveClientLogin } from "@/lib/platform/client-login";
import * as outbound from "@/lib/platform/outbound";
import { OutboundBlockedError } from "@/lib/platform/outbound";
import {
  categoryServiceTypes,
  findCategories,
  getLocationGoogleUpdated,
  getVoiceOfMerchantState,
  updateLocationProfile,
} from "../api";
import { GbpHttpError, gbpErrorReason, gbpErrorStatus } from "../errors";

const LOC = "accounts/9/locations/123";
const fetchMock = jest.fn();
const fetchJson = (json: unknown) => fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => json, text: async () => "" });
const ENV = { ...process.env };

beforeEach(() => {
  jest.clearAllMocks();
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
  process.env.OUTBOUND_MODE = "live";
  delete process.env.OUTBOUND_TEST_ALLOWLIST;
});
afterAll(() => {
  process.env = ENV;
});

describe("updateLocationProfile", () => {
  it("OUTBOUND_MODE=off refuses before any fetch", async () => {
    process.env.OUTBOUND_MODE = "off";
    await expect(
      updateLocationProfile(LOC, { profile: { description: "x" } }, ["profile.description"], { clientAccountId: "cA" }),
    ).rejects.toBeInstanceOf(OutboundBlockedError);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(resolveClientLogin).not.toHaveBeenCalled();
  });

  it("test mode passes only an allowlisted location", async () => {
    process.env.OUTBOUND_MODE = "test";
    process.env.OUTBOUND_TEST_ALLOWLIST = LOC;
    fetchJson({});
    await updateLocationProfile(LOC, { profile: { description: "x" } }, ["profile.description"], { clientAccountId: "cA" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await expect(
      updateLocationProfile("accounts/9/locations/456", { profile: { description: "x" } }, ["profile.description"], { clientAccountId: "cA" }),
    ).rejects.toBeInstanceOf(OutboundBlockedError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("patch sends the mask and the body to locations/{id} with the client's login", async () => {
    fetchJson({});
    const body = { profile: { description: "New" }, serviceItems: [{ structuredServiceItem: { serviceTypeId: "t1" } }] };
    await updateLocationProfile(LOC, body, ["profile.description", "serviceItems"], { clientAccountId: "cA" });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://mybusinessbusinessinformation.googleapis.com/v1/locations/123?updateMask=profile.description,serviceItems");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(String(init.body))).toEqual(body);
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    expect(resolveClientLogin).toHaveBeenCalledWith("cA", "GOOGLE_GBP");
  });

  it("validateOnly adds the flag", async () => {
    fetchJson({});
    await updateLocationProfile(LOC, { profile: { description: "x" } }, ["profile.description"], { clientAccountId: "cA", validateOnly: true });
    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://mybusinessbusinessinformation.googleapis.com/v1/locations/123?updateMask=profile.description&validateOnly=true",
    );
  });

  it("empty mask throws without a call", async () => {
    await expect(updateLocationProfile(LOC, {}, [], { clientAccountId: "cA" })).rejects.toThrow(/empty update mask/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a refusal carries the status and Google's full error body", async () => {
    const google = JSON.stringify({
      error: { code: 400, message: "Request contains an invalid argument. " + "x".repeat(300), status: "INVALID_ARGUMENT" },
    });
    fetchMock.mockResolvedValue({ ok: false, status: 400, json: async () => ({}), text: async () => google });
    const e = await updateLocationProfile(LOC, { profile: { description: "x" } }, ["profile.description"], { clientAccountId: "cA" }).catch(
      (x: unknown) => x,
    );
    expect(e).toBeInstanceOf(GbpHttpError);
    expect((e as GbpHttpError).body).toBe(google);
    expect((e as Error).message.length).toBeLessThan(260);
    expect(gbpErrorStatus(e)).toBe(400);
    expect(gbpErrorReason(e)).toMatch(/^INVALID_ARGUMENT: Request contains an invalid argument\./);
    expect((gbpErrorReason(e) ?? "").length).toBeLessThanOrEqual(200);
    expect(gbpErrorStatus(new Error("other"))).toBeNull();
    expect(gbpErrorReason(new Error("other"))).toBeNull();
  });
});

describe("reads", () => {
  it("getGoogleUpdated, voice of merchant and category search are reads", async () => {
    const guard = jest.spyOn(outbound, "assertOutboundAllowed");
    process.env.OUTBOUND_MODE = "off";

    fetchJson({ pendingMask: "profile,serviceItems", diffMask: "", hasGoogleUpdated: true });
    expect(await getLocationGoogleUpdated("cA", "123", ["profile.description", "serviceItems"])).toEqual({
      pendingMask: ["profile", "serviceItems"],
      diffMask: [],
      hasGoogleUpdated: true,
    });
    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://mybusinessbusinessinformation.googleapis.com/v1/locations/123:getGoogleUpdated?readMask=profile.description,serviceItems",
    );

    fetchJson({ hasVoiceOfMerchant: false, verify: { hasPendingVerification: false } });
    expect(await getVoiceOfMerchantState("cA", "123")).toEqual({ hasVoiceOfMerchant: false, verifyPending: true });
    expect(fetchMock.mock.calls[1][0]).toBe("https://mybusinessverifications.googleapis.com/v1/locations/123/VoiceOfMerchantState");
    fetchJson({ hasVoiceOfMerchant: true });
    expect(await getVoiceOfMerchantState("cA", "123")).toEqual({ hasVoiceOfMerchant: true, verifyPending: false });

    fetchJson({ categories: [{ name: "categories/gcid:roofing_contractor", displayName: "Roofing contractor" }, { name: "" }] });
    expect(await findCategories("cA", "Roofing & more", "US", "en")).toEqual([{ id: "categories/gcid:roofing_contractor", name: "Roofing contractor" }]);
    expect(fetchMock.mock.calls[3][0]).toBe(
      "https://mybusinessbusinessinformation.googleapis.com/v1/categories?filter=displayName%3DRoofing%20%26%20more&regionCode=US&languageCode=en&view=BASIC&pageSize=10",
    );

    expect(guard).not.toHaveBeenCalled();
    expect(resolveClientLogin).toHaveBeenCalledWith("cA", "GOOGLE_GBP");
    guard.mockRestore();
  });

  it("category service types fall back to US and en and skip the call with no ids", async () => {
    fetchJson({
      categories: [{ name: "categories/gcid:roofing_contractor", displayName: "Roofing contractor", serviceTypes: [{ serviceTypeId: "t1", displayName: "Roof repair" }] }],
    });
    const r = await categoryServiceTypes("cA", ["categories/gcid:roofing_contractor"], null, null);
    expect(r.serviceTypes).toEqual([{ categoryId: "categories/gcid:roofing_contractor", serviceTypeId: "t1", name: "Roof repair" }]);
    expect(r.serviceTypeNames).toEqual({ t1: "Roof repair" });
    expect(fetchMock.mock.calls[0][0]).toContain("regionCode=US&languageCode=en");
    fetchMock.mockClear();
    expect((await categoryServiceTypes("cA", [], "CA", "fr")).serviceTypes).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
