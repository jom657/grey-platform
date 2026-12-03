// The Drive folder layout the platform creates for every client (plain data).
// Since Drive sign-ins use `drive.file`, the platform can only see folders it
// created itself, so it builds this tree rather than copying a hand-made
// template folder (ServicePackageConfig.driveTemplateFolderId is no longer read).
//
//   <PLATFORM_NAME> Clients/          (once per Drive login; grey root in SystemSettings)
//     <Agency name>/                  (once per agency; Agency.driveFolderId)
//       <Client name>/                (Project.googleDriveFolderId + ClientAccount.clientDrive)
//         Blogs/
//         Media/
//           Photos/
//           Edited Videos/
//             Thumbnails/
//         Reports/
//         Brand/
//
// Names match what features already write to: blog videos go to
// `Media/Edited Videos` with `Thumbnails` inside it (src/lib/blog/video/drive.ts).
// Folders features make on demand inside the client folder ("Video Editor",
// "LSA Recording", "Whatsapp Files", "Optimized Photos" under the photos
// folder) are left to those features and aren't pre-created.

export interface DriveFolderSpec {
  name: string;
  children?: DriveFolderSpec[];
}

/** Every client folder gets these. */
export const DEFAULT_CLIENT_LAYOUT: readonly DriveFolderSpec[] = Object.freeze([
  { name: "Blogs" },
  {
    name: "Media",
    children: [{ name: "Photos" }, { name: "Edited Videos", children: [{ name: "Thumbnails" }] }],
  },
  { name: "Reports" },
  { name: "Brand" },
]);

/**
 * Extra top-level folders per purchased package. Keyed by service code
 * (`ADS`) or by `CODE:packageKey` (`PACKAGES:omni-presence`); both match.
 */
export const PACKAGE_EXTRA_FOLDERS: Readonly<Record<string, readonly DriveFolderSpec[]>> = Object.freeze({
  ADS: [{ name: "Ads" }],
  WEB: [{ name: "Website" }],
  WEB_OWEN: [{ name: "Website" }],
});

/** The root folder the platform makes in a Drive login. */
export function platformRootFolderName(platformName: string): string {
  return `${platformName} Clients`;
}

/** Drive folder names can't hold slashes cleanly; keep the rest as typed. */
export function driveFolderName(name: string): string {
  return name.replace(/[\\/]/g, "-").trim() || "Untitled";
}

/** The default layout plus each package's extras, merged by folder name (no duplicates). */
export function layoutForServices(services: { code: string; packageKey: string | null }[]): DriveFolderSpec[] {
  const out: DriveFolderSpec[] = DEFAULT_CLIENT_LAYOUT.map(clone);
  for (const s of services) {
    const keys = [s.code, s.packageKey ? `${s.code}:${s.packageKey}` : null].filter((k): k is string => !!k);
    for (const k of keys) for (const extra of PACKAGE_EXTRA_FOLDERS[k] ?? []) merge(out, extra);
  }
  return out;
}

function clone(f: DriveFolderSpec): DriveFolderSpec {
  return f.children ? { name: f.name, children: f.children.map(clone) } : { name: f.name };
}

function merge(into: DriveFolderSpec[], f: DriveFolderSpec): void {
  const hit = into.find((x) => x.name.toLowerCase() === f.name.toLowerCase());
  if (!hit) {
    into.push(clone(f));
    return;
  }
  for (const c of f.children ?? []) {
    hit.children = hit.children ?? [];
    merge(hit.children, c);
  }
}
