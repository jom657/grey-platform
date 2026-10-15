jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findUnique: jest.fn() },
    photoCandidate: { findMany: jest.fn() },
    photoAutomationConfig: { update: jest.fn() },
  },
}));
jest.mock("@/lib/google-drive", () => ({
  isDriveConfigured: () => true,
  extractFolderIdFromUrl: (u: string) => u.split("/").pop(),
}));
jest.mock("@/lib/gbp/linkage", () => ({ getClientGbpLocationNames: jest.fn().mockResolvedValue(["accounts/1/locations/2"]) }));
jest.mock("@/lib/photos/config", () => ({
  ...jest.requireActual("@/lib/photos/config"),
  getOrCreatePhotoConfig: jest.fn(),
  geocodeCity: jest.fn(),
}));
jest.mock("@/lib/clients/service-list", () => ({
  ...jest.requireActual("@/lib/clients/service-list"),
  servicesFromOnboarding: jest.fn().mockResolvedValue([]),
  saveServiceList: jest.fn(async (_id: string, list: string[]) => list),
}));
jest.mock("@/lib/photos/drive", () => ({
  findChildFolder: jest.fn().mockResolvedValue("projPhotos"),
  ensureChildFolder: jest.fn().mockResolvedValue("opt"),
  listImagesRecursive: jest.fn(),
}));

import prisma from "@/lib/prisma";
import { geocodeCity, getOrCreatePhotoConfig } from "@/lib/photos/config";
import { listImagesRecursive } from "@/lib/photos/drive";
import { buildRunContext, NO_SERVICES_BLOCK, pickDefaultCity } from "@/lib/photos/context";
import { saveServiceList, servicesFromOnboarding } from "@/lib/clients/service-list";

const brain = (serviceList: string[]) => ({ version: 1, core: {}, extended: {}, serviceList });

const db = prisma as unknown as {
  clientAccount: { findUnique: jest.Mock };
  photoCandidate: { findMany: jest.Mock };
  photoAutomationConfig: { update: jest.Mock };
};
const cfg = {
  id: "c",
  maxPerRun: 5,
  autoPublish: false,
  photosFolderId: null,
  optimizedFolderId: null,
  geoPoints: [{ city: "Plano", state: "TX", lat: 1, lng: 2 }],
};

beforeEach(() => {
  jest.clearAllMocks();
  (getOrCreatePhotoConfig as jest.Mock).mockResolvedValue(cfg);
  db.clientAccount.findUnique.mockResolvedValue({
    businessName: "Rise Up Garage Doors",
    brain: brain(["Garage Door Installation", "Spring Replacement"]),
    aiContext: "ctx",
    clientDrive: null,
    project: { id: "p1", googleDriveFolderId: "root" },
  });
});

it("returns new candidates, keeps held ones with their score, drops processed", async () => {
  (listImagesRecursive as jest.Mock).mockResolvedValue([
    { id: "a", name: "a.jpg", mimeType: "image/jpeg", createdTime: "2026-09-02", folderPath: "Plano jobs" },
    { id: "b", name: "b.jpg", mimeType: "image/jpeg", createdTime: "2026-09-01", folderPath: "" },
    { id: "c", name: "c.jpg", mimeType: "image/jpeg", createdTime: "2026-09-03", folderPath: "" },
  ]);
  db.photoCandidate.findMany.mockResolvedValue([
    { sourceFileId: "b", status: "HELD", score: 7, runsHeld: 1 },
    { sourceFileId: "c", status: "PUBLISHED", score: 9, runsHeld: 0 },
  ]);
  const ctx = await buildRunContext("cla_1");
  expect(ctx.blocked).toBeNull();
  expect(ctx.clientSlug).toBe("rise-up-garage-doors");
  expect(ctx.services).toEqual(["Garage Door Installation", "Spring Replacement"]);
  expect(ctx.candidates.map((c) => c.sourceFileId)).toEqual(["b", "a"]); // oldest first
  expect(ctx.candidates[0].held).toEqual({ score: 7, runsHeld: 1 });
  expect(db.photoAutomationConfig.update).toHaveBeenCalledWith(
    expect.objectContaining({ data: expect.objectContaining({ optimizedFolderId: "opt", photosFolderId: "projPhotos" }) })
  );
});

it("blocks when there are no locations and no service area", async () => {
  (getOrCreatePhotoConfig as jest.Mock).mockResolvedValue({ ...cfg, geoPoints: [] });
  const ctx = await buildRunContext("cla_1");
  expect(ctx.blocked).toMatch(/locations/i);
  expect(geocodeCity).not.toHaveBeenCalled();
  expect(listImagesRecursive).not.toHaveBeenCalled();
});

