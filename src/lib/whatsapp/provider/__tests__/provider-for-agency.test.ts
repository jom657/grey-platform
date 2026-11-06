/**
 * @jest-environment node
 */
jest.mock("@/lib/agencies/agency", () => ({ getAgencyForProject: jest.fn() }));
jest.mock("@/lib/agencies/connections", () => {
  class AgencyConnectionError extends Error {}
  return { AgencyConnectionError, getConnectionSecrets: jest.fn() };
});
jest.mock("../whapi", () => ({ createWhapiProvider: jest.fn() }));
jest.mock("../baileys", () => ({ baileysProvider: { name: "baileys" } }));

import { getAgencyForProject } from "@/lib/agencies/agency";
import { AgencyConnectionError, getConnectionSecrets } from "@/lib/agencies/connections";
import { HOUSE_AGENCY_ID } from "@/lib/agencies/constants";
import { createWhapiProvider } from "../whapi";
import {
  getProvider,
  getProviderForAgency,
  getProviderForProject,
  resetProviderCacheForTests,
} from "../index";

const agencyFor = getAgencyForProject as jest.Mock;
const secrets = getConnectionSecrets as jest.Mock;
const create = createWhapiProvider as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  resetProviderCacheForTests();
  process.env.WHATSAPP_PROVIDER = "whapi";
  create.mockImplementation(async (token?: string) => ({ token: token ?? "house" }));
});

it("the house agency uses the existing provider", async () => {
  agencyFor.mockResolvedValue({ id: HOUSE_AGENCY_ID, kind: "HOUSE" });
  expect(await getProviderForProject("p1")).toBe(await getProvider());
  expect(secrets).not.toHaveBeenCalled();
});

it("a white-label agency uses its own token", async () => {
  agencyFor.mockResolvedValue({ id: "a1", kind: "WHITE_LABEL" });
  secrets.mockResolvedValue({ token: "tok-a1" });
  await getProviderForProject("p1");
  expect(create).toHaveBeenCalledWith("tok-a1");
});

it("two agencies get separate providers", async () => {
  secrets.mockResolvedValueOnce({ token: "tok-a" }).mockResolvedValueOnce({ token: "tok-b" });
  const a = await getProviderForAgency("a");
  const b = await getProviderForAgency("b");
  expect(a).not.toBe(b);
});

it("the same token reuses its provider", async () => {
  secrets.mockResolvedValue({ token: "tok-a" });
  await getProviderForAgency("a");
  await getProviderForAgency("a");
  expect(create).toHaveBeenCalledTimes(1);
});

it("a replaced token isn't served from cache", async () => {
  secrets.mockResolvedValueOnce({ token: "old" }).mockResolvedValueOnce({ token: "new" });
  await getProviderForAgency("a");
  await getProviderForAgency("a");
  expect(create).toHaveBeenCalledWith("new");
});

it("a white-label agency with no connection throws and never uses the house provider", async () => {
  agencyFor.mockResolvedValue({ id: "a1", kind: "WHITE_LABEL" });
  secrets.mockRejectedValue(new AgencyConnectionError("WHATSAPP", "Kogan"));
  await expect(getProviderForProject("p1")).rejects.toBeInstanceOf(AgencyConnectionError);
  expect(create).not.toHaveBeenCalled();
});
