import { parseGeoPoints } from "@/lib/photos/config";
import { parseServiceArea, stateFromAddress } from "@/lib/photos/service-area";

export type ChecklistState = "ok" | "fallback" | "missing" | "unknown";
export type ChecklistItem = {
  key: "aiContext" | "services" | "locations" | "drive" | "gbp" | "wordpress";
  label: string;
  state: ChecklistState;
  required: boolean;
  hint: string;
};
export type PhotoChecklist = { items: ChecklistItem[]; ready: boolean };
export type PhotoChecklistInput = {
  aiContext: string | null;
  /** AI Context → Services we perform. */
  serviceList: string[];
  /** Clean services found in the onboarding form (undefined = not checked). */
  onboardingServices?: number;
  serviceArea: string | null;
  address: string | null;
  geoPoints: unknown;
  photosFolderId: string | null;
  projectDriveFolderId: string | null;
  clientDrive: string | null;
  /** null = GBP API not configured, can't tell. */
  gbpLinked: boolean | null;
  wpConfigured: boolean;
};

/**
 * What a Photo Optimization run needs, in the same order buildRunContext
 * checks it, so the chips predict whether a run will be blocked.
 */
export function photoSetupChecklist(i: PhotoChecklistInput): PhotoChecklist {
  const hasLocations = parseGeoPoints(i.geoPoints).length > 0;
  const areaCities = hasLocations ? 0 : parseServiceArea(i.serviceArea, stateFromAddress(i.address)).length;
  const items: ChecklistItem[] = [
    {
      key: "aiContext",
      label: "AI Context",
      required: true,
      state: i.aiContext?.trim() ? "ok" : "missing",
      hint: "Clients page → Brain. Runs skip clients without it.",
    },
    {
      key: "services",
      label: "Services",
      required: true,
      state: i.serviceList.length > 0 ? "ok" : (i.onboardingServices ?? 0) > 0 ? "fallback" : "missing",
      hint:
        i.serviceList.length > 0
          ? `${i.serviceList.length} services in AI Context. Used to name and describe photos.`
          : (i.onboardingServices ?? 0) > 0
            ? "Will be taken from the onboarding form on the next run."
            : "No services yet. Open the client and use Find with AI, or enter them.",
    },
    {
      key: "locations",
      label: "Locations",
      required: true,
      state: hasLocations ? "ok" : areaCities > 0 ? "fallback" : "missing",
      hint: hasLocations
        ? "Cities saved in Photo settings."
        : areaCities > 0
          ? `Will be filled from the service area on the next run (${areaCities} cit${areaCities === 1 ? "y" : "ies"}).`
          : "Add the service area on the Clients page, or cities in Photo settings.",
    },
    {
      key: "drive",
      label: "Drive folder",
      required: true,
      state: i.photosFolderId || i.projectDriveFolderId || i.clientDrive ? "ok" : "missing",
      hint: "Photo settings → photos folder, or the project's Drive folder.",
    },
    {
      key: "gbp",
      label: "GBP linked",
      required: true,
      state: i.gbpLinked === null ? "unknown" : i.gbpLinked ? "ok" : "missing",
      hint: i.gbpLinked === null ? "GBP isn't configured in MagnetOS, can't check." : "Link the client's GBP location in Tools → GBP.",
    },
    {
      key: "wordpress",
      label: "WordPress",
      required: false,
      state: i.wpConfigured ? "ok" : "missing",
      hint: i.wpConfigured ? "Photos also go to the website gallery." : "Optional. Without it photos go to GBP only.",
    },
  ];
  return { items, ready: items.every((x) => !x.required || x.state !== "missing") };
}