it("fills locations from the service area and saves them to Photo settings", async () => {
  (getOrCreatePhotoConfig as jest.Mock).mockResolvedValue({ ...cfg, geoPoints: [] });
  db.clientAccount.findUnique.mockResolvedValue({
    businessName: "Rise Up Garage Doors",
    brain: brain(["Garage Door Installation"]),
    aiContext: "ctx",
    serviceArea: "Plano",
    address: "1 Main St, Plano, TX 75024",
    clientDrive: null,
    project: { id: "p1", googleDriveFolderId: "root" },
  });
  (geocodeCity as jest.Mock).mockResolvedValue({ lat: 33, lng: -96.7 });
  (listImagesRecursive as jest.Mock).mockResolvedValue([]);
  db.photoCandidate.findMany.mockResolvedValue([]);
  const ctx = await buildRunContext("cla_1");
  expect(ctx.blocked).toBeNull();
  expect(ctx.geoPoints).toEqual([{ city: "Plano", state: "TX", lat: 33, lng: -96.7 }]);
  expect(ctx.locationsNote).toMatch(/service area/);
  expect(db.photoAutomationConfig.update).toHaveBeenCalledWith({
    where: { id: "c" },
    data: { geoPoints: [{ city: "Plano", state: "TX", lat: 33, lng: -96.7 }] },
  });
});

it("blocks with the service area quoted when no city in it can be used", async () => {
  (getOrCreatePhotoConfig as jest.Mock).mockResolvedValue({ ...cfg, geoPoints: [] });
  db.clientAccount.findUnique.mockResolvedValue({
    businessName: "X",
    brain: brain(["Roof Repair"]),
    aiContext: "ctx",
    serviceArea: "Springfield metro",
    address: null,
    clientDrive: null,
    project: { id: "p1", googleDriveFolderId: "root" },
  });
  const ctx = await buildRunContext("cla_1");
  expect(ctx.blocked).toMatch(/Springfield metro/);
  expect(db.photoAutomationConfig.update).not.toHaveBeenCalled();
});

it("never uses the agency packages: no list and no onboarding services blocks the run", async () => {
  db.clientAccount.findUnique.mockResolvedValue({
    businessName: "X",
    services: "Omni channel seo",
    brain: brain([]),
    aiContext: "ctx",
    clientDrive: null,
    project: { id: "p1", googleDriveFolderId: "root" },
  });
  const ctx = await buildRunContext("cla_1");
  expect(ctx.blocked).toBe(NO_SERVICES_BLOCK);
  expect(servicesFromOnboarding).toHaveBeenCalledWith("p1");
  expect(saveServiceList).not.toHaveBeenCalled();
});

it("saves clean onboarding-form services to AI Context once and continues", async () => {
  db.clientAccount.findUnique.mockResolvedValue({
    businessName: "X",
    brain: brain([]),
    aiContext: "ctx",
    clientDrive: null,
    project: { id: "p1", googleDriveFolderId: "root" },
  });
  (servicesFromOnboarding as jest.Mock).mockResolvedValueOnce(["Drain Cleaning", "Water Heater Replacement"]);
  (listImagesRecursive as jest.Mock).mockResolvedValue([]);
  db.photoCandidate.findMany.mockResolvedValue([]);
  const ctx = await buildRunContext("cla_1");
  expect(ctx.blocked).toBeNull();
  expect(ctx.services).toEqual(["Drain Cleaning", "Water Heater Replacement"]);
  expect(saveServiceList).toHaveBeenCalledWith("cla_1", ["Drain Cleaning", "Water Heater Replacement"], "onboarding");
});

it("does not look services up again once the list exists", async () => {
  (listImagesRecursive as jest.Mock).mockResolvedValue([]);
  db.photoCandidate.findMany.mockResolvedValue([]);
  await buildRunContext("cla_1");
  expect(servicesFromOnboarding).not.toHaveBeenCalled();
});

describe("pickDefaultCity", () => {
  const pts = [
    { city: "Dover", state: "ID", lat: 1, lng: 1 },
    { city: "Sandpoint", state: "ID", lat: 2, lng: 2 },
  ];
  it("uses the business address city when it's a location", () => {
    expect(pickDefaultCity(pts, "12 Main St, Sandpoint, ID 83864")).toBe("Sandpoint");
  });
  it("falls back to the first location", () => {
    expect(pickDefaultCity(pts, "12 Main St, Boise, ID 83702")).toBe("Dover");
    expect(pickDefaultCity(pts, null)).toBe("Dover");
    expect(pickDefaultCity([], null)).toBeNull();
  });
});
