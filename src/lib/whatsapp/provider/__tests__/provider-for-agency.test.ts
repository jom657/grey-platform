/**
 * @jest-environment node
 */
// Every project's number is its own agency's Whapi connection, Magnet's
// included (Task B0). There is no house number from server settings.
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { project: { findUnique: jest.fn() } } }));
jest.mock("@/lib/agencies/connections", () => {
  class AgencyConnectionError extends Error {}
  return { AgencyConnectionError, getConnectionSecrets: jest.fn() };
});
jest.mock("../whapi", () => ({ createWhapiProvider: jest.fn() }));

import prisma from "@/lib/prisma";
import { AgencyConnectionError, getConnectionSecrets } from "@/lib/agencies/connections";
import { HOUSE_AGENCY_ID } from "@/lib/agencies/constants";
import { createWhapiProvider } from "../whapi";
import {
  getProvider,
  getProviderForAgency,
  getProviderForProject,
  resetProviderCacheForTests,
} from "../index";

const projectFind = prisma.project.findUnique as jest.Mock;
const secrets = getConnectionSecrets as jest.Mock;
const create = createWhapiProvider as jest.Mock;
const ENV = { ...process.env };

beforeEach(() => {
  jest.clearAllMocks();
  resetProviderCacheForTests();
  create.mockImplementation(async (token: string) => ({ token }));
});
afterAll(() => {
  process.env = ENV;
});

it("a Magnet project uses Magnet's own agency WhatsApp connection", async () => {
  projectFind.mockResolvedValue({ agencyId: HOUSE_AGENCY_ID });
  secrets.mockResolvedValue({ token: "tok-magnet", mode: "FULL" });
  expect(await getProviderForProject("p1")).toEqual({ token: "tok-magnet" });
  expect(secrets).toHaveBeenCalledWith(HOUSE_AGENCY_ID, "WHATSAPP");
});

it("project-less team work (getProvider) uses the house agency's connection, never env settings", async () => {
  process.env.WHAPI_API_TOKEN = "env-token-must-not-be-used";
  process.env.WHATSAPP_PROVIDER = "whapi";
  secrets.mockResolvedValue({ token: "tok-magnet" });
  expect(await getProvider()).toEqual({ token: "tok-magnet" });
  expect(create).toHaveBeenCalledWith("tok-magnet");
  expect(create).not.toHaveBeenCalledWith("env-token-must-not-be-used");
});

it("another agency's project uses its own token, never Magnet's (cross-agency)", async () => {
  projectFind.mockResolvedValue({ agencyId: "a1" });
  secrets.mockImplementation(async (agencyId: string) => ({ token: `tok-${agencyId}` }));
  await getProviderForProject("p1");
  expect(create).toHaveBeenCalledWith("tok-a1");
  expect(secrets).not.toHaveBeenCalledWith(HOUSE_AGENCY_ID, "WHATSAPP");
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

it("no connection (Magnet or another agency) throws and no number is used", async () => {
  projectFind.mockResolvedValue({ agencyId: HOUSE_AGENCY_ID });
  secrets.mockRejectedValue(new AgencyConnectionError("WHATSAPP", null));
  await expect(getProviderForProject("p1")).rejects.toBeInstanceOf(AgencyConnectionError);
  await expect(getProvider()).rejects.toBeInstanceOf(AgencyConnectionError);
  expect(create).not.toHaveBeenCalled();
});
