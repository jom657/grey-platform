import { photoSetupChecklist, type PhotoChecklistInput } from "@/lib/photos/checklist";

const full: PhotoChecklistInput = {
  aiContext: "Garage door company in Plano",
  serviceList: ["Garage Door Repair"],
  serviceArea: null,
  address: null,
  geoPoints: [{ city: "Plano", state: "TX", lat: 33, lng: -96.7 }],
  photosFolderId: "f1",
  projectDriveFolderId: null,
  clientDrive: null,
  gbpLinked: true,
  wpConfigured: true,
};
const state = (i: PhotoChecklistInput, key: string) => photoSetupChecklist(i).items.find((x) => x.key === key)?.state;

it("is ready when every required item is set", () => {
  const c = photoSetupChecklist(full);
  expect(c.ready).toBe(true);
  expect(c.items.map((i) => i.key)).toEqual(["aiContext", "services", "locations", "drive", "gbp", "wordpress"]);
});

it("flags each missing required item", () => {
  expect(state({ ...full, aiContext: "  " }, "aiContext")).toBe("missing");
  expect(state({ ...full, serviceList: [] }, "services")).toBe("missing");
  expect(state({ ...full, photosFolderId: null }, "drive")).toBe("missing");
  expect(state({ ...full, gbpLinked: false }, "gbp")).toBe("missing");
  expect(photoSetupChecklist({ ...full, gbpLinked: false }).ready).toBe(false);
});

it("counts onboarding-form services as filled on the next run", () => {
  const i = { ...full, serviceList: [], onboardingServices: 3 };
  expect(state(i, "services")).toBe("fallback");
  expect(photoSetupChecklist(i).ready).toBe(true);
});

it("accepts any Drive source", () => {
  expect(state({ ...full, photosFolderId: null, projectDriveFolderId: "p" }, "drive")).toBe("ok");
  expect(state({ ...full, photosFolderId: null, clientDrive: "https://drive.google.com/drive/folders/x" }, "drive")).toBe("ok");
});

it("uses the service area when no locations are saved", () => {
  const i = { ...full, geoPoints: [], serviceArea: "Plano, TX; Frisco, TX" };
  expect(state(i, "locations")).toBe("fallback");
  expect(photoSetupChecklist(i).ready).toBe(true);
  expect(state({ ...full, geoPoints: [], serviceArea: "Springfield metro" }, "locations")).toBe("missing");
  expect(state({ ...full, geoPoints: [], serviceArea: "Plano", address: "1 Main St, Plano, TX 75024" }, "locations")).toBe("fallback");
});

it("treats an unknown GBP link and missing WordPress as non-blocking", () => {
  expect(state({ ...full, gbpLinked: null }, "gbp")).toBe("unknown");
  expect(photoSetupChecklist({ ...full, gbpLinked: null }).ready).toBe(true);
  expect(state({ ...full, wpConfigured: false }, "wordpress")).toBe("missing");
  expect(photoSetupChecklist({ ...full, wpConfigured: false }).ready).toBe(true);
});
