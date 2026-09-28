import { clientCollectionName, vaultWebUrl, isVaultConfigured } from "@/lib/vault/config";
import { createLogin, revealClientPassword, listAgencyItems, syncVault, VaultBridgeError } from "@/lib/vault/bridge";

const env = process.env;
beforeEach(() => {
  process.env = {
    ...env,
    VAULT_BRIDGE_URL: "https://bridge.test",
    VAULT_BRIDGE_TOKEN: "ct",
    VAULT_BRIDGE_AGENCY_TOKEN: "at",
    VAULTWARDEN_WEB_URL: "https://vw.test",
  };
});
afterEach(() => {
  process.env = env;
  jest.restoreAllMocks();
});

it("names client collections safely", () => {
  expect(clientCollectionName("  Rise Up / Garage\tDoors ")).toBe("Clients/Rise Up - Garage Doors");
  expect(clientCollectionName("   ")).toBe("Clients/Unnamed client");
});

it("builds web vault links", () => {
  expect(vaultWebUrl("abc")).toBe("https://vw.test/#/vault?itemId=abc");
  delete process.env.VAULTWARDEN_WEB_URL;
  expect(vaultWebUrl("abc")).toBeNull();
});

it("is configured only with url + client token", () => {
  expect(isVaultConfigured()).toBe(true);
  delete process.env.VAULT_BRIDGE_TOKEN;
  expect(isVaultConfigured()).toBe(false);
});

it("posts logins with the client token", async () => {
  const f = jest
    .spyOn(global, "fetch")
    .mockResolvedValue(new Response(JSON.stringify({ itemId: "i1", collectionId: "c1", duplicate: false }), { status: 200 }));
  const out = await createLogin({ collectionName: "Clients/X", name: "GoDaddy", password: "p" }, "return");
  expect(out.itemId).toBe("i1");
  const [url, init] = f.mock.calls[0] as [string, RequestInit];
  expect(url).toBe("https://bridge.test/logins");
  expect((init.headers as Record<string, string>).Authorization).toBe("Bearer ct");
  expect(JSON.parse(init.body as string)).toEqual({ collectionName: "Clients/X", name: "GoDaddy", password: "p", onDuplicate: "return" });
});

it("uses the agency token for agency routes", async () => {
  const f = jest.spyOn(global, "fetch").mockResolvedValue(new Response(JSON.stringify({ items: [] }), { status: 200 }));
  await listAgencyItems();
  expect((f.mock.calls[0][1]!.headers as Record<string, string>).Authorization).toBe("Bearer at");
});

it("maps bridge errors", async () => {
  jest
    .spyOn(global, "fetch")
    .mockImplementation(async () => new Response(JSON.stringify({ error: "not in collection", code: "FORBIDDEN" }), { status: 403 }));
  await expect(revealClientPassword("i", "Clients/X")).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
  await expect(revealClientPassword("i", "Clients/X")).rejects.toBeInstanceOf(VaultBridgeError);
});

it("refuses to call when not configured", async () => {
  delete process.env.VAULT_BRIDGE_URL;
  await expect(revealClientPassword("i", "Clients/X")).rejects.toMatchObject({ status: 503, code: "NOT_CONFIGURED" });
});

it("asks the bridge to sync with the chosen token", async () => {
  const f = jest.spyOn(global, "fetch").mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
  await syncVault("agency");
  const [url, init] = f.mock.calls[0] as [string, RequestInit];
  expect(url).toBe("https://bridge.test/sync");
  expect(init.method).toBe("POST");
  expect((init.headers as Record<string, string>).Authorization).toBe("Bearer at");
});
