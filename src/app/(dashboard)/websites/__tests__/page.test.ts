/**
 * @jest-environment node
 */
// The two Websites pages are the wall: anyone websiteUser() doesn't know gets "not found" before a page
// reads its address, the agency picked or a build.
import type { ReactElement } from "react";

jest.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
const websiteUser = jest.fn<Promise<unknown>, []>();
jest.mock("@/lib/websites/access", () => ({ websiteUser: () => websiteUser() }));
const loadBuilds = jest.fn<Promise<unknown[]>, [unknown]>(async () => []);
const loadBuildView = jest.fn<Promise<unknown>, [string]>();
const findClients = jest.fn<Promise<unknown[]>, [unknown]>(async () => []);
jest.mock("@/lib/websites/read", () => ({
  loadBuilds: (f: unknown) => loadBuilds(f),
  loadBuildView: (id: string) => loadBuildView(id),
  findClients: (f: unknown) => findClients(f),
}));
const getAgencyScope = jest.fn<Promise<string | null>, []>();
jest.mock("@/lib/agencies/scope", () => ({ getAgencyScope: () => getAgencyScope() }));
jest.mock("@/components/websites/WebsitesList", () => ({ WebsitesList: () => null }));
jest.mock("@/components/websites/BuildChat", () => ({ BuildChat: () => null }));

import WebsitesPage from "../page";
import BuildPage from "../[buildId]/page";

/** A promise that notes when a page reads it. */
function watched<T>(value: T) {
  const read = jest.fn();
  const promise = { then: (ok: (v: T) => unknown, no?: (e: unknown) => unknown) => (read(), Promise.resolve(value).then(ok, no)) };
  return { read, promise: promise as unknown as Promise<T> };
}
const list = async (sp: Record<string, string | string[]> = {}) =>
  ((await WebsitesPage({ searchParams: Promise.resolve(sp) })) as ReactElement<Record<string, unknown>>).props;
const build = (buildId: string) => BuildPage({ params: Promise.resolve({ buildId }) });

beforeEach(() => {
  jest.clearAllMocks();
  websiteUser.mockResolvedValue({ userId: "u1", name: "Ana", role: "MEMBER" });
  getAgencyScope.mockResolvedValue(null);
});

describe("anyone who isn't our team", () => {
  beforeEach(() => websiteUser.mockResolvedValue(null));

  it("gets not found on the list, and nothing is read", async () => {
    const sp = watched({ client: "c1" });
    await expect(WebsitesPage({ searchParams: sp.promise })).rejects.toThrow("NOT_FOUND");
    expect(sp.read).not.toHaveBeenCalled();
    for (const read of [getAgencyScope, loadBuilds, findClients]) expect(read).not.toHaveBeenCalled();
  });

  it("gets not found on a build, and nothing is read", async () => {
    const params = watched({ buildId: "b1" });
    await expect(BuildPage({ params: params.promise })).rejects.toThrow("NOT_FOUND");
    expect(params.read).not.toHaveBeenCalled();
    expect(loadBuildView).not.toHaveBeenCalled();
  });
});

describe("the list", () => {
  it("shows every agency's builds while none is picked", async () => {
    loadBuilds.mockResolvedValue([{ id: "b1" }]);
    expect(await list()).toMatchObject({ builds: [{ id: "b1" }], agencyId: null, linkedClient: null });
    expect(loadBuilds).toHaveBeenCalledWith({ agencyId: undefined });
    expect(findClients).not.toHaveBeenCalled();
  });

  it("follows the agency picked in the sidebar", async () => {
    getAgencyScope.mockResolvedValue("a1");
    expect(await list()).toMatchObject({ agencyId: "a1" });
    expect(loadBuilds).toHaveBeenCalledWith({ agencyId: "a1" });
  });

  it("looks up the client in the address, and gives none when it can't have a build", async () => {
    const ace = { id: "c1", name: "Ace", agencyName: "North Star" };
    findClients.mockResolvedValueOnce([ace]);
    expect((await list({ client: "c1" })).linkedClient).toEqual(ace);
    expect(findClients).toHaveBeenCalledWith({ query: "", clientAccountId: "c1" });
    expect((await list({ client: "gone" })).linkedClient).toBeNull();
  });

  it("doesn't look up a client id that can't be one", async () => {
    for (const client of ["", "x".repeat(65), ["c1", "c2"]]) expect((await list({ client })).linkedClient).toBeNull();
    expect(findClients).not.toHaveBeenCalled();
  });
});

describe("a build", () => {
  it("opens with what loadBuildView gives", async () => {
    const view = { id: "b1", clientName: "Ace" };
    loadBuildView.mockResolvedValue(view);
    expect(((await build("b1")) as ReactElement<Record<string, unknown>>).props).toMatchObject({ initial: view });
  });

  it("is not found when it doesn't exist or its id can't be one", async () => {
    loadBuildView.mockResolvedValue(null);
    await expect(build("nope")).rejects.toThrow("NOT_FOUND");
    loadBuildView.mockClear();
    await expect(build("x".repeat(65))).rejects.toThrow("NOT_FOUND");
    expect(loadBuildView).not.toHaveBeenCalled();
  });
});
