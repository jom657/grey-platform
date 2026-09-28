# Photo Optimization Automation — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A monthly per-client automation that picks the best new Drive photos (Claude vision on the sidecar), optimizes + geotags them in MagnetOS, and publishes them to GBP + the WordPress gallery (auto or after approval), with results in a table under Tools → GBP → Photos.

**Architecture:** Runs through the existing Automations module (`Automation` + `AutomationClient`, sidecar `claude -p` via `Skill.promptTemplate`). The agent only judges, through three new MagnetOS MCP tools (`photo_run_context`, `photo_preview`, `photo_submit`). MagnetOS does all file work (Drive, `sharp`, `piexifjs`), stores `PhotoCandidate` rows, and publishes via `lib/photos/publish.ts` (GBP v4 `media` + WordPress REST). Spec: `docs/superpowers/specs/2026-09-28-photo-optimization-automation-design.md`.

**Tech Stack:** Next.js 16 / React 19 / TS strict, Prisma 7 (shared VPS Postgres), googleapis Drive v3, sharp 0.34 (already in node_modules), piexifjs (new), GBP API v4, WordPress REST API, `@modelcontextprotocol/sdk`, Jest (ts-jest), Tailwind v4 + shadcn/ui.

## Global Constraints

- **Migrations additive only.** Shared VPS DB powers dev + prod. Generate with `npx prisma migrate diff --from-config-datasource prisma.config.ts --to-schema prisma/schema.prisma --script > prisma/migrations/<ts>_photo_automation/migration.sql`, apply with `npx prisma migrate deploy`, then `npx prisma generate`. **Never** `migrate reset` / `migrate dev`.
- **Automations are independent.** Nothing here reads or writes `GbpAutomationConfig` / `GbpPost` / `postUsedImageFileIds`.
- **Active clients only** — the Automations fan-out already filters `status: 'ACTIVE'` + non-empty `aiContext`.
- **No Google Sheet.** The Photos table in Tools → GBP is the manifest.
- **Outward writes** (GBP media, WordPress) happen only on Approve or when `PhotoAutomationConfig.autoPublish` is true. Gate on `isGbpConfigured()` / `isDriveConfigured()`.
- **Copy rules** for AI text: no em/en dashes, no emojis, no hashtags. Alt text format `[Service] in [City], [ST] | [Client Name]`.
- **Filename format:** `[client-slug]_[service-slug]_[city-slug]-[st]_[NN].jpg`, NN two digits (three past 99), continuing from existing names.
- **Duplicate threshold:** dHash Hamming distance ≤ 8.
- **Per-run caps:** `maxPerRun` 1–10 (default 5); ≤ 40 candidates returned per run.
- **Server actions:** `requireAdminOrManager()` from `@/lib/agents/auth`; `revalidatePath("/tools/gbp")` after mutations.
- **Base state:** this builds on the uncommitted GBP Local Posts work in the same files (`prisma/schema.prisma`, `src/lib/gbp/api.ts`, `src/lib/google-drive.ts`, `GbpManagerView.tsx`). Commit or branch per the user's instruction before Task 1; **never commit unless the user asks**. Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Verify after every task:** `npx tsc --noEmit` and the task's jest file(s). UI tasks: browser check in light + dark (user runs `npm run dev`; don't auto-start the preview server).

## File Structure

| File | Responsibility |
|---|---|
| `prisma/schema.prisma` + migration | `PhotoAutomationConfig`, `PhotoCandidate`, 2 enums |
| `src/types/piexifjs.d.ts` | Minimal typings for piexifjs |
| `src/lib/photos/naming.ts` | slugs + filename allocation (pure) |
| `src/lib/photos/image.ts` | dHash, Hamming distance, optimize (resize/strip/GPS) |
| `src/lib/photos/drive.ts` | Drive listing, preview/full fetch, folder find-or-create, upload |
| `src/lib/photos/config.ts` | Config load/defaults, services parse, patch validation, geocoding |
| `src/lib/photos/context.ts` | `buildRunContext` for `photo_run_context` |
| `src/lib/photos/compare.ts` | Duplicate compare set (GBP media + candidates) |
| `src/lib/wordpress/client.ts` | WP media upload, gallery insert, connection test |
| `src/lib/photos/publish.ts` | `publishPhotoCandidate` (GBP + WP, status matrix) |
| `src/lib/photos/submit.ts` | `submitPhotoBatch` (validate, dedupe, optimize, upload, store, auto-publish) |
| `src/lib/photos/mcp-tools.ts` | `registerPhotoTools(server)` |
| `src/actions/photos.ts` | Server actions for both UIs |
| `scripts/seed-photo-optimization-skill.ts` | Skill + Automation seed |
| `src/components/automations/PhotoSettingsSheet.tsx` | Per-client photo settings (Automations → Clients) |
| `src/components/tools/gbp/GbpPhotosTab.tsx` | Photos table + status strip (Tools → GBP) |

---

### Task 1: Schema, migration, dependency, Discord channel

**Files:**
- Modify: `prisma/schema.prisma`, `src/lib/notifications/discord.ts`, `package.json`
- Create: `prisma/migrations/20260928000000_photo_automation/migration.sql`, `src/types/piexifjs.d.ts`

**Interfaces:**
- Produces: Prisma models `PhotoAutomationConfig`, `PhotoCandidate`; enums `PhotoCandidateStatus`, `PhotoRejectReason`; Discord key `"photo-optimization"`.

- [ ] **Step 1: Add models** to `prisma/schema.prisma` (after `GbpPost`):

```prisma
enum PhotoCandidateStatus {
  PENDING_APPROVAL
  PUBLISHING
  PUBLISHED
  PARTIAL
  HELD
  REJECTED_AI
  REJECTED_TEAM
  FAILED
}

enum PhotoRejectReason {
  IDENTIFYING
  NOT_WORK
  LOW_QUALITY
  DUPLICATE
}

// Per-client settings for the Photo Optimization automation. Enrollment +
// cadence live on Automation/AutomationClient; this holds only photo settings.
model PhotoAutomationConfig {
  id                String        @id @default(cuid())
  clientAccountId   String        @unique
  clientAccount     ClientAccount @relation(fields: [clientAccountId], references: [id], onDelete: Cascade)
  autoPublish       Boolean       @default(false)
  maxPerRun         Int           @default(5)
  photosFolderId    String?
  optimizedFolderId String?
  geoPoints         Json? // [{ city, state, lat, lng }]
  wpSiteUrl         String?
  wpUsername        String?
  wpAppPasswordEnc  String? // AES-256-GCM via lib/agents/security/crypto
  wpGalleryPageId   Int?
  createdAt         DateTime      @default(now())
  updatedAt         DateTime      @updatedAt
}

model PhotoCandidate {
  id              String               @id @default(cuid())
  clientAccountId String
  clientAccount   ClientAccount        @relation(fields: [clientAccountId], references: [id], onDelete: Cascade)
  sourceFileId    String
  sourceName      String?
  status          PhotoCandidateStatus
  rejectReason    PhotoRejectReason?
  score           Int?
  runsHeld        Int                  @default(0)
  service         String?
  city            String?
  state           String?
  lat             Float?
  lng             Float?
  filename        String?
  optimizedFileId String?
  altText         String?
  caption         String?              @db.Text
  keywords        String?
  dHash           String?
  gbpLocationName String?
  gbpMediaName    String?
  gbpError        String?
  wpMediaId       Int?
  wpUrl           String?
  wpError         String?
  error           String?
  usage           Json? // { servicePage, lsa, social, blogPr, linkBuilding }
  notes           String?              @db.Text
  autoPublished   Boolean              @default(false)
  decidedByUserId String?
  publishedAt     DateTime?
  createdAt       DateTime             @default(now())
  updatedAt       DateTime             @updatedAt

  @@unique([clientAccountId, sourceFileId])
  @@index([clientAccountId, status])
}
```

Add to `model ClientAccount` (next to the other relation fields):

```prisma
  photoAutomationConfig PhotoAutomationConfig?
  photoCandidates       PhotoCandidate[]
```

- [ ] **Step 2: Generate + apply the migration**

```bash
mkdir -p prisma/migrations/20260928000000_photo_automation
npx prisma migrate diff --from-config-datasource prisma.config.ts --to-schema prisma/schema.prisma --script > prisma/migrations/20260928000000_photo_automation/migration.sql
```

Open the SQL. It must only `CREATE TYPE`, `CREATE TABLE`, `CREATE INDEX`, `ADD CONSTRAINT`. If it contains anything else (e.g. the GBP posts migration's statements because that one isn't applied yet), stop and apply the pending GBP migration first with `npx prisma migrate deploy`, then regenerate. Then:

```bash
npx prisma migrate deploy
npx prisma generate
```

- [ ] **Step 3: Install piexifjs + typings**

```bash
npm install piexifjs@^1.0.6
```

Create `src/types/piexifjs.d.ts`:

```ts
declare module "piexifjs" {
  type Rational = [number, number];
  export const GPSIFD: {
    GPSLatitudeRef: number;
    GPSLatitude: number;
    GPSLongitudeRef: number;
    GPSLongitude: number;
  };
  export function dump(exif: Record<string, Record<number, unknown>>): string;
  export function insert(exifBytes: string, jpegBinary: string): string;
  export function load(jpegBinary: string): Record<string, Record<number, unknown>>;
  export type { Rational };
}
```

- [ ] **Step 4: Discord channel** — in `src/lib/notifications/discord.ts` add `| "photo-optimization"` to `DiscordChannelKey` and `"photo-optimization": "DISCORD_WEBHOOK_PHOTO_OPTIMIZATION",` to `ENV_VAR_BY_CHANNEL`.

- [ ] **Step 5: Verify** — `npx tsc --noEmit` clean (Prisma client exposes `photoCandidate`, `photoAutomationConfig`).

- [ ] **Step 6: Commit (only if asked)** — `feat(photos): schema + piexifjs + discord channel for photo automation`

---

### Task 2: Naming helpers

**Files:**
- Create: `src/lib/photos/naming.ts`
- Test: `src/lib/photos/__tests__/naming.test.ts`

**Interfaces:**
- Produces: `slugify(s: string): string`; `locationSlug(city: string, state: string): string`; `allocateFilenames(picks: { key: string; service: string; city: string; state: string }[], clientSlug: string, existingNames: string[]): Map<string, string>` (key → filename).

- [ ] **Step 1: Failing tests**

```ts
import { slugify, locationSlug, allocateFilenames } from "@/lib/photos/naming";

describe("naming", () => {
  it("slugifies", () => {
    expect(slugify("Garage Door  Installation!")).toBe("garage-door-installation");
    expect(slugify("  Rise-Up  Garage Doors ")).toBe("rise-up-garage-doors");
  });

  it("builds a location slug", () => {
    expect(locationSlug("Valley Village", "CA")).toBe("valley-village-ca");
  });

  it("continues numbering per service+location and never collides in-run", () => {
    const existing = [
      "rise-up_garage-door-installation_plano-tx_01.jpg",
      "rise-up_garage-door-installation_plano-tx_07.jpg",
      "rise-up_spring-replacement_dallas-tx_02.jpg",
    ];
    const out = allocateFilenames(
      [
        { key: "a", service: "Garage Door Installation", city: "Plano", state: "TX" },
        { key: "b", service: "Garage Door Installation", city: "Plano", state: "TX" },
        { key: "c", service: "Spring Replacement", city: "Frisco", state: "TX" },
      ],
      "rise-up",
      existing
    );
    expect(out.get("a")).toBe("rise-up_garage-door-installation_plano-tx_08.jpg");
    expect(out.get("b")).toBe("rise-up_garage-door-installation_plano-tx_09.jpg");
    expect(out.get("c")).toBe("rise-up_spring-replacement_frisco-tx_01.jpg");
  });

  it("uses three digits past 99", () => {
    const out = allocateFilenames(
      [{ key: "a", service: "Repair", city: "Plano", state: "TX" }],
      "x",
      ["x_repair_plano-tx_99.jpg"]
    );
    expect(out.get("a")).toBe("x_repair_plano-tx_100.jpg");
  });
});
```

- [ ] **Step 2: Run** `npx jest src/lib/photos/__tests__/naming.test.ts` → FAIL (module not found).

- [ ] **Step 3: Implement** `src/lib/photos/naming.ts`

```ts
// Filename convention carried over from the SEO agent's photo-optimization
// skill: [client-slug]_[service]_[city-st]_[NN].jpg — all lowercase, hyphens
// inside segments, underscores between, NN continuing per service+location.

export function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

export function locationSlug(city: string, state: string): string {
  return `${slugify(city)}-${slugify(state)}`;
}

function pad(n: number): string {
  return n < 100 ? String(n).padStart(2, "0") : String(n);
}

export function allocateFilenames(
  picks: { key: string; service: string; city: string; state: string }[],
  clientSlug: string,
  existingNames: string[]
): Map<string, string> {
  const highest = new Map<string, number>();
  for (const name of existingNames) {
    const m = /^(.*)_(\d+)\.jpe?g$/i.exec(name);
    if (!m) continue;
    const prefix = m[1].toLowerCase();
    highest.set(prefix, Math.max(highest.get(prefix) ?? 0, Number(m[2])));
  }
  const out = new Map<string, string>();
  for (const p of picks) {
    const prefix = `${clientSlug}_${slugify(p.service)}_${locationSlug(p.city, p.state)}`;
    const next = (highest.get(prefix) ?? 0) + 1;
    highest.set(prefix, next);
    out.set(p.key, `${prefix}_${pad(next)}.jpg`);
  }
  return out;
}
```

- [ ] **Step 4: Run** → PASS. `npx tsc --noEmit` clean.
- [ ] **Step 5: Commit (only if asked)** — `feat(photos): filename allocation helpers`

---

### Task 3: Image processing (dHash + optimize + GPS)

**Files:**
- Create: `src/lib/photos/image.ts`
- Test: `src/lib/photos/__tests__/image.test.ts`

**Interfaces:**
- Produces: `dHash(buf: Buffer): Promise<string>` (16 hex chars); `hamming(a: string, b: string): number`; `optimizeImage(buf: Buffer, gps: { lat: number; lng: number }): Promise<Buffer>` (JPEG, ≤2048 edge, q85, only GPS EXIF); `toPreviewJpeg(buf: Buffer, size: number): Promise<Buffer>`; `DUP_THRESHOLD = 8`.

- [ ] **Step 1: Failing tests** (real sharp, synthetic images)

```ts
import sharp from "sharp";
import * as piexif from "piexifjs";
import { dHash, hamming, optimizeImage, toPreviewJpeg, DUP_THRESHOLD } from "@/lib/photos/image";

async function gradient(w: number, h: number, flip = false): Promise<Buffer> {
  const raw = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = Math.round(((flip ? w - x : x) / w) * 255);
      raw.set([v, (y * 255) / h, 128], (y * w + x) * 3);
    }
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).jpeg().toBuffer();
}

describe("image", () => {
  it("dHash is stable across resizes and differs for different images", async () => {
    const a = await gradient(800, 600);
    const aSmall = await sharp(a).resize(200).toBuffer();
    const b = await gradient(800, 600, true);
    const ha = await dHash(a);
    expect(ha).toMatch(/^[0-9a-f]{16}$/);
    expect(hamming(ha, await dHash(aSmall))).toBeLessThanOrEqual(DUP_THRESHOLD);
    expect(hamming(ha, await dHash(b))).toBeGreaterThan(DUP_THRESHOLD);
  });

  it("optimizes: caps the long edge at 2048, outputs JPEG, writes GPS, drops other EXIF", async () => {
    const big = await sharp(await gradient(4000, 3000))
      .withMetadata({ exif: { IFD0: { Make: "SecretCam" } } })
      .jpeg()
      .toBuffer();
    const out = await optimizeImage(big, { lat: 33.0198, lng: -96.6989 });
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe("jpeg");
    expect(Math.max(meta.width!, meta.height!)).toBe(2048);
    const exif = piexif.load(out.toString("binary"));
    expect(exif.GPS[piexif.GPSIFD.GPSLatitudeRef]).toBe("N");
    expect(exif.GPS[piexif.GPSIFD.GPSLongitudeRef]).toBe("W");
    expect(JSON.stringify(exif["0th"] ?? {})).not.toContain("SecretCam");
  });

  it("makes a preview no larger than the requested size", async () => {
    const p = await toPreviewJpeg(await gradient(3000, 1000), 1024);
    const meta = await sharp(p).metadata();
    expect(meta.width).toBe(1024);
  });
});
```

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Implement** `src/lib/photos/image.ts`

```ts
import sharp from "sharp";
import * as piexif from "piexifjs";

export const DUP_THRESHOLD = 8;

/** 64-bit difference hash (9x8 grayscale, compare horizontal neighbours). */
export async function dHash(buf: Buffer): Promise<string> {
  const px = await sharp(buf).rotate().grayscale().resize(9, 8, { fit: "fill" }).raw().toBuffer();
  let bits = "";
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) bits += px[y * 9 + x] > px[y * 9 + x + 1] ? "1" : "0";
  let hex = "";
  for (let i = 0; i < 64; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  return hex;
}

export function hamming(a: string, b: string): number {
  let d = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (x) { d += x & 1; x >>= 1; }
  }
  return d;
}

function toDms(deg: number): [number, number][] {
  const abs = Math.abs(deg);
  const d = Math.floor(abs);
  const mFloat = (abs - d) * 60;
  const m = Math.floor(mFloat);
  const s = Math.round((mFloat - m) * 60 * 100);
  return [[d, 1], [m, 1], [s, 100]];
}

/**
 * Resize to a 2048px long edge, re-encode as quality-85 JPEG. sharp drops all
 * metadata by default (the camera's EXIF can hold the customer's exact
 * address), then we write ONLY the service-area GPS point.
 */
export async function optimizeImage(buf: Buffer, gps: { lat: number; lng: number }): Promise<Buffer> {
  const jpeg = await sharp(buf)
    .rotate()
    .resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 85, mozjpeg: true })
    .toBuffer();
  const exif = piexif.dump({
    GPS: {
      [piexif.GPSIFD.GPSLatitudeRef]: gps.lat >= 0 ? "N" : "S",
      [piexif.GPSIFD.GPSLatitude]: toDms(gps.lat),
      [piexif.GPSIFD.GPSLongitudeRef]: gps.lng >= 0 ? "E" : "W",
      [piexif.GPSIFD.GPSLongitude]: toDms(gps.lng),
    },
  });
  return Buffer.from(piexif.insert(exif, jpeg.toString("binary")), "binary");
}

export async function toPreviewJpeg(buf: Buffer, size: number): Promise<Buffer> {
  return sharp(buf)
    .rotate()
    .resize({ width: size, height: size, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 80 })
    .toBuffer();
}
```

- [ ] **Step 4: Run** → PASS (if the 2048 assertion fails because a 4000×3000 input maps to 2048×1536, that's the expected long edge — keep the assertion as written). `tsc` clean.
- [ ] **Step 5: Commit (only if asked)** — `feat(photos): dHash + optimize with GPS EXIF`

---

### Task 4: Drive helpers

**Files:**
- Modify: `src/lib/google-drive.ts` (add `getDriveAccessToken`)
- Create: `src/lib/photos/drive.ts`
- Test: `src/lib/photos/__tests__/drive.test.ts`

**Interfaces:**
- Consumes: `getDriveClient()` from `@/lib/google-drive`, `toPreviewJpeg` (Task 3).
- Produces:
  - `getDriveAccessToken(): Promise<string | null>` (in `google-drive.ts`)
  - `type DriveImage = { id: string; name: string; mimeType: string; createdTime: string; folderPath: string }`
  - `listImagesRecursive(rootId: string, excludeFolderId: string | null, maxDepth?: number): Promise<DriveImage[]>`
  - `findChildFolder(parentId: string, name: string): Promise<string | null>`
  - `ensureChildFolder(parentId: string, name: string): Promise<string>`
  - `fetchPreview(fileId: string, size: number): Promise<Buffer>`
  - `fetchFullImage(fileId: string): Promise<Buffer>`
  - `uploadJpeg(buf: Buffer, filename: string, parentId: string): Promise<string>` (returns file id; replaces a same-named file; shares anyone-reader)

- [ ] **Step 1: Add to `src/lib/google-drive.ts`**

```ts
/** Short-lived OAuth access token for raw Drive fetches (thumbnailLink etc). */
export async function getDriveAccessToken(): Promise<string | null> {
  if (!isDriveConfigured()) return null;
  const o = new google.auth.OAuth2(process.env.GMAIL_CLIENT_ID, process.env.GMAIL_CLIENT_SECRET);
  o.setCredentials({ refresh_token: process.env.GMAIL_REFRESH_TOKEN });
  const { token } = await o.getAccessToken();
  return token ?? null;
}
```

- [ ] **Step 2: Failing tests** (mock the Drive client)

```ts
const files = { list: jest.fn(), get: jest.fn(), create: jest.fn(), update: jest.fn() };
const permissions = { create: jest.fn().mockResolvedValue({}) };
jest.mock("@/lib/google-drive", () => ({
  getDriveClient: () => ({ files, permissions }),
  getDriveAccessToken: jest.fn().mockResolvedValue("tok"),
}));
jest.mock("@/lib/photos/image", () => ({ toPreviewJpeg: jest.fn(async (b: Buffer) => b) }));

import { listImagesRecursive, ensureChildFolder, uploadJpeg, fetchPreview } from "@/lib/photos/drive";

beforeEach(() => jest.clearAllMocks());

it("lists images recursively, records folder path, skips the excluded folder", async () => {
  files.list.mockImplementation(async ({ q }: { q: string }) => {
    if (q.includes("'root' in parents"))
      return { data: { files: [
        { id: "f1", name: "Plano jobs", mimeType: "application/vnd.google-apps.folder" },
        { id: "opt", name: "Optimized Photos", mimeType: "application/vnd.google-apps.folder" },
        { id: "i1", name: "a.jpg", mimeType: "image/jpeg", createdTime: "2026-09-01T00:00:00Z" },
      ] } };
    if (q.includes("'f1' in parents"))
      return { data: { files: [{ id: "i2", name: "b.heic", mimeType: "image/heif", createdTime: "2026-09-02T00:00:00Z" }] } };
    return { data: { files: [] } };
  });
  const out = await listImagesRecursive("root", "opt");
  expect(out.map((f) => [f.id, f.folderPath])).toEqual([["i1", ""], ["i2", "Plano jobs"]]);
  expect(files.list.mock.calls.some(([a]: [{ q: string }]) => a.q.includes("'opt' in parents"))).toBe(false);
});

it("ensureChildFolder reuses an existing folder", async () => {
  files.list.mockResolvedValue({ data: { files: [{ id: "existing" }] } });
  expect(await ensureChildFolder("p", "Optimized Photos")).toBe("existing");
  expect(files.create).not.toHaveBeenCalled();
});

it("ensureChildFolder creates when missing", async () => {
  files.list.mockResolvedValue({ data: { files: [] } });
  files.create.mockResolvedValue({ data: { id: "new" } });
  expect(await ensureChildFolder("p", "Optimized Photos")).toBe("new");
});

it("uploadJpeg replaces a same-named file and shares it", async () => {
  files.list.mockResolvedValue({ data: { files: [{ id: "old" }] } });
  files.update.mockResolvedValue({ data: { id: "old" } });
  expect(await uploadJpeg(Buffer.from("x"), "a.jpg", "p")).toBe("old");
  expect(files.update).toHaveBeenCalled();
  expect(permissions.create).toHaveBeenCalledWith(expect.objectContaining({ fileId: "old" }));
});

it("fetchPreview uses the thumbnailLink at the requested size", async () => {
  files.get.mockResolvedValue({ data: { thumbnailLink: "https://lh3.googleusercontent.com/abc=s220", mimeType: "image/heif" } });
  const fetchMock = jest.spyOn(global, "fetch").mockResolvedValue(new Response(Buffer.from("img")));
  await fetchPreview("i2", 1024);
  expect(fetchMock.mock.calls[0][0]).toBe("https://lh3.googleusercontent.com/abc=s1024");
  fetchMock.mockRestore();
});
```

- [ ] **Step 3: Run** → FAIL.

- [ ] **Step 4: Implement** `src/lib/photos/drive.ts`

```ts
import { Readable } from "stream";
import { getDriveClient, getDriveAccessToken } from "@/lib/google-drive";
import { toPreviewJpeg } from "@/lib/photos/image";

const FOLDER = "application/vnd.google-apps.folder";
const IMAGE_RE = /^image\/(jpeg|png|webp|heic|heif)$/;
const COMMON = { supportsAllDrives: true, includeItemsFromAllDrives: true } as const;

export type DriveImage = { id: string; name: string; mimeType: string; createdTime: string; folderPath: string };

function drive() {
  const d = getDriveClient();
  if (!d) throw new Error("Google Drive is not configured");
  return d;
}

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

export async function listImagesRecursive(rootId: string, excludeFolderId: string | null, maxDepth = 4): Promise<DriveImage[]> {
  const out: DriveImage[] = [];
  const queue: { id: string; path: string; depth: number }[] = [{ id: rootId, path: "", depth: 0 }];
  while (queue.length) {
    const cur = queue.shift()!;
    let pageToken: string | undefined;
    do {
      const res = await drive().files.list({
        q: `'${cur.id}' in parents and trashed = false`,
        fields: "nextPageToken, files(id, name, mimeType, createdTime)",
        pageSize: 1000,
        pageToken,
        ...COMMON,
      });
      for (const f of res.data.files ?? []) {
        if (!f.id || !f.name || !f.mimeType) continue;
        if (f.mimeType === FOLDER) {
          if (f.id !== excludeFolderId && cur.depth < maxDepth)
            queue.push({ id: f.id, path: cur.path ? `${cur.path}/${f.name}` : f.name, depth: cur.depth + 1 });
        } else if (IMAGE_RE.test(f.mimeType)) {
          out.push({ id: f.id, name: f.name, mimeType: f.mimeType, createdTime: f.createdTime ?? "", folderPath: cur.path });
        }
      }
      pageToken = res.data.nextPageToken ?? undefined;
    } while (pageToken);
  }
  return out;
}

export async function findChildFolder(parentId: string, name: string): Promise<string | null> {
  const res = await drive().files.list({
    q: `'${parentId}' in parents and name = '${esc(name)}' and mimeType = '${FOLDER}' and trashed = false`,
    fields: "files(id)",
    ...COMMON,
  });
  return res.data.files?.[0]?.id ?? null;
}

export async function ensureChildFolder(parentId: string, name: string): Promise<string> {
  const existing = await findChildFolder(parentId, name);
  if (existing) return existing;
  const res = await drive().files.create({
    requestBody: { name, mimeType: FOLDER, parents: [parentId] },
    fields: "id",
    supportsAllDrives: true,
  });
  return res.data.id!;
}

async function authedFetch(url: string): Promise<Buffer> {
  const token = await getDriveAccessToken();
  const res = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) throw new Error(`Drive fetch failed (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}

/** Drive-rendered JPEG at `size` px (works for HEIC, which sharp can't decode). */
export async function fetchPreview(fileId: string, size: number): Promise<Buffer> {
  const meta = await drive().files.get({ fileId, fields: "thumbnailLink, mimeType", supportsAllDrives: true });
  const link = meta.data.thumbnailLink;
  if (link) return toPreviewJpeg(await authedFetch(link.replace(/=s\d+$/, `=s${size}`)), size);
  return toPreviewJpeg(await fetchOriginal(fileId), size);
}

async function fetchOriginal(fileId: string): Promise<Buffer> {
  const res = await drive().files.get({ fileId, alt: "media", supportsAllDrives: true }, { responseType: "arraybuffer" });
  return Buffer.from(res.data as ArrayBuffer);
}

/** Full-resolution bytes. HEIC/HEIF → Drive's 2048px rendition (sharp can't decode HEIC). */
export async function fetchFullImage(fileId: string): Promise<Buffer> {
  const meta = await drive().files.get({ fileId, fields: "mimeType, thumbnailLink", supportsAllDrives: true });
  if (/hei[cf]/.test(meta.data.mimeType ?? "")) {
    const link = meta.data.thumbnailLink;
    if (!link) throw new Error("HEIC photo has no Drive rendition yet");
    return authedFetch(link.replace(/=s\d+$/, "=s2048"));
  }
  return fetchOriginal(fileId);
}

export async function uploadJpeg(buf: Buffer, filename: string, parentId: string): Promise<string> {
  const existing = await drive().files.list({
    q: `'${parentId}' in parents and name = '${esc(filename)}' and trashed = false`,
    fields: "files(id)",
    ...COMMON,
  });
  const media = { mimeType: "image/jpeg", body: Readable.from(buf) };
  const prevId = existing.data.files?.[0]?.id;
  const id = prevId
    ? (await drive().files.update({ fileId: prevId, media, fields: "id", supportsAllDrives: true })).data.id!
    : (await drive().files.create({ requestBody: { name: filename, parents: [parentId] }, media, fields: "id", supportsAllDrives: true })).data.id!;
  try {
    await drive().permissions.create({ fileId: id, requestBody: { type: "anyone", role: "reader" }, supportsAllDrives: true });
  } catch {
    // Already shared or a policy blocks it — GBP will report if it can't fetch.
  }
  return id;
}
```

- [ ] **Step 5: Run** → PASS. `tsc` clean.
- [ ] **Step 6: Commit (only if asked)** — `feat(photos): Drive listing, preview, folder + upload helpers`

---

### Task 5: GBP `listMedia`

**Files:**
- Modify: `src/lib/gbp/api.ts`
- Test: `src/lib/gbp/__tests__/api.test.ts` (append)

**Interfaces:**
- Produces: `listMedia(locationName: string): Promise<{ name: string; googleUrl: string | null; thumbnailUrl: string | null }[]>` (follows `nextPageToken`, max 5 pages).

- [ ] **Step 1: Failing test** (append; reuse the file's existing `fetch` mock setup)

```ts
it("lists location media across pages", async () => {
  (global.fetch as jest.Mock)
    .mockResolvedValueOnce({ ok: true, json: async () => ({ mediaItems: [{ name: "m1", googleUrl: "g1", thumbnailUrl: "t1" }], nextPageToken: "n" }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ mediaItems: [{ name: "m2", googleUrl: "g2" }] }) });
  const { listMedia } = await import("@/lib/gbp/api");
  const out = await listMedia("accounts/1/locations/2");
  expect(out).toEqual([
    { name: "m1", googleUrl: "g1", thumbnailUrl: "t1" },
    { name: "m2", googleUrl: "g2", thumbnailUrl: null },
  ]);
  expect((global.fetch as jest.Mock).mock.calls[1][0]).toContain("pageToken=n");
});
```

- [ ] **Step 2: Run** `npx jest src/lib/gbp/__tests__/api.test.ts` → FAIL.

- [ ] **Step 3: Implement** (append to `src/lib/gbp/api.ts`)

```ts
/** A location's existing photos (for duplicate checks). Max 5 pages of 100. */
export async function listMedia(
  locationName: string
): Promise<{ name: string; googleUrl: string | null; thumbnailUrl: string | null }[]> {
  const out: { name: string; googleUrl: string | null; thumbnailUrl: string | null }[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 5; page++) {
    const qs = new URLSearchParams({ pageSize: "100", ...(pageToken ? { pageToken } : {}) });
    const res = await authed(`${V4}/${locationName}/media?${qs}`);
    const j = (await res.json()) as {
      mediaItems?: { name?: string; googleUrl?: string; thumbnailUrl?: string }[];
      nextPageToken?: string;
    };
    for (const m of j.mediaItems ?? [])
      if (m.name) out.push({ name: m.name, googleUrl: m.googleUrl ?? null, thumbnailUrl: m.thumbnailUrl ?? null });
    pageToken = j.nextPageToken;
    if (!pageToken) break;
  }
  return out;
}
```

- [ ] **Step 4: Run** → PASS. `tsc` clean.
- [ ] **Step 5: Commit (only if asked)** — `feat(gbp): listMedia for duplicate checks`

---

### Task 6: Photo config (load, validate, geocode)

**Files:**
- Create: `src/lib/photos/config.ts`
- Test: `src/lib/photos/__tests__/config.test.ts`

**Interfaces:**
- Consumes: `extractFolderIdFromUrl` from `@/lib/google-drive`, `encryptKey` / `decryptKey` from `@/lib/agents/security/crypto`.
- Produces:
  - `type GeoPoint = { city: string; state: string; lat: number; lng: number }`
  - `parseServices(raw: string | null | undefined): string[]`
  - `parseGeoPoints(raw: unknown): GeoPoint[]`
  - `getOrCreatePhotoConfig(clientAccountId: string): Promise<PhotoAutomationConfig>`
  - `type PhotoConfigInput = { autoPublish?: boolean; maxPerRun?: number; photosFolder?: string | null; locations?: { city: string; state: string; lat?: number | null; lng?: number | null }[]; wpSiteUrl?: string | null; wpUsername?: string | null; wpAppPassword?: string | null; wpGalleryPageId?: number | null }`
  - `buildConfigPatch(input: PhotoConfigInput, geocode: (city: string, state: string) => Promise<{ lat: number; lng: number } | null>): Promise<Prisma.PhotoAutomationConfigUpdateInput>` — throws `PhotoConfigError` on invalid input
  - `geocodeCity(city: string, state: string): Promise<{ lat: number; lng: number } | null>` (OSM Nominatim)
  - `getWpCreds(config: PhotoAutomationConfig): { siteUrl: string; username: string; appPassword: string } | null`
  - `class PhotoConfigError extends Error`

- [ ] **Step 1: Failing tests**

```ts
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { photoAutomationConfig: { upsert: jest.fn() } } }));
jest.mock("@/lib/agents/security/crypto", () => ({
  encryptKey: (s: string) => `enc:${s}`,
  decryptKey: (s: string) => s.replace(/^enc:/, ""),
}));

import { parseServices, parseGeoPoints, buildConfigPatch, getWpCreds, PhotoConfigError } from "@/lib/photos/config";

const geo = jest.fn(async (city: string) => (city === "Nowhere" ? null : { lat: 1.5, lng: -2.5 }));

describe("photo config", () => {
  it("parses services from the client record", () => {
    expect(parseServices("Garage Door Repair, Spring Replacement\nOpeners; ")).toEqual([
      "Garage Door Repair", "Spring Replacement", "Openers",
    ]);
    expect(parseServices(null)).toEqual([]);
  });

  it("drops malformed geo points", () => {
    expect(parseGeoPoints([{ city: "Plano", state: "TX", lat: 1, lng: 2 }, { city: "x" }])).toEqual([
      { city: "Plano", state: "TX", lat: 1, lng: 2 },
    ]);
  });

  it("geocodes locations without coordinates and keeps manual ones", async () => {
    const patch = await buildConfigPatch(
      { locations: [{ city: "Plano", state: "tx" }, { city: "Dallas", state: "TX", lat: 32.7, lng: -96.8 }] },
      geo
    );
    expect(patch.geoPoints).toEqual([
      { city: "Plano", state: "TX", lat: 1.5, lng: -2.5 },
      { city: "Dallas", state: "TX", lat: 32.7, lng: -96.8 },
    ]);
  });

  it("rejects an ungeocodable city, a bad maxPerRun, and a non-https WP URL", async () => {
    await expect(buildConfigPatch({ locations: [{ city: "Nowhere", state: "TX" }] }, geo)).rejects.toThrow(PhotoConfigError);
    await expect(buildConfigPatch({ maxPerRun: 20 }, geo)).rejects.toThrow(PhotoConfigError);
    await expect(buildConfigPatch({ wpSiteUrl: "http://x.com" }, geo)).rejects.toThrow(PhotoConfigError);
  });

  it("encrypts the WP password, keeps it when omitted, clears it on empty string", async () => {
    expect((await buildConfigPatch({ wpAppPassword: "abcd efgh" }, geo)).wpAppPasswordEnc).toBe("enc:abcd efgh");
    expect("wpAppPasswordEnc" in (await buildConfigPatch({}, geo))).toBe(false);
    expect((await buildConfigPatch({ wpAppPassword: "" }, geo)).wpAppPasswordEnc).toBeNull();
  });

  it("accepts a Drive folder URL", async () => {
    const patch = await buildConfigPatch({ photosFolder: "https://drive.google.com/drive/folders/1AbC_dEf" }, geo);
    expect(patch.photosFolderId).toBe("1AbC_dEf");
  });

  it("returns WP creds only when all three are set", () => {
    const base = { wpSiteUrl: "https://x.com", wpUsername: "u", wpAppPasswordEnc: "enc:p" };
    expect(getWpCreds(base as never)).toEqual({ siteUrl: "https://x.com", username: "u", appPassword: "p" });
    expect(getWpCreds({ ...base, wpUsername: null } as never)).toBeNull();
  });
});
```

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Implement** `src/lib/photos/config.ts`

```ts
import type { PhotoAutomationConfig, Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { extractFolderIdFromUrl } from "@/lib/google-drive";
import { encryptKey, decryptKey } from "@/lib/agents/security/crypto";

export type GeoPoint = { city: string; state: string; lat: number; lng: number };

export class PhotoConfigError extends Error {}

export function parseServices(raw: string | null | undefined): string[] {
  return (raw ?? "").split(/[\n,;|]+/).map((s) => s.trim()).filter(Boolean);
}

export function parseGeoPoints(raw: unknown): GeoPoint[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (p): p is GeoPoint =>
      !!p && typeof p.city === "string" && typeof p.state === "string" &&
      typeof p.lat === "number" && typeof p.lng === "number"
  );
}

export async function getOrCreatePhotoConfig(clientAccountId: string): Promise<PhotoAutomationConfig> {
  return prisma.photoAutomationConfig.upsert({
    where: { clientAccountId },
    create: { clientAccountId },
    update: {},
  });
}

export type PhotoConfigInput = {
  autoPublish?: boolean;
  maxPerRun?: number;
  photosFolder?: string | null;
  locations?: { city: string; state: string; lat?: number | null; lng?: number | null }[];
  wpSiteUrl?: string | null;
  wpUsername?: string | null;
  wpAppPassword?: string | null;
  wpGalleryPageId?: number | null;
};

export async function geocodeCity(city: string, state: string): Promise<{ lat: number; lng: number } | null> {
  const qs = new URLSearchParams({ city, state, country: "us", format: "json", limit: "1" });
  const res = await fetch(`https://nominatim.openstreetmap.org/search?${qs}`, {
    headers: { "User-Agent": `MagnetOS (${process.env.NEXT_PUBLIC_APP_URL ?? "magnetos"})` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return null;
  const j = (await res.json()) as { lat?: string; lon?: string }[];
  const hit = j[0];
  return hit?.lat && hit?.lon ? { lat: Number(hit.lat), lng: Number(hit.lon) } : null;
}

export async function buildConfigPatch(
  input: PhotoConfigInput,
  geocode: (city: string, state: string) => Promise<{ lat: number; lng: number } | null>
): Promise<Prisma.PhotoAutomationConfigUpdateInput> {
  const patch: Prisma.PhotoAutomationConfigUpdateInput = {};
  if (input.autoPublish !== undefined) patch.autoPublish = input.autoPublish;
  if (input.maxPerRun !== undefined) {
    if (!Number.isInteger(input.maxPerRun) || input.maxPerRun < 1 || input.maxPerRun > 10)
      throw new PhotoConfigError("Max photos per run must be between 1 and 10");
    patch.maxPerRun = input.maxPerRun;
  }
  if (input.photosFolder !== undefined) {
    const v = input.photosFolder?.trim() || null;
    patch.photosFolderId = v ? (extractFolderIdFromUrl(v) ?? v) : null;
    patch.optimizedFolderId = null; // re-resolve under the new folder on the next run
  }
  if (input.locations !== undefined) {
    const points: GeoPoint[] = [];
    for (const l of input.locations) {
      const city = l.city.trim();
      const state = l.state.trim().toUpperCase();
      if (!city || !/^[A-Z]{2}$/.test(state)) throw new PhotoConfigError(`Invalid location "${l.city}, ${l.state}"`);
      if (typeof l.lat === "number" && typeof l.lng === "number") {
        points.push({ city, state, lat: l.lat, lng: l.lng });
        continue;
      }
      const hit = await geocode(city, state);
      if (!hit) throw new PhotoConfigError(`Couldn't find "${city}, ${state}". Enter its latitude/longitude manually.`);
      points.push({ city, state, ...hit });
    }
    patch.geoPoints = points;
  }
  if (input.wpSiteUrl !== undefined) {
    const v = input.wpSiteUrl?.trim().replace(/\/+$/, "") || null;
    if (v && !/^https:\/\//.test(v)) throw new PhotoConfigError("WordPress URL must start with https://");
    patch.wpSiteUrl = v;
  }
  if (input.wpUsername !== undefined) patch.wpUsername = input.wpUsername?.trim() || null;
  if (input.wpAppPassword !== undefined)
    patch.wpAppPasswordEnc = input.wpAppPassword ? encryptKey(input.wpAppPassword.trim()) : null;
  if (input.wpGalleryPageId !== undefined) patch.wpGalleryPageId = input.wpGalleryPageId || null;
  return patch;
}

export function getWpCreds(config: Pick<PhotoAutomationConfig, "wpSiteUrl" | "wpUsername" | "wpAppPasswordEnc">) {
  if (!config.wpSiteUrl || !config.wpUsername || !config.wpAppPasswordEnc) return null;
  return { siteUrl: config.wpSiteUrl, username: config.wpUsername, appPassword: decryptKey(config.wpAppPasswordEnc) };
}
```

- [ ] **Step 4: Run** → PASS. `tsc` clean.
- [ ] **Step 5: Commit (only if asked)** — `feat(photos): per-client config parsing, validation, geocoding`

---

### Task 7: Run context + duplicate compare set

**Files:**
- Create: `src/lib/photos/context.ts`, `src/lib/photos/compare.ts`
- Test: `src/lib/photos/__tests__/context.test.ts`, `src/lib/photos/__tests__/compare.test.ts`

**Interfaces:**
- Consumes: Tasks 4–6, `getClientGbpLocationNames` (`@/lib/gbp/linkage`), `isDriveConfigured` (`@/lib/google-drive`), `listMedia` (Task 5), `dHash`/`hamming`/`DUP_THRESHOLD` (Task 3).
- Produces:
  - `type RunCandidate = { sourceFileId: string; name: string; folderPath: string; createdTime: string; held?: { score: number; runsHeld: number } }`
  - `type RunContext = { blocked: string | null; clientName: string; clientSlug: string; services: string[]; geoPoints: GeoPoint[]; maxPerRun: number; autoPublish: boolean; photosFolderId: string | null; optimizedFolderId: string | null; gbpLocationName: string | null; candidates: RunCandidate[] }`
  - `resolvePhotosFolder(clientAccountId: string, config: PhotoAutomationConfig): Promise<string | null>`
  - `buildRunContext(clientAccountId: string): Promise<RunContext>` (also persists a newly resolved `optimizedFolderId`)
  - `MAX_CANDIDATES = 40`
  - `findDuplicate(clientAccountId: string, hash: string, gbpLocationName: string | null): Promise<{ kind: "gbp" | "candidate"; distance: number } | null>`

- [ ] **Step 1: Failing tests** — `context.test.ts`

```ts
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findUnique: jest.fn() },
    photoCandidate: { findMany: jest.fn() },
    photoAutomationConfig: { update: jest.fn() },
  },
}));
jest.mock("@/lib/google-drive", () => ({ isDriveConfigured: () => true, extractFolderIdFromUrl: (u: string) => u.split("/").pop() }));
jest.mock("@/lib/gbp/linkage", () => ({ getClientGbpLocationNames: jest.fn().mockResolvedValue(["accounts/1/locations/2"]) }));
jest.mock("@/lib/photos/config", () => ({
  ...jest.requireActual("@/lib/photos/config"),
  getOrCreatePhotoConfig: jest.fn(),
}));
jest.mock("@/lib/photos/drive", () => ({
  findChildFolder: jest.fn().mockResolvedValue("projPhotos"),
  ensureChildFolder: jest.fn().mockResolvedValue("opt"),
  listImagesRecursive: jest.fn(),
}));

import prisma from "@/lib/prisma";
import { getOrCreatePhotoConfig } from "@/lib/photos/config";
import { listImagesRecursive } from "@/lib/photos/drive";
import { buildRunContext } from "@/lib/photos/context";

const db = prisma as unknown as {
  clientAccount: { findUnique: jest.Mock };
  photoCandidate: { findMany: jest.Mock };
  photoAutomationConfig: { update: jest.Mock };
};
const cfg = { id: "c", maxPerRun: 5, autoPublish: false, photosFolderId: null, optimizedFolderId: null,
  geoPoints: [{ city: "Plano", state: "TX", lat: 1, lng: 2 }] };

beforeEach(() => {
  jest.clearAllMocks();
  (getOrCreatePhotoConfig as jest.Mock).mockResolvedValue(cfg);
  db.clientAccount.findUnique.mockResolvedValue({
    businessName: "Rise Up Garage Doors", services: "Garage Door Installation, Spring Replacement",
    clientDrive: null, project: { googleDriveFolderId: "root" },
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

it("blocks when there are no locations", async () => {
  (getOrCreatePhotoConfig as jest.Mock).mockResolvedValue({ ...cfg, geoPoints: [] });
  const ctx = await buildRunContext("cla_1");
  expect(ctx.blocked).toMatch(/locations/i);
  expect(listImagesRecursive).not.toHaveBeenCalled();
});

it("blocks when the client has no services", async () => {
  db.clientAccount.findUnique.mockResolvedValue({ businessName: "X", services: "", clientDrive: null, project: { googleDriveFolderId: "root" } });
  expect((await buildRunContext("cla_1")).blocked).toMatch(/services/i);
});
```

`compare.test.ts`:

```ts
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { photoCandidate: { findMany: jest.fn() } } }));
jest.mock("@/lib/gbp/api", () => ({ listMedia: jest.fn() }));
jest.mock("@/lib/photos/image", () => ({
  ...jest.requireActual("@/lib/photos/image"),
  dHash: jest.fn().mockResolvedValue("ffffffffffffffff"),
}));

import prisma from "@/lib/prisma";
import { listMedia } from "@/lib/gbp/api";
import { findDuplicate, __resetCompareCache } from "@/lib/photos/compare";

const db = prisma as unknown as { photoCandidate: { findMany: jest.Mock } };

beforeEach(() => { jest.clearAllMocks(); __resetCompareCache(); });

it("flags a near match against a pending/published candidate", async () => {
  db.photoCandidate.findMany.mockResolvedValue([{ dHash: "fffffffffffffff0" }]);
  (listMedia as jest.Mock).mockResolvedValue([]);
  expect(await findDuplicate("cla", "ffffffffffffffff", "loc")).toEqual({ kind: "candidate", distance: 4 });
});

it("flags a near match against a live GBP photo (hash cached per client)", async () => {
  db.photoCandidate.findMany.mockResolvedValue([]);
  (listMedia as jest.Mock).mockResolvedValue([{ name: "m", googleUrl: null, thumbnailUrl: "https://t" }]);
  jest.spyOn(global, "fetch").mockResolvedValue(new Response(Buffer.from("x")));
  expect(await findDuplicate("cla", "ffffffffffffffff", "loc")).toEqual({ kind: "gbp", distance: 0 });
  await findDuplicate("cla", "0000000000000000", "loc");
  expect(listMedia).toHaveBeenCalledTimes(1);
});

it("returns null when nothing is close", async () => {
  db.photoCandidate.findMany.mockResolvedValue([{ dHash: "0000000000000000" }]);
  (listMedia as jest.Mock).mockResolvedValue([]);
  expect(await findDuplicate("cla", "ffffffffffffffff", "loc")).toBeNull();
});
```

- [ ] **Step 2: Run both** → FAIL.

- [ ] **Step 3: Implement** `src/lib/photos/context.ts`

```ts
import type { PhotoAutomationConfig } from "@prisma/client";
import prisma from "@/lib/prisma";
import { isDriveConfigured, extractFolderIdFromUrl } from "@/lib/google-drive";
import { getClientGbpLocationNames } from "@/lib/gbp/linkage";
import { getOrCreatePhotoConfig, parseGeoPoints, parseServices, type GeoPoint } from "@/lib/photos/config";
import { findChildFolder, ensureChildFolder, listImagesRecursive } from "@/lib/photos/drive";
import { slugify } from "@/lib/photos/naming";

export const MAX_CANDIDATES = 40;
export const OPTIMIZED_FOLDER_NAME = "Optimized Photos";

export type RunCandidate = {
  sourceFileId: string; name: string; folderPath: string; createdTime: string;
  held?: { score: number; runsHeld: number };
};

export type RunContext = {
  blocked: string | null;
  clientName: string;
  clientSlug: string;
  services: string[];
  geoPoints: GeoPoint[];
  maxPerRun: number;
  autoPublish: boolean;
  photosFolderId: string | null;
  optimizedFolderId: string | null;
  gbpLocationName: string | null;
  candidates: RunCandidate[];
};

async function loadClient(clientAccountId: string) {
  return prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { businessName: true, services: true, clientDrive: true, project: { select: { googleDriveFolderId: true } } },
  });
}

/** Configured folder → "Project Photos" under the project folder → the project folder → the client's Drive link. */
export async function resolvePhotosFolder(clientAccountId: string, config: PhotoAutomationConfig): Promise<string | null> {
  if (config.photosFolderId) return config.photosFolderId;
  const client = await loadClient(clientAccountId);
  const root = client?.project?.googleDriveFolderId ?? (client?.clientDrive ? extractFolderIdFromUrl(client.clientDrive) : null);
  if (!root) return null;
  return (await findChildFolder(root, "Project Photos")) ?? root;
}

export async function buildRunContext(clientAccountId: string): Promise<RunContext> {
  const [client, config] = await Promise.all([loadClient(clientAccountId), getOrCreatePhotoConfig(clientAccountId)]);
  const base: RunContext = {
    blocked: null,
    clientName: client?.businessName ?? "",
    clientSlug: slugify(client?.businessName ?? ""),
    services: parseServices(client?.services),
    geoPoints: parseGeoPoints(config.geoPoints),
    maxPerRun: config.maxPerRun,
    autoPublish: config.autoPublish,
    photosFolderId: null,
    optimizedFolderId: config.optimizedFolderId,
    gbpLocationName: null,
    candidates: [],
  };
  const block = (reason: string): RunContext => ({ ...base, blocked: reason });

  if (!client) return block("Client not found");
  if (!isDriveConfigured()) return block("Google Drive is not configured in MagnetOS");
  if (base.services.length === 0) return block("No services on the client record (Clients page → services)");
  if (base.geoPoints.length === 0) return block("No locations set (Automations → Photo Optimization → Clients → Photo settings)");
  const [gbpLocationName] = await getClientGbpLocationNames(clientAccountId);
  if (!gbpLocationName) return block("No GBP location linked to this client (Tools → GBP)");
  const photosFolderId = await resolvePhotosFolder(clientAccountId, config);
  if (!photosFolderId) return block("No Drive folder for this client (set the project's Drive folder or Photo settings → photos folder)");

  const optimizedFolderId = config.optimizedFolderId ?? (await ensureChildFolder(photosFolderId, OPTIMIZED_FOLDER_NAME));
  if (optimizedFolderId !== config.optimizedFolderId || photosFolderId !== config.photosFolderId) {
    await prisma.photoAutomationConfig.update({ where: { id: config.id }, data: { optimizedFolderId, photosFolderId } });
  }

  const [images, known] = await Promise.all([
    listImagesRecursive(photosFolderId, optimizedFolderId),
    prisma.photoCandidate.findMany({
      where: { clientAccountId },
      select: { sourceFileId: true, status: true, score: true, runsHeld: true },
    }),
  ]);
  const byId = new Map(known.map((k) => [k.sourceFileId, k]));
  const candidates: RunCandidate[] = images
    .filter((img) => {
      const k = byId.get(img.id);
      return !k || k.status === "HELD";
    })
    .sort((a, b) => a.createdTime.localeCompare(b.createdTime))
    .slice(0, MAX_CANDIDATES)
    .map((img) => {
      const k = byId.get(img.id);
      return {
        sourceFileId: img.id, name: img.name, folderPath: img.folderPath, createdTime: img.createdTime,
        ...(k ? { held: { score: k.score ?? 0, runsHeld: k.runsHeld } } : {}),
      };
    });

  return { ...base, photosFolderId, optimizedFolderId, gbpLocationName, candidates };
}
```

`src/lib/photos/compare.ts`:

```ts
import prisma from "@/lib/prisma";
import { listMedia } from "@/lib/gbp/api";
import { dHash, hamming, DUP_THRESHOLD } from "@/lib/photos/image";

const TTL_MS = 60 * 60 * 1000;
const gbpCache = new Map<string, { at: number; hashes: string[] }>();

/** Test-only reset. */
export function __resetCompareCache() { gbpCache.clear(); }

async function gbpHashes(clientAccountId: string, locationName: string): Promise<string[]> {
  const hit = gbpCache.get(clientAccountId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.hashes;
  const media = await listMedia(locationName);
  const hashes: string[] = [];
  for (const m of media) {
    const url = m.thumbnailUrl ?? m.googleUrl;
    if (!url) continue;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (res.ok) hashes.push(await dHash(Buffer.from(await res.arrayBuffer())));
    } catch {
      // One unreachable thumbnail shouldn't fail the whole check.
    }
  }
  gbpCache.set(clientAccountId, { at: Date.now(), hashes });
  return hashes;
}

export async function findDuplicate(
  clientAccountId: string,
  hash: string,
  gbpLocationName: string | null
): Promise<{ kind: "gbp" | "candidate"; distance: number } | null> {
  const rows = await prisma.photoCandidate.findMany({
    where: { clientAccountId, status: { in: ["PENDING_APPROVAL", "PUBLISHING", "PUBLISHED", "PARTIAL"] }, dHash: { not: null } },
    select: { dHash: true },
  });
  let best: { kind: "gbp" | "candidate"; distance: number } | null = null;
  for (const r of rows) {
    const d = hamming(hash, r.dHash!);
    if (d <= DUP_THRESHOLD && (!best || d < best.distance)) best = { kind: "candidate", distance: d };
  }
  if (gbpLocationName) {
    for (const h of await gbpHashes(clientAccountId, gbpLocationName)) {
      const d = hamming(hash, h);
      if (d <= DUP_THRESHOLD && (!best || d < best.distance)) best = { kind: "gbp", distance: d };
    }
  }
  return best;
}
```

- [ ] **Step 4: Run both** → PASS. `tsc` clean.
- [ ] **Step 5: Commit (only if asked)** — `feat(photos): run context + duplicate compare set`

---

### Task 8: WordPress client

**Files:**
- Create: `src/lib/wordpress/client.ts`
- Test: `src/lib/wordpress/__tests__/client.test.ts`

**Interfaces:**
- Produces:
  - `type WpCreds = { siteUrl: string; username: string; appPassword: string }`
  - `insertImageIntoFirstGallery(raw: string, img: { id: number; url: string; alt: string }): string | null` (pure; null = no modern gallery block)
  - `wpUploadMedia(creds: WpCreds, bytes: Buffer, filename: string, meta: { altText: string; caption: string; title: string }): Promise<{ id: number; url: string }>`
  - `wpAddToGallery(creds: WpCreds, pageId: number, img: { id: number; url: string; alt: string }): Promise<{ ok: true } | { ok: false; reason: string }>`
  - `wpTestConnection(creds: WpCreds, pageId?: number | null): Promise<{ ok: true; user: string; pageTitle?: string } | { ok: false; error: string }>`

- [ ] **Step 1: Failing tests**

```ts
import { insertImageIntoFirstGallery, wpUploadMedia, wpAddToGallery } from "@/lib/wordpress/client";

const GALLERY = `<!-- wp:paragraph --><p>Hi</p><!-- /wp:paragraph -->
<!-- wp:gallery {"linkTo":"none"} -->
<figure class="wp-block-gallery has-nested-images columns-default is-cropped"><!-- wp:image {"id":1} -->
<figure class="wp-block-image"><img src="https://x/1.jpg" alt="" class="wp-image-1"/></figure>
<!-- /wp:image --></figure>
<!-- /wp:gallery -->`;

const creds = { siteUrl: "https://site.com", username: "u", appPassword: "p w" };

describe("wordpress", () => {
  it("appends an image block inside the first gallery", () => {
    const out = insertImageIntoFirstGallery(GALLERY, { id: 9, url: "https://x/9.jpg", alt: 'Repair in "Plano"' })!;
    const gallery = out.slice(out.indexOf("<!-- wp:gallery"));
    expect(gallery.indexOf('"id":9')).toBeGreaterThan(gallery.indexOf('"id":1'));
    expect(gallery.indexOf('"id":9')).toBeLessThan(gallery.indexOf("<!-- /wp:gallery -->"));
    expect(out).toContain('alt="Repair in &quot;Plano&quot;"');
  });

  it("returns null without a gallery block or with a legacy gallery", () => {
    expect(insertImageIntoFirstGallery("<p>none</p>", { id: 1, url: "u", alt: "" })).toBeNull();
    expect(insertImageIntoFirstGallery('<!-- wp:gallery {"ids":[1,2]} --><ul></ul><!-- /wp:gallery -->', { id: 1, url: "u", alt: "" })).toBeNull();
  });

  it("uploads media then sets alt/caption/title with basic auth", async () => {
    const f = jest.spyOn(global, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 42, source_url: "https://site.com/a.jpg" }), { status: 201 }))
      .mockResolvedValueOnce(new Response("{}", { status: 200 }));
    const out = await wpUploadMedia(creds, Buffer.from("x"), "a.jpg", { altText: "Alt", caption: "Cap", title: "a" });
    expect(out).toEqual({ id: 42, url: "https://site.com/a.jpg" });
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://site.com/wp-json/wp/v2/media");
    expect((init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from("u:p w").toString("base64")}`);
    expect(JSON.parse(f.mock.calls[1][1]!.body as string)).toEqual({ alt_text: "Alt", caption: "Cap", title: "a" });
    f.mockRestore();
  });

  it("reports no gallery block without touching the page", async () => {
    const f = jest.spyOn(global, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ content: { raw: "<p>none</p>" } }), { status: 200 })
    );
    expect(await wpAddToGallery(creds, 5, { id: 1, url: "u", alt: "" })).toEqual({ ok: false, reason: "No gallery block found on the page" });
    expect(f).toHaveBeenCalledTimes(1);
    f.mockRestore();
  });
});
```

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Implement** `src/lib/wordpress/client.ts`

```ts
// Minimal WordPress REST client (application-password Basic auth). Used by the
// photo automation to add optimized photos to a client's media library and
// the first Gutenberg gallery on a chosen page. Never restructures a page:
// no modern gallery block → we leave the page alone and report it.

export type WpCreds = { siteUrl: string; username: string; appPassword: string };

function headers(creds: WpCreds, extra: Record<string, string> = {}): Record<string, string> {
  return {
    Authorization: `Basic ${Buffer.from(`${creds.username}:${creds.appPassword}`).toString("base64")}`,
    ...extra,
  };
}

async function wpFetch(creds: WpCreds, path: string, init: RequestInit & { headers?: Record<string, string> } = {}) {
  const res = await fetch(`${creds.siteUrl}/wp-json/wp/v2${path}`, {
    ...init,
    headers: headers(creds, init.headers ?? {}),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`WordPress ${res.status}: ${body.slice(0, 200)}`);
  }
  return res;
}

const escAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

export function insertImageIntoFirstGallery(raw: string, img: { id: number; url: string; alt: string }): string | null {
  const open = raw.indexOf("<!-- wp:gallery");
  if (open === -1) return null;
  const openEnd = raw.indexOf("-->", open);
  if (/"ids"\s*:/.test(raw.slice(open, openEnd))) return null; // legacy (pre-5.9) gallery
  const close = raw.indexOf("<!-- /wp:gallery -->", open);
  if (close === -1) return null;
  const figureClose = raw.lastIndexOf("</figure>", close);
  if (figureClose <= openEnd) return null;
  const block =
    `<!-- wp:image {"id":${img.id},"sizeSlug":"large","linkDestination":"none"} -->\n` +
    `<figure class="wp-block-image size-large"><img src="${escAttr(img.url)}" alt="${escAttr(img.alt)}" class="wp-image-${img.id}"/></figure>\n` +
    `<!-- /wp:image -->`;
  return raw.slice(0, figureClose) + block + raw.slice(figureClose);
}

export async function wpUploadMedia(
  creds: WpCreds,
  bytes: Buffer,
  filename: string,
  meta: { altText: string; caption: string; title: string }
): Promise<{ id: number; url: string }> {
  const res = await wpFetch(creds, "/media", {
    method: "POST",
    headers: { "Content-Type": "image/jpeg", "Content-Disposition": `attachment; filename="${filename}"` },
    body: new Uint8Array(bytes),
  });
  const j = (await res.json()) as { id: number; source_url: string };
  await wpFetch(creds, `/media/${j.id}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ alt_text: meta.altText, caption: meta.caption, title: meta.title }),
  });
  return { id: j.id, url: j.source_url };
}

export async function wpAddToGallery(
  creds: WpCreds,
  pageId: number,
  img: { id: number; url: string; alt: string }
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const page = (await (await wpFetch(creds, `/pages/${pageId}?context=edit`)).json()) as { content?: { raw?: string } };
  const next = insertImageIntoFirstGallery(page.content?.raw ?? "", img);
  if (!next) return { ok: false, reason: "No gallery block found on the page" };
  await wpFetch(creds, `/pages/${pageId}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content: next }),
  });
  return { ok: true };
}

export async function wpTestConnection(
  creds: WpCreds,
  pageId?: number | null
): Promise<{ ok: true; user: string; pageTitle?: string } | { ok: false; error: string }> {
  try {
    const me = (await (await wpFetch(creds, "/users/me?context=edit")).json()) as { name?: string };
    if (!pageId) return { ok: true, user: me.name ?? creds.username };
    const page = (await (await wpFetch(creds, `/pages/${pageId}?context=edit`)).json()) as {
      title?: { raw?: string }; content?: { raw?: string };
    };
    if (!insertImageIntoFirstGallery(page.content?.raw ?? "", { id: 0, url: "", alt: "" }))
      return { ok: false, error: `Connected, but page ${pageId} has no gallery block` };
    return { ok: true, user: me.name ?? creds.username, pageTitle: page.title?.raw };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
```

- [ ] **Step 4: Run** → PASS. `tsc` clean.
- [ ] **Step 5: Commit (only if asked)** — `feat(wordpress): media upload + gallery insert client`

---

### Task 9: Publishing

**Files:**
- Create: `src/lib/photos/publish.ts`
- Test: `src/lib/photos/__tests__/publish.test.ts`

**Interfaces:**
- Consumes: `uploadMedia` (`@/lib/gbp/api`), `driveDirectUrl` (`@/lib/gbp/media`), `isGbpConfigured` (`@/lib/gbp/oauth`), `getClientGbpLocationNames`, `getOrCreatePhotoConfig` + `getWpCreds` (Task 6), `fetchFullImage` (Task 4), `wpUploadMedia` + `wpAddToGallery` (Task 8).
- Produces: `publishPhotoCandidate(id: string, opts: { userId?: string; auto?: boolean }): Promise<{ ok: true; status: "PUBLISHED" | "PARTIAL" | "FAILED" } | { ok: false; error: string }>`

- [ ] **Step 1: Failing tests**

```ts
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { photoCandidate: { findUnique: jest.fn(), updateMany: jest.fn(), update: jest.fn().mockResolvedValue({}) } },
}));
jest.mock("@/lib/gbp/oauth", () => ({ isGbpConfigured: () => true }));
jest.mock("@/lib/gbp/api", () => ({ uploadMedia: jest.fn() }));
jest.mock("@/lib/gbp/media", () => ({ driveDirectUrl: (id: string) => `https://drive/${id}` }));
jest.mock("@/lib/gbp/linkage", () => ({ getClientGbpLocationNames: jest.fn().mockResolvedValue(["loc"]) }));
jest.mock("@/lib/photos/config", () => ({ getOrCreatePhotoConfig: jest.fn(), getWpCreds: jest.fn() }));
jest.mock("@/lib/photos/drive", () => ({ fetchFullImage: jest.fn().mockResolvedValue(Buffer.from("jpg")) }));
jest.mock("@/lib/wordpress/client", () => ({ wpUploadMedia: jest.fn(), wpAddToGallery: jest.fn() }));

import prisma from "@/lib/prisma";
import { uploadMedia } from "@/lib/gbp/api";
import { getOrCreatePhotoConfig, getWpCreds } from "@/lib/photos/config";
import { wpUploadMedia, wpAddToGallery } from "@/lib/wordpress/client";
import { publishPhotoCandidate } from "@/lib/photos/publish";

const db = prisma as unknown as { photoCandidate: { findUnique: jest.Mock; updateMany: jest.Mock; update: jest.Mock } };
const row = { id: "p1", clientAccountId: "cla", status: "PENDING_APPROVAL", optimizedFileId: "opt1",
  filename: "a.jpg", altText: "Alt", caption: "Cap", gbpMediaName: null, wpMediaId: null };

beforeEach(() => {
  jest.clearAllMocks();
  db.photoCandidate.findUnique.mockResolvedValue(row);
  db.photoCandidate.updateMany.mockResolvedValue({ count: 1 });
  (getOrCreatePhotoConfig as jest.Mock).mockResolvedValue({ wpGalleryPageId: 5 });
});

const lastData = () => db.photoCandidate.update.mock.calls.at(-1)[0].data;

it("publishes to GBP only when WordPress isn't configured", async () => {
  (getWpCreds as jest.Mock).mockReturnValue(null);
  (uploadMedia as jest.Mock).mockResolvedValue("loc/media/1");
  expect(await publishPhotoCandidate("p1", { userId: "u1" })).toEqual({ ok: true, status: "PUBLISHED" });
  expect(uploadMedia).toHaveBeenCalledWith("loc", "https://drive/opt1");
  expect(lastData()).toEqual(expect.objectContaining({ status: "PUBLISHED", gbpMediaName: "loc/media/1", decidedByUserId: "u1" }));
});

it("is PARTIAL when GBP works but WordPress fails", async () => {
  (getWpCreds as jest.Mock).mockReturnValue({ siteUrl: "https://s", username: "u", appPassword: "p" });
  (uploadMedia as jest.Mock).mockResolvedValue("loc/media/1");
  (wpUploadMedia as jest.Mock).mockRejectedValue(new Error("WordPress 401"));
  expect(await publishPhotoCandidate("p1", {})).toEqual({ ok: true, status: "PARTIAL" });
  expect(lastData()).toEqual(expect.objectContaining({ wpError: "WordPress 401" }));
});

it("keeps media in the library and notes a missing gallery block", async () => {
  (getWpCreds as jest.Mock).mockReturnValue({ siteUrl: "https://s", username: "u", appPassword: "p" });
  (uploadMedia as jest.Mock).mockResolvedValue("loc/media/1");
  (wpUploadMedia as jest.Mock).mockResolvedValue({ id: 7, url: "https://s/a.jpg" });
  (wpAddToGallery as jest.Mock).mockResolvedValue({ ok: false, reason: "No gallery block found on the page" });
  expect(await publishPhotoCandidate("p1", {})).toEqual({ ok: true, status: "PUBLISHED" });
  expect(lastData()).toEqual(expect.objectContaining({ wpMediaId: 7, wpUrl: "https://s/a.jpg", wpError: "No gallery block found on the page" }));
});

it("skips targets already done on retry and refuses when the claim is lost", async () => {
  db.photoCandidate.findUnique.mockResolvedValue({ ...row, status: "PARTIAL", gbpMediaName: "done" });
  (getWpCreds as jest.Mock).mockReturnValue(null);
  await publishPhotoCandidate("p1", {});
  expect(uploadMedia).not.toHaveBeenCalled();

  db.photoCandidate.updateMany.mockResolvedValue({ count: 0 });
  expect(await publishPhotoCandidate("p1", {})).toEqual({ ok: false, error: "Photo is already being published" });
});
```

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Implement** `src/lib/photos/publish.ts`

```ts
import prisma from "@/lib/prisma";
import { isGbpConfigured } from "@/lib/gbp/oauth";
import { uploadMedia } from "@/lib/gbp/api";
import { driveDirectUrl } from "@/lib/gbp/media";
import { getClientGbpLocationNames } from "@/lib/gbp/linkage";
import { getOrCreatePhotoConfig, getWpCreds } from "@/lib/photos/config";
import { fetchFullImage } from "@/lib/photos/drive";
import { wpUploadMedia, wpAddToGallery } from "@/lib/wordpress/client";

const PUBLISHABLE = ["PENDING_APPROVAL", "PARTIAL", "FAILED"] as const;
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Publish one optimized photo to GBP + (when configured) WordPress. Atomic
 * PUBLISHING claim so an approve click and an auto-publish can't double-post.
 * Retries skip whichever target already succeeded.
 */
export async function publishPhotoCandidate(
  id: string,
  opts: { userId?: string; auto?: boolean }
): Promise<{ ok: true; status: "PUBLISHED" | "PARTIAL" | "FAILED" } | { ok: false; error: string }> {
  if (!isGbpConfigured()) return { ok: false, error: "GBP is not configured" };
  const c = await prisma.photoCandidate.findUnique({ where: { id } });
  if (!c) return { ok: false, error: "Photo not found" };
  if (!c.optimizedFileId) return { ok: false, error: "Photo has no optimized file" };

  const claim = await prisma.photoCandidate.updateMany({
    where: { id, status: { in: [...PUBLISHABLE] } },
    data: { status: "PUBLISHING" },
  });
  if (claim.count !== 1) return { ok: false, error: "Photo is already being published" };

  const data: Record<string, unknown> = {};
  let gbpOk = !!c.gbpMediaName;
  if (!gbpOk) {
    try {
      const [location] = await getClientGbpLocationNames(c.clientAccountId);
      if (!location) throw new Error("No GBP location linked");
      data.gbpLocationName = location;
      data.gbpMediaName = await uploadMedia(location, driveDirectUrl(c.optimizedFileId));
      data.gbpError = null;
      gbpOk = true;
    } catch (e) {
      data.gbpError = msg(e);
    }
  }

  const config = await getOrCreatePhotoConfig(c.clientAccountId);
  const creds = getWpCreds(config);
  let wpOk = !creds || !!c.wpMediaId;
  if (creds && !c.wpMediaId) {
    try {
      const bytes = await fetchFullImage(c.optimizedFileId);
      const media = await wpUploadMedia(creds, bytes, c.filename ?? `${c.id}.jpg`, {
        altText: c.altText ?? "", caption: c.caption ?? "", title: (c.filename ?? "").replace(/\.jpe?g$/i, ""),
      });
      data.wpMediaId = media.id;
      data.wpUrl = media.url;
      data.wpError = null;
      wpOk = true;
      if (config.wpGalleryPageId) {
        const g = await wpAddToGallery(creds, config.wpGalleryPageId, { id: media.id, url: media.url, alt: c.altText ?? "" });
        if (!g.ok) data.wpError = g.reason; // media is live in the library; page untouched
      }
    } catch (e) {
      data.wpError = msg(e);
    }
  }

  const status = gbpOk && wpOk ? "PUBLISHED" : gbpOk || wpOk ? "PARTIAL" : "FAILED";
  await prisma.photoCandidate.update({
    where: { id },
    data: {
      ...data,
      status,
      ...(status !== "FAILED" ? { publishedAt: c.publishedAt ?? new Date() } : {}),
      ...(opts.userId ? { decidedByUserId: opts.userId } : {}),
      ...(opts.auto ? { autoPublished: true } : {}),
    },
  });
  return { ok: true, status };
}
```

- [ ] **Step 4: Run** → PASS. `tsc` clean.
- [ ] **Step 5: Commit (only if asked)** — `feat(photos): publish to GBP + WordPress with status matrix`

---

### Task 10: Submit batch

**Files:**
- Create: `src/lib/photos/submit.ts`
- Test: `src/lib/photos/__tests__/submit.test.ts`

**Interfaces:**
- Consumes: `buildRunContext` (Task 7), `fetchFullImage` + `uploadJpeg` + `listImagesRecursive` (Task 4), `optimizeImage` + `dHash` + `hamming` + `DUP_THRESHOLD` (Task 3), `allocateFilenames` (Task 2), `publishPhotoCandidate` (Task 9).
- Produces:
  - `type SubmitInput = { clientAccountId: string; picked: { sourceFileId: string; score: number; service: string; city: string; altText: string; caption: string; keywords: string }[]; held: { sourceFileId: string; score: number }[]; rejected: { sourceFileId: string; reason: "IDENTIFYING" | "NOT_WORK" | "LOW_QUALITY" | "DUPLICATE" }[] }`
  - `class PhotoSubmitError extends Error`
  - `submitPhotoBatch(input: SubmitInput): Promise<{ headline: string; counts: { picked: number; rejected: number; held: number; failed: number; published: number } }>`

- [ ] **Step 1: Failing tests**

```ts
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { photoCandidate: { findMany: jest.fn().mockResolvedValue([]), upsert: jest.fn(async ({ create }: { create: { sourceFileId: string } }) => ({ id: `row-${create.sourceFileId}` })) } },
}));
jest.mock("@/lib/photos/context", () => ({ buildRunContext: jest.fn() }));
jest.mock("@/lib/photos/drive", () => ({
  fetchFullImage: jest.fn().mockResolvedValue(Buffer.from("raw")),
  uploadJpeg: jest.fn(async (_b: Buffer, name: string) => `drive-${name}`),
  listImagesRecursive: jest.fn().mockResolvedValue([]),
}));
jest.mock("@/lib/photos/image", () => ({
  ...jest.requireActual("@/lib/photos/image"),
  optimizeImage: jest.fn().mockResolvedValue(Buffer.from("opt")),
  dHash: jest.fn(),
}));
jest.mock("@/lib/photos/publish", () => ({ publishPhotoCandidate: jest.fn().mockResolvedValue({ ok: true, status: "PUBLISHED" }) }));

import prisma from "@/lib/prisma";
import { buildRunContext } from "@/lib/photos/context";
import { dHash } from "@/lib/photos/image";
import { publishPhotoCandidate } from "@/lib/photos/publish";
import { submitPhotoBatch, PhotoSubmitError } from "@/lib/photos/submit";

const db = prisma as unknown as { photoCandidate: { findMany: jest.Mock; upsert: jest.Mock } };
const ctx = {
  blocked: null, clientName: "Rise Up", clientSlug: "rise-up", services: ["Garage Door Installation"],
  geoPoints: [{ city: "Plano", state: "TX", lat: 33, lng: -96.7 }], maxPerRun: 2, autoPublish: false,
  photosFolderId: "p", optimizedFolderId: "opt", gbpLocationName: "loc",
  candidates: [{ sourceFileId: "a" }, { sourceFileId: "b" }, { sourceFileId: "c" }, { sourceFileId: "d" }],
};
const pick = (id: string, score: number) => ({ sourceFileId: id, score, service: "garage door installation", city: "plano",
  altText: "Garage Door Installation in Plano, TX | Rise Up", caption: "New door.", keywords: "garage door, plano" });

beforeEach(() => { jest.clearAllMocks(); (buildRunContext as jest.Mock).mockResolvedValue(ctx); });

it("optimizes, names, stores picks as pending; stores held + rejected", async () => {
  (dHash as jest.Mock).mockResolvedValueOnce("ffffffffffffffff").mockResolvedValueOnce("0000000000000000");
  const out = await submitPhotoBatch({
    clientAccountId: "cla", picked: [pick("a", 9), pick("b", 8)], held: [{ sourceFileId: "c", score: 6 }],
    rejected: [{ sourceFileId: "d", reason: "IDENTIFYING" }],
  });
  expect(out.headline).toBe("OK — 2 picked (awaiting approval) · 1 rejected · 1 held");
  const creates = db.photoCandidate.upsert.mock.calls.map(([a]) => a.create);
  expect(creates.find((c) => c.sourceFileId === "a")).toEqual(expect.objectContaining({
    status: "PENDING_APPROVAL", filename: "rise-up_garage-door-installation_plano-tx_01.jpg",
    optimizedFileId: "drive-rise-up_garage-door-installation_plano-tx_01.jpg", service: "Garage Door Installation",
    city: "Plano", state: "TX", lat: 33, lng: -96.7,
  }));
  expect(creates.find((c) => c.sourceFileId === "b").filename).toBe("rise-up_garage-door-installation_plano-tx_02.jpg");
  expect(creates.find((c) => c.sourceFileId === "c")).toEqual(expect.objectContaining({ status: "HELD", runsHeld: 1 }));
  expect(creates.find((c) => c.sourceFileId === "d")).toEqual(expect.objectContaining({ status: "REJECTED_AI", rejectReason: "IDENTIFYING" }));
  expect(publishPhotoCandidate).not.toHaveBeenCalled();
});

it("demotes an in-run near-duplicate (lower score) to DUPLICATE", async () => {
  (dHash as jest.Mock).mockResolvedValue("ffffffffffffffff");
  const out = await submitPhotoBatch({ clientAccountId: "cla", picked: [pick("a", 9), pick("b", 8)], held: [], rejected: [] });
  expect(out.counts).toEqual(expect.objectContaining({ picked: 1, rejected: 1 }));
  const b = db.photoCandidate.upsert.mock.calls.map(([a]) => a.create).find((c) => c.sourceFileId === "b");
  expect(b).toEqual(expect.objectContaining({ status: "REJECTED_AI", rejectReason: "DUPLICATE" }));
});

it("auto-publishes when the client allows it", async () => {
  (buildRunContext as jest.Mock).mockResolvedValue({ ...ctx, autoPublish: true });
  (dHash as jest.Mock).mockResolvedValue("ffffffffffffffff");
  const out = await submitPhotoBatch({ clientAccountId: "cla", picked: [pick("a", 9)], held: [], rejected: [] });
  expect(publishPhotoCandidate).toHaveBeenCalledWith("row-a", { auto: true });
  expect(out.headline).toBe("OK — 1 picked (auto-published) · 0 rejected · 0 held");
});

it("rejects unknown services/cities, too many picks, and a blocked context", async () => {
  await expect(submitPhotoBatch({ clientAccountId: "cla", picked: [{ ...pick("a", 9), city: "Austin" }], held: [], rejected: [] }))
    .rejects.toThrow(/Plano, TX/);
  await expect(submitPhotoBatch({ clientAccountId: "cla", picked: [{ ...pick("a", 9), service: "Roofing" }], held: [], rejected: [] }))
    .rejects.toThrow(PhotoSubmitError);
  await expect(submitPhotoBatch({ clientAccountId: "cla", picked: [pick("a", 9), pick("b", 8), pick("c", 7)], held: [], rejected: [] }))
    .rejects.toThrow(/at most 2/);
  (buildRunContext as jest.Mock).mockResolvedValue({ ...ctx, blocked: "No locations" });
  await expect(submitPhotoBatch({ clientAccountId: "cla", picked: [], held: [], rejected: [] })).rejects.toThrow("No locations");
});

it("ignores ids that are not current candidates (idempotent re-submit)", async () => {
  (dHash as jest.Mock).mockResolvedValue("ffffffffffffffff");
  await submitPhotoBatch({ clientAccountId: "cla", picked: [pick("zzz", 9)], held: [], rejected: [{ sourceFileId: "yyy", reason: "NOT_WORK" }] });
  expect(db.photoCandidate.upsert).not.toHaveBeenCalled();
});

it("records a FAILED row when optimizing one photo throws, and keeps going", async () => {
  const { fetchFullImage } = jest.requireMock("@/lib/photos/drive");
  (fetchFullImage as jest.Mock).mockRejectedValueOnce(new Error("HEIC photo has no Drive rendition yet"));
  (dHash as jest.Mock).mockResolvedValue("0000000000000000");
  const out = await submitPhotoBatch({ clientAccountId: "cla", picked: [pick("a", 9), pick("b", 8)], held: [], rejected: [] });
  expect(out.counts.failed).toBe(1);
  expect(out.headline).toBe("OK — 1 picked (awaiting approval) · 0 rejected · 0 held · 1 failed");
});
```

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Implement** `src/lib/photos/submit.ts`

```ts
import type { PhotoRejectReason } from "@prisma/client";
import prisma from "@/lib/prisma";
import { buildRunContext } from "@/lib/photos/context";
import { fetchFullImage, uploadJpeg, listImagesRecursive } from "@/lib/photos/drive";
import { optimizeImage, dHash, hamming, DUP_THRESHOLD } from "@/lib/photos/image";
import { allocateFilenames } from "@/lib/photos/naming";
import { publishPhotoCandidate } from "@/lib/photos/publish";

export class PhotoSubmitError extends Error {}

export type SubmitInput = {
  clientAccountId: string;
  picked: { sourceFileId: string; score: number; service: string; city: string; altText: string; caption: string; keywords: string }[];
  held: { sourceFileId: string; score: number }[];
  rejected: { sourceFileId: string; reason: PhotoRejectReason }[];
};

const clean = (s: string) => s.replace(/[\u2013\u2014]/g, ",").trim();

export async function submitPhotoBatch(input: SubmitInput) {
  const ctx = await buildRunContext(input.clientAccountId);
  if (ctx.blocked) throw new PhotoSubmitError(ctx.blocked);

  const current = new Map(ctx.candidates.map((c) => [c.sourceFileId, c]));
  const picked = input.picked.filter((p) => current.has(p.sourceFileId)).sort((a, b) => b.score - a.score);
  if (picked.length > ctx.maxPerRun) throw new PhotoSubmitError(`Pick at most ${ctx.maxPerRun} photos`);

  // Validate + resolve service / city against the client's lists.
  const resolved = picked.map((p) => {
    const service = ctx.services.find((s) => s.toLowerCase() === p.service.trim().toLowerCase());
    if (!service) throw new PhotoSubmitError(`Unknown service "${p.service}". Use one of: ${ctx.services.join(", ")}`);
    const geo = ctx.geoPoints.find((g) => g.city.toLowerCase() === p.city.trim().toLowerCase());
    if (!geo) throw new PhotoSubmitError(`Unknown city "${p.city}". Use one of: ${ctx.geoPoints.map((g) => `${g.city}, ${g.state}`).join("; ")}`);
    return { ...p, service, geo };
  });

  // Optimize (highest score first) + in-run dedupe.
  type Ready = (typeof resolved)[number] & { buf: Buffer; hash: string };
  const ready: Ready[] = [];
  const dupes: string[] = [];
  const failed: { sourceFileId: string; error: string }[] = [];
  for (const p of resolved) {
    try {
      const buf = await optimizeImage(await fetchFullImage(p.sourceFileId), { lat: p.geo.lat, lng: p.geo.lng });
      const hash = await dHash(buf);
      if (ready.some((r) => hamming(r.hash, hash) <= DUP_THRESHOLD)) dupes.push(p.sourceFileId);
      else ready.push({ ...p, buf, hash });
    } catch (e) {
      failed.push({ sourceFileId: p.sourceFileId, error: e instanceof Error ? e.message : String(e) });
    }
  }

  // Filenames continue from existing candidates + whatever is already in the Optimized folder.
  const [rows, files] = await Promise.all([
    prisma.photoCandidate.findMany({ where: { clientAccountId: input.clientAccountId, filename: { not: null } }, select: { filename: true } }),
    ctx.optimizedFolderId ? listImagesRecursive(ctx.optimizedFolderId, null, 0) : Promise.resolve([]),
  ]);
  const names = allocateFilenames(
    ready.map((r) => ({ key: r.sourceFileId, service: r.service, city: r.geo.city, state: r.geo.state })),
    ctx.clientSlug,
    [...rows.map((r) => r.filename!), ...files.map((f) => f.name)]
  );

  const key = (sourceFileId: string) => ({ clientAccountId_sourceFileId: { clientAccountId: input.clientAccountId, sourceFileId } });
  const upsert = (sourceFileId: string, data: Record<string, unknown>) =>
    prisma.photoCandidate.upsert({
      where: key(sourceFileId),
      create: { clientAccountId: input.clientAccountId, sourceFileId, sourceName: current.get(sourceFileId)?.name, ...data } as never,
      update: data,
    });

  const pendingIds: string[] = [];
  for (const r of ready) {
    const filename = names.get(r.sourceFileId)!;
    try {
      const optimizedFileId = await uploadJpeg(r.buf, filename, ctx.optimizedFolderId!);
      const row = await upsert(r.sourceFileId, {
        status: "PENDING_APPROVAL", rejectReason: null, score: r.score, service: r.service, city: r.geo.city, state: r.geo.state,
        lat: r.geo.lat, lng: r.geo.lng, filename, optimizedFileId, dHash: r.hash, gbpLocationName: ctx.gbpLocationName,
        altText: clean(r.altText), caption: clean(r.caption), keywords: clean(r.keywords), error: null,
      });
      pendingIds.push(row.id);
    } catch (e) {
      failed.push({ sourceFileId: r.sourceFileId, error: e instanceof Error ? e.message : String(e) });
    }
  }
  for (const f of failed) await upsert(f.sourceFileId, { status: "FAILED", error: f.error });
  for (const id of dupes) await upsert(id, { status: "REJECTED_AI", rejectReason: "DUPLICATE" });

  const rejected = input.rejected.filter((r) => current.has(r.sourceFileId));
  for (const r of rejected) await upsert(r.sourceFileId, { status: "REJECTED_AI", rejectReason: r.reason });

  const held = input.held.filter((h) => current.has(h.sourceFileId));
  for (const h of held) {
    const prev = current.get(h.sourceFileId)?.held?.runsHeld ?? 0;
    await upsert(h.sourceFileId, { status: "HELD", score: h.score, runsHeld: prev + 1 });
  }

  let published = 0;
  if (ctx.autoPublish) {
    for (const id of pendingIds) {
      const res = await publishPhotoCandidate(id, { auto: true });
      if (res.ok && res.status !== "FAILED") published += 1;
    }
  }

  const counts = { picked: pendingIds.length, rejected: rejected.length + dupes.length, held: held.length, failed: failed.length, published };
  const mode = ctx.autoPublish ? "auto-published" : "awaiting approval";
  const headline =
    `OK — ${counts.picked} picked${counts.picked ? ` (${mode})` : ""} · ${counts.rejected} rejected · ${counts.held} held` +
    (counts.failed ? ` · ${counts.failed} failed` : "");
  return { headline, counts };
}
```

Note: the `0 picked` headline has no mode suffix (`OK — 0 picked · 3 rejected · 1 held`), matching the spec. The first test's expectation includes the suffix because 2 were picked.

- [ ] **Step 4: Run** → PASS. `tsc` clean.
- [ ] **Step 5: Commit (only if asked)** — `feat(photos): submit batch (validate, dedupe, optimize, store, auto-publish)`

---

### Task 11: MCP tools

**Files:**
- Create: `src/lib/photos/mcp-tools.ts`
- Modify: `src/app/api/mcp/route.ts` (import + call `registerPhotoTools(server)` next to `registerGhlTools(server)` at ~line 1245), `src/components/admin/api-docs-content.tsx` (add the 3 tools to the grid, bump the count badge 39 → 42), `CLAUDE.md` (MCP section tool list + count)
- Test: `src/lib/photos/__tests__/mcp-tools.test.ts`

**Interfaces:**
- Consumes: `buildRunContext` (Task 7), `fetchPreview` (Task 4), `dHash` (Task 3), `findDuplicate` (Task 7), `submitPhotoBatch` + `PhotoSubmitError` (Task 10).
- Produces: `registerPhotoTools(server: McpServer): void` registering `photo_run_context`, `photo_preview`, `photo_submit`.

- [ ] **Step 1: Failing test** (capture handlers with a fake server)

```ts
jest.mock("@/lib/photos/context", () => ({ buildRunContext: jest.fn() }));
jest.mock("@/lib/photos/drive", () => ({ fetchPreview: jest.fn().mockResolvedValue(Buffer.from("jpeg")) }));
jest.mock("@/lib/photos/image", () => ({ dHash: jest.fn().mockResolvedValue("abcd") }));
jest.mock("@/lib/photos/compare", () => ({ findDuplicate: jest.fn().mockResolvedValue({ kind: "gbp", distance: 3 }) }));
jest.mock("@/lib/photos/submit", () => {
  class PhotoSubmitError extends Error {}
  return { PhotoSubmitError, submitPhotoBatch: jest.fn() };
});

import { buildRunContext } from "@/lib/photos/context";
import { submitPhotoBatch, PhotoSubmitError } from "@/lib/photos/submit";
import { registerPhotoTools } from "@/lib/photos/mcp-tools";

type Handler = (args: Record<string, unknown>) => Promise<{ content: { type: string; text?: string; data?: string }[]; isError?: boolean }>;
const handlers: Record<string, Handler> = {};
registerPhotoTools({ tool: (name: string, _d: string, _s: unknown, h: Handler) => { handlers[name] = h; } } as never);

it("photo_run_context strips internal ids", async () => {
  (buildRunContext as jest.Mock).mockResolvedValue({ blocked: null, clientName: "X", clientSlug: "x", services: [], geoPoints: [],
    maxPerRun: 5, autoPublish: false, photosFolderId: "p", optimizedFolderId: "o", gbpLocationName: "loc", candidates: [] });
  const res = await handlers.photo_run_context({ clientAccountId: "cla" });
  const body = JSON.parse(res.content[0].text!);
  expect(body.photosFolderId).toBeUndefined();
  expect(body.maxPerRun).toBe(5);
});

it("photo_preview returns an image block plus duplicate info", async () => {
  (buildRunContext as jest.Mock).mockResolvedValue({ blocked: null, gbpLocationName: "loc", candidates: [{ sourceFileId: "f1" }] });
  const res = await handlers.photo_preview({ clientAccountId: "cla", sourceFileId: "f1" });
  expect(res.content[0]).toEqual({ type: "image", data: Buffer.from("jpeg").toString("base64"), mimeType: "image/jpeg" });
  expect(JSON.parse(res.content[1].text!)).toEqual({ dHash: "abcd", duplicateOf: { kind: "gbp", distance: 3 } });
});

it("photo_preview refuses files that aren't current candidates", async () => {
  (buildRunContext as jest.Mock).mockResolvedValue({ blocked: null, gbpLocationName: "loc", candidates: [] });
  const res = await handlers.photo_preview({ clientAccountId: "cla", sourceFileId: "nope" });
  expect(res.isError).toBe(true);
});

it("photo_submit maps validation errors to tool errors", async () => {
  (submitPhotoBatch as jest.Mock).mockRejectedValue(new PhotoSubmitError('Unknown city "Austin"'));
  const res = await handlers.photo_submit({ clientAccountId: "cla", picked: [], held: [], rejected: [] });
  expect(res.isError).toBe(true);
  expect(res.content[0].text).toContain("Austin");
});
```

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Implement** `src/lib/photos/mcp-tools.ts`

```ts
// Photo Optimization MCP tools — the agent's only interface to a client's
// photos. The agent judges; MagnetOS does every file operation.

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { buildRunContext } from "@/lib/photos/context";
import { fetchPreview } from "@/lib/photos/drive";
import { dHash } from "@/lib/photos/image";
import { findDuplicate } from "@/lib/photos/compare";
import { submitPhotoBatch, PhotoSubmitError } from "@/lib/photos/submit";

const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
const err = (message: string) => ({ content: [{ type: "text" as const, text: `Error: ${message}` }], isError: true });
const CLIENT = z.string().describe("ClientAccount id (the run's clientAccountId)");

export function registerPhotoTools(server: McpServer) {
  server.tool(
    "photo_run_context",
    "Photo Optimization: the client's services, locations, per-run limit, and the NEW Drive photos to judge this run (held photos include their earlier score).",
    { clientAccountId: CLIENT },
    async ({ clientAccountId }) => {
      try {
        const c = await buildRunContext(clientAccountId);
        return ok({
          blocked: c.blocked, clientName: c.clientName, services: c.services,
          locations: c.geoPoints.map((g) => `${g.city}, ${g.state}`),
          maxPerRun: c.maxPerRun, autoPublish: c.autoPublish, candidates: c.candidates,
        });
      } catch (e) {
        return err(e instanceof Error ? e.message : String(e));
      }
    }
  );

  server.tool(
    "photo_preview",
    "Photo Optimization: returns one candidate photo as an image to look at, plus duplicateOf (set when it nearly matches a photo already on GBP or already picked). Use size 2048 to look closer at house fronts, cars or signs.",
    {
      clientAccountId: CLIENT,
      sourceFileId: z.string().describe("A candidate's sourceFileId from photo_run_context"),
      size: z.union([z.literal(1024), z.literal(2048)]).optional().describe("Preview long edge in px (default 1024)"),
    },
    async ({ clientAccountId, sourceFileId, size = 1024 }) => {
      try {
        const ctx = await buildRunContext(clientAccountId);
        if (ctx.blocked) return err(ctx.blocked);
        if (!ctx.candidates.some((c) => c.sourceFileId === sourceFileId)) return err("Not a current candidate for this client");
        const img = await fetchPreview(sourceFileId, size);
        const hash = await dHash(img);
        const duplicateOf = await findDuplicate(clientAccountId, hash, ctx.gbpLocationName);
        return {
          content: [
            { type: "image" as const, data: img.toString("base64"), mimeType: "image/jpeg" },
            { type: "text" as const, text: JSON.stringify({ dHash: hash, duplicateOf }) },
          ],
        };
      } catch (e) {
        return err(e instanceof Error ? e.message : String(e));
      }
    }
  );

  server.tool(
    "photo_submit",
    "Photo Optimization: submit this run's decisions once. MagnetOS optimizes, geotags, renames and uploads the picks, then publishes them or queues them for approval. Returns the run headline.",
    {
      clientAccountId: CLIENT,
      picked: z.array(z.object({
        sourceFileId: z.string(), score: z.number().int().min(1).max(10),
        service: z.string().describe("Exactly one of the context's services"),
        city: z.string().describe("City name from the context's locations"),
        altText: z.string(), caption: z.string(), keywords: z.string(),
      })),
      held: z.array(z.object({ sourceFileId: z.string(), score: z.number().int().min(1).max(10) })),
      rejected: z.array(z.object({ sourceFileId: z.string(), reason: z.enum(["IDENTIFYING", "NOT_WORK", "LOW_QUALITY", "DUPLICATE"]) })),
    },
    async (args) => {
      try {
        return ok(await submitPhotoBatch(args));
      } catch (e) {
        if (e instanceof PhotoSubmitError) return err(e.message);
        return err(e instanceof Error ? e.message : String(e));
      }
    }
  );
}
```

`photo_preview` calls `buildRunContext` per photo (a Drive listing each time). Acceptable for ≤ 40 previews/month/client; if it proves slow, cache the context per client for 10 minutes inside `context.ts` (not in v1).

- [ ] **Step 4: Register** — in `src/app/api/mcp/route.ts` add `import { registerPhotoTools } from "@/lib/photos/mcp-tools";` beside the GHL import and `registerPhotoTools(server);` right after `registerGhlTools(server);`. Add the three tools to `api-docs-content.tsx` (same card shape as the neighbouring entries) and bump its count badge to 42. Update the MCP tool list + count in `CLAUDE.md`.

- [ ] **Step 5: Run** the test → PASS. `tsc` clean.
- [ ] **Step 6: Commit (only if asked)** — `feat(photos): photo_run_context / photo_preview / photo_submit MCP tools`

---

### Task 12: Server actions

**Files:**
- Create: `src/actions/photos.ts`
- Test: `src/actions/__tests__/photos.test.ts`

**Interfaces:**
- Consumes: `publishPhotoCandidate` (Task 9), `getOrCreatePhotoConfig` / `buildConfigPatch` / `geocodeCity` / `getWpCreds` / `parseGeoPoints` / `PhotoConfigError` (Task 6), `resolvePhotosFolder` (Task 7), `wpTestConnection` (Task 8), `computeNextRun` is not needed (read `nextRunAt`).
- Produces (all `"use server"`, all `requireAdminOrManager()`):
  - `PHOTO_AUTOMATION_KEY = "photo-optimization"` — exported from `src/lib/photos/constants.ts` (server actions files may only export async functions)
  - `listPhotoCandidates(clientAccountId: string): Promise<PhotoCandidate[]>`
  - `getPhotoPanelState(clientAccountId: string): Promise<{ automation: { id: string; enabled: boolean; nextRunAt: Date | null } | null; enrolled: boolean; autoPublish: boolean; lastRun: { at: Date; ok: boolean; headline: string } | null }>`
  - `setPhotoEnrollment(clientAccountId: string, enabled: boolean): Promise<{ ok: boolean; error?: string }>`
  - `approvePhotos(ids: string[]): Promise<{ ok: true; results: { id: string; status: string }[] } | { ok: false; error: string }>`
  - `rejectPhoto(id: string): Promise<ActionResult>` (PENDING_APPROVAL → REJECTED_TEAM)
  - `retryPhoto(id: string): Promise<ActionResult>` (PARTIAL/FAILED → publish again; FAILED without an optimized file → delete row so the next run reconsiders it)
  - `restorePhoto(id: string): Promise<ActionResult>` (REJECTED_AI/REJECTED_TEAM → delete row; next run sees the source again)
  - `updatePhoto(id: string, patch: { altText?: string; caption?: string; keywords?: string; usage?: Partial<Record<"servicePage" | "lsa" | "social" | "blogPr" | "linkBuilding", boolean>>; notes?: string }): Promise<ActionResult>`
  - `getPhotoSettings(clientAccountId: string): Promise<{ autoPublish: boolean; maxPerRun: number; photosFolderId: string | null; resolvedFolderId: string | null; locations: GeoPoint[]; wpSiteUrl: string | null; wpUsername: string | null; hasWpPassword: boolean; wpGalleryPageId: number | null; websiteSuggestion: string | null }>`
  - `updatePhotoSettings(clientAccountId: string, input: PhotoConfigInput): Promise<ActionResult>`
  - `testPhotoWordPress(clientAccountId: string): Promise<{ ok: true; user: string; pageTitle?: string } | { ok: false; error: string }>`

- [ ] **Step 1: Failing tests**

```ts
jest.mock("@/lib/agents/auth", () => ({ requireAdminOrManager: jest.fn().mockResolvedValue({ userId: "u1", role: "ADMIN" }) }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    photoCandidate: { findUnique: jest.fn(), updateMany: jest.fn(), update: jest.fn(), delete: jest.fn(), findMany: jest.fn() },
    automation: { findUnique: jest.fn() },
    automationClient: { upsert: jest.fn(), findUnique: jest.fn() },
    photoAutomationConfig: { update: jest.fn() },
    skillRun: { findFirst: jest.fn() },
  },
}));
jest.mock("@/lib/photos/publish", () => ({ publishPhotoCandidate: jest.fn().mockResolvedValue({ ok: true, status: "PUBLISHED" }) }));
jest.mock("@/lib/photos/config", () => ({
  ...jest.requireActual("@/lib/photos/config"),
  getOrCreatePhotoConfig: jest.fn().mockResolvedValue({ id: "cfg", autoPublish: true }),
  geocodeCity: jest.fn(),
}));

import prisma from "@/lib/prisma";
import { publishPhotoCandidate } from "@/lib/photos/publish";
import { approvePhotos, rejectPhoto, restorePhoto, updatePhoto, setPhotoEnrollment, getPhotoPanelState, updatePhotoSettings } from "@/actions/photos";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
beforeEach(() => jest.clearAllMocks());

it("approves each id through the publisher with the approver", async () => {
  const res = await approvePhotos(["a", "b"]);
  expect(res).toEqual({ ok: true, results: [{ id: "a", status: "PUBLISHED" }, { id: "b", status: "PUBLISHED" }] });
  expect(publishPhotoCandidate).toHaveBeenCalledWith("a", { userId: "u1" });
});

it("rejects only pending photos", async () => {
  db.photoCandidate.updateMany.mockResolvedValue({ count: 0 });
  expect(await rejectPhoto("a")).toEqual({ ok: false, error: "Photo is not awaiting approval" });
  expect(db.photoCandidate.updateMany).toHaveBeenCalledWith({
    where: { id: "a", status: "PENDING_APPROVAL" },
    data: { status: "REJECTED_TEAM", decidedByUserId: "u1" },
  });
});

it("restores a rejected photo by deleting its row", async () => {
  db.photoCandidate.findUnique.mockResolvedValue({ id: "a", status: "REJECTED_AI" });
  expect(await restorePhoto("a")).toEqual({ ok: true });
  expect(db.photoCandidate.delete).toHaveBeenCalledWith({ where: { id: "a" } });
});

it("merges usage flags and strips dashes from edited copy", async () => {
  db.photoCandidate.findUnique.mockResolvedValue({ id: "a", usage: { lsa: true } });
  await updatePhoto("a", { caption: "Nice — door", usage: { social: true } });
  expect(db.photoCandidate.update).toHaveBeenCalledWith({
    where: { id: "a" },
    data: { caption: "Nice , door", usage: { lsa: true, social: true } },
  });
});

it("enrolls through the photo automation's AutomationClient row", async () => {
  db.automation.findUnique.mockResolvedValue({ id: "auto1" });
  expect(await setPhotoEnrollment("cla", true)).toEqual({ ok: true });
  expect(db.automationClient.upsert).toHaveBeenCalledWith({
    where: { automationId_clientAccountId: { automationId: "auto1", clientAccountId: "cla" } },
    create: { automationId: "auto1", clientAccountId: "cla", enabled: true },
    update: { enabled: true },
  });
});

it("reports a missing automation instead of throwing", async () => {
  db.automation.findUnique.mockResolvedValue(null);
  expect(await setPhotoEnrollment("cla", true)).toEqual({ ok: false, error: "Photo Optimization automation isn't set up yet" });
});

it("builds the panel state with the last run headline", async () => {
  db.automation.findUnique.mockResolvedValue({ id: "auto1", enabled: true, nextRunAt: new Date("2026-10-01") });
  db.automationClient.findUnique.mockResolvedValue({ enabled: true });
  db.skillRun.findFirst.mockResolvedValue({ createdAt: new Date("2026-09-01"), status: "COMPLETED", output: "OK — 5 picked (awaiting approval) · 3 rejected · 1 held\nIDENTIFYING: 3" });
  const s = await getPhotoPanelState("cla");
  expect(s.enrolled).toBe(true);
  expect(s.autoPublish).toBe(true);
  expect(s.lastRun).toEqual({ at: new Date("2026-09-01"), ok: true, headline: "OK — 5 picked (awaiting approval) · 3 rejected · 1 held" });
});

it("surfaces config validation errors", async () => {
  expect(await updatePhotoSettings("cla", { maxPerRun: 50 })).toEqual({ ok: false, error: "Max photos per run must be between 1 and 10" });
});
```

Before implementing, check `SkillRun` in `prisma/schema.prisma` for the exact status enum value used for success and the output column name (the test assumes `status: "COMPLETED"` and `output`); adjust the test + implementation to the real names.

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Implement** — `src/lib/photos/constants.ts`:

```ts
export const PHOTO_AUTOMATION_KEY = "photo-optimization";
```

`src/actions/photos.ts`:

```ts
"use server";

import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { publishPhotoCandidate } from "@/lib/photos/publish";
import {
  getOrCreatePhotoConfig, buildConfigPatch, geocodeCity, getWpCreds, parseGeoPoints,
  PhotoConfigError, type PhotoConfigInput,
} from "@/lib/photos/config";
import { resolvePhotosFolder } from "@/lib/photos/context";
import { wpTestConnection } from "@/lib/wordpress/client";
import { PHOTO_AUTOMATION_KEY } from "@/lib/photos/constants";

const GBP_PATH = "/tools/gbp";
type ActionResult = { ok: true } | { ok: false; error: string };
const clean = (s: string) => s.replace(/[\u2013\u2014]/g, ",").trim();

export async function listPhotoCandidates(clientAccountId: string) {
  await requireAdminOrManager();
  return prisma.photoCandidate.findMany({ where: { clientAccountId }, orderBy: { createdAt: "desc" }, take: 500 });
}

export async function getPhotoPanelState(clientAccountId: string) {
  await requireAdminOrManager();
  const automation = await prisma.automation.findUnique({
    where: { key: PHOTO_AUTOMATION_KEY },
    select: { id: true, enabled: true, nextRunAt: true },
  });
  const [enrollment, config, run] = await Promise.all([
    automation
      ? prisma.automationClient.findUnique({
          where: { automationId_clientAccountId: { automationId: automation.id, clientAccountId } },
          select: { enabled: true },
        })
      : null,
    getOrCreatePhotoConfig(clientAccountId),
    automation
      ? prisma.skillRun.findFirst({
          where: { automationId: automation.id, clientAccountId },
          orderBy: { createdAt: "desc" },
          select: { createdAt: true, status: true, output: true },
        })
      : null,
  ]);
  const output = typeof run?.output === "string" ? run.output : run?.output ? JSON.stringify(run.output) : "";
  return {
    automation,
    enrolled: enrollment?.enabled ?? false,
    autoPublish: config.autoPublish,
    lastRun: run ? { at: run.createdAt, ok: run.status === "COMPLETED", headline: output.split("\n")[0] ?? "" } : null,
  };
}

export async function setPhotoEnrollment(clientAccountId: string, enabled: boolean) {
  await requireAdminOrManager();
  const automation = await prisma.automation.findUnique({ where: { key: PHOTO_AUTOMATION_KEY }, select: { id: true } });
  if (!automation) return { ok: false, error: "Photo Optimization automation isn't set up yet" };
  await prisma.automationClient.upsert({
    where: { automationId_clientAccountId: { automationId: automation.id, clientAccountId } },
    create: { automationId: automation.id, clientAccountId, enabled },
    update: { enabled },
  });
  revalidatePath(GBP_PATH);
  revalidatePath("/automations");
  return { ok: true };
}

export async function approvePhotos(ids: string[]) {
  const { userId } = await requireAdminOrManager();
  const results: { id: string; status: string }[] = [];
  for (const id of ids) {
    const r = await publishPhotoCandidate(id, { userId });
    results.push({ id, status: r.ok ? r.status : `ERROR: ${r.error}` });
  }
  revalidatePath(GBP_PATH);
  return { ok: true as const, results };
}

export async function rejectPhoto(id: string): Promise<ActionResult> {
  const { userId } = await requireAdminOrManager();
  const res = await prisma.photoCandidate.updateMany({
    where: { id, status: "PENDING_APPROVAL" },
    data: { status: "REJECTED_TEAM", decidedByUserId: userId },
  });
  if (res.count !== 1) return { ok: false, error: "Photo is not awaiting approval" };
  revalidatePath(GBP_PATH);
  return { ok: true };
}

export async function retryPhoto(id: string): Promise<ActionResult> {
  const { userId } = await requireAdminOrManager();
  const c = await prisma.photoCandidate.findUnique({ where: { id } });
  if (!c) return { ok: false, error: "Photo not found" };
  if (c.status === "FAILED" && !c.optimizedFileId) {
    await prisma.photoCandidate.delete({ where: { id } }); // next run reconsiders the source
    revalidatePath(GBP_PATH);
    return { ok: true };
  }
  const r = await publishPhotoCandidate(id, { userId });
  revalidatePath(GBP_PATH);
  return r.ok ? { ok: true } : { ok: false, error: r.error };
}

export async function restorePhoto(id: string): Promise<ActionResult> {
  await requireAdminOrManager();
  const c = await prisma.photoCandidate.findUnique({ where: { id } });
  if (!c || (c.status !== "REJECTED_AI" && c.status !== "REJECTED_TEAM")) return { ok: false, error: "Only rejected photos can be restored" };
  await prisma.photoCandidate.delete({ where: { id } });
  revalidatePath(GBP_PATH);
  return { ok: true };
}

export async function updatePhoto(
  id: string,
  patch: {
    altText?: string; caption?: string; keywords?: string; notes?: string;
    usage?: Partial<Record<"servicePage" | "lsa" | "social" | "blogPr" | "linkBuilding", boolean>>;
  }
): Promise<ActionResult> {
  await requireAdminOrManager();
  const c = await prisma.photoCandidate.findUnique({ where: { id } });
  if (!c) return { ok: false, error: "Photo not found" };
  const data: Record<string, unknown> = {};
  if (patch.altText !== undefined) data.altText = clean(patch.altText);
  if (patch.caption !== undefined) data.caption = clean(patch.caption);
  if (patch.keywords !== undefined) data.keywords = clean(patch.keywords);
  if (patch.notes !== undefined) data.notes = patch.notes.trim() || null;
  if (patch.usage) data.usage = { ...((c.usage as Record<string, boolean> | null) ?? {}), ...patch.usage };
  await prisma.photoCandidate.update({ where: { id }, data });
  revalidatePath(GBP_PATH);
  return { ok: true };
}

export async function getPhotoSettings(clientAccountId: string) {
  await requireAdminOrManager();
  const config = await getOrCreatePhotoConfig(clientAccountId);
  const client = await prisma.clientAccount.findUnique({ where: { id: clientAccountId }, select: { website: true } });
  return {
    autoPublish: config.autoPublish,
    maxPerRun: config.maxPerRun,
    photosFolderId: config.photosFolderId,
    resolvedFolderId: await resolvePhotosFolder(clientAccountId, config).catch(() => null),
    locations: parseGeoPoints(config.geoPoints),
    wpSiteUrl: config.wpSiteUrl,
    wpUsername: config.wpUsername,
    hasWpPassword: !!config.wpAppPasswordEnc,
    wpGalleryPageId: config.wpGalleryPageId,
    websiteSuggestion: client?.website ?? null,
  };
}

export async function updatePhotoSettings(clientAccountId: string, input: PhotoConfigInput): Promise<ActionResult> {
  await requireAdminOrManager();
  try {
    const config = await getOrCreatePhotoConfig(clientAccountId);
    const data = await buildConfigPatch(input, geocodeCity);
    await prisma.photoAutomationConfig.update({ where: { id: config.id }, data });
  } catch (e) {
    if (e instanceof PhotoConfigError) return { ok: false, error: e.message };
    throw e;
  }
  revalidatePath("/automations");
  revalidatePath(GBP_PATH);
  return { ok: true };
}

export async function testPhotoWordPress(clientAccountId: string) {
  await requireAdminOrManager();
  const config = await getOrCreatePhotoConfig(clientAccountId);
  const creds = getWpCreds(config);
  if (!creds) return { ok: false as const, error: "Add the WordPress URL, username and application password first" };
  return wpTestConnection(creds, config.wpGalleryPageId);
}
```

Add `clientAccount: { findUnique: jest.fn() }` to the test's prisma mock if `getPhotoSettings` gets a test later.

- [ ] **Step 4: Run** → PASS. `tsc` clean.
- [ ] **Step 5: Commit (only if asked)** — `feat(photos): server actions for approvals, settings, enrollment`

---

### Task 13: Seed the skill + automation

**Files:**
- Create: `scripts/seed-photo-optimization-skill.ts`
- Delete: `D:\Magnet Marketing\magnetos\claude-sidecar\.claude\skills\photo-optimization\SKILL.md` (superseded, never committed)

**Interfaces:**
- Consumes: `PHOTO_AUTOMATION_KEY` (Task 12), `computeNextRun` (`@/lib/agents/skills/scheduler`), MCP tool names (Task 11).
- Produces: `Skill` `photo_optimization` (CLAUDE_CODE, `magnetos-runner`) + `Automation` `photo-optimization` (disabled, `0 18 1 * *`, `digestChannel: "photo-optimization"`).

- [ ] **Step 1: Write the seed** (mirrors `scripts/seed-website-maintenance-skill.ts`)

```ts
/**
 * Seed the "Photo Optimization" skill (CLAUDE_CODE, generic magnetos-runner) +
 * a monthly Automation. Idempotent: upserts the skill; creates the automation
 * only if absent. Seeded DISABLED — enroll one pilot client, Run now, check the
 * Photos table in Tools → GBP, then enable.
 *
 * Usage: npx tsx scripts/seed-photo-optimization-skill.ts
 */
import 'dotenv/config'
import prisma from '@/lib/prisma'
import { computeNextRun } from '@/lib/agents/skills/scheduler'
import { PHOTO_AUTOMATION_KEY } from '@/lib/photos/constants'

async function main() {
  const inputSchema = [
    { name: 'clientAccountId', type: 'string', required: true, description: 'ClientAccount id (injected by fan-out)' },
    { name: 'clientName', type: 'string', required: true, description: 'Client business name' },
  ]

  const promptTemplate = [
    'You are running "Photo Optimization" for "{{clientName}}" (clientAccountId: {{clientAccountId}}).',
    'You are headless: nobody can answer questions. You only JUDGE photos. MagnetOS does all file work and publishing.',
    'Tools: photo_run_context, photo_preview, photo_submit (MagnetOS MCP). Do not use any other tool to touch Drive, GBP or the website.',
    '',
    'Steps:',
    '1. Call photo_run_context. If "blocked" is set, return exactly: BLOCKED — <blocked text>. If "candidates" is empty, return exactly: NO_NEW_PHOTOS',
    '2. For EACH candidate, call photo_preview (size 1024) and look at the image. If it shows a house front, a vehicle, or any sign or lettering, call photo_preview again with size 2048 and look closer before deciding.',
    '   Reject with exactly one reason:',
    '   - IDENTIFYING: a readable house number, license plate, street sign or address, a customer\'s face, or any other customer detail. Crew faces are fine. Never crop or blur to save a photo: reject it.',
    '   - NOT_WORK: screenshot, invoice, document, receipt, logo-only, or not real job work.',
    '   - LOW_QUALITY: blurry, dark, cluttered, or off-topic.',
    '   - DUPLICATE: when duplicateOf is set, or it is near-identical to another candidate this run (keep the better one).',
    '   Otherwise score it 1-10: finished work shown clearly, sharp and well lit, fits one of the listed services. A held candidate keeps its earlier score plus 1 per runsHeld (it already passed the reject checks; still preview it to compare with this run\'s photos).',
    '3. Pick the top maxPerRun by score. On ties prefer variety (different services or angles), then the older createdTime. Every other survivor goes in "held".',
    '4. For each pick:',
    '   - service: exactly one of the listed services, judged from the image (the folder name is a hint).',
    '   - city: the location whose city appears in the folder path or filename. Only when nothing indicates a city, rotate through the locations across picks. Never contradict the folder.',
    '   - altText: "<Service in Title Case> in <City>, <ST> | {{clientName}}"',
    '   - caption: 1-2 sentences describing what the photo shows. No em or en dashes, no emojis, no hashtags.',
    '   - keywords: 3-5, comma-separated (service, service + city, city + trade term).',
    '5. Call photo_submit ONCE with picked, held and rejected (every candidate appears in exactly one list). If it returns an error about a service or city, fix those values and call it again.',
    '6. Return ONLY: the "headline" from photo_submit on the first line, then one line per reject reason with its count (e.g. "IDENTIFYING: 3"). No other prose.',
  ].join('\n')

  const skill = await prisma.skill.upsert({
    where: { name: 'photo_optimization' },
    update: { skillType: 'CLAUDE_CODE', claudeCodeSkillName: 'magnetos-runner', promptTemplate, inputSchema },
    create: {
      name: 'photo_optimization',
      displayName: 'Photo Optimization',
      description:
        "Monthly: judges a client's new Drive photos, picks the best few, and hands them to MagnetOS to optimize, geotag and publish to GBP + the website gallery (auto or after approval).",
      skillType: 'CLAUDE_CODE',
      claudeCodeSkillName: 'magnetos-runner',
      promptTemplate,
      inputSchema,
      enabled: true,
    },
  })

  const existing = await prisma.automation.findUnique({ where: { key: PHOTO_AUTOMATION_KEY } })
  if (!existing) {
    const admin = await prisma.user.findFirst({ where: { role: 'ADMIN' }, select: { id: true } })
    if (!admin) throw new Error('No ADMIN user to own the automation')
    const cronExpr = '0 18 1 * *' // 1st of month, 18:00 UTC = 2 AM PHT
    await prisma.automation.create({
      data: {
        key: PHOTO_AUTOMATION_KEY,
        name: 'Photo Optimization',
        description: "Picks the best new client photos from Drive, optimizes + geotags them, and publishes to GBP and the website gallery.",
        skillId: skill.id,
        cronExpr,
        enabled: false,
        digestChannel: 'photo-optimization',
        input: {},
        nextRunAt: computeNextRun(cronExpr),
        createdById: admin.id,
      },
    })
    console.log('Created photo-optimization automation (disabled).')
  } else {
    console.log('Automation already exists — left as-is.')
  }
  console.log('Seeded photo_optimization skill + automation')
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1) })
```

- [ ] **Step 2: Run the seed** — `npx tsx scripts/seed-photo-optimization-skill.ts` → "Created photo-optimization automation (disabled)." Re-run → "already exists" (idempotent).
- [ ] **Step 3: Delete** the superseded sidecar draft `claude-sidecar/.claude/skills/photo-optimization/` (untracked; confirm with `git -C ../claude-sidecar status` first).
- [ ] **Step 4: Commit (only if asked)** — `feat(photos): seed Photo Optimization skill + automation`

---

### Task 14: Photo settings sheet (Automations → Clients)

**Files:**
- Create: `src/components/automations/PhotoSettingsSheet.tsx`
- Modify: `src/components/automations/AutomationDetailTabs.tsx` (pass `automationKey={automation.key}` to `AutomationClientsPanel`), `src/components/automations/AutomationClientsPanel.tsx` (accept `automationKey?: string`; when it equals `PHOTO_AUTOMATION_KEY`, render a `Settings2` icon button per row that opens the sheet)

**Interfaces:**
- Consumes: `getPhotoSettings`, `updatePhotoSettings`, `testPhotoWordPress` (Task 12); `PHOTO_AUTOMATION_KEY` (`@/lib/photos/constants`).
- Produces: `<PhotoSettingsSheet clientAccountId={string} clientName={string} open={boolean} onOpenChange={(o: boolean) => void} />`

- [ ] **Step 1: Build the sheet** — `src/components/automations/PhotoSettingsSheet.tsx`

```tsx
'use client'

import { useEffect, useState, useTransition } from 'react'
import { toast } from 'sonner'
import { Loader2, Plus, Trash2, PlugZap } from 'lucide-react'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { getPhotoSettings, updatePhotoSettings, testPhotoWordPress } from '@/actions/photos'

type Settings = Awaited<ReturnType<typeof getPhotoSettings>>
type Loc = { city: string; state: string; lat: string; lng: string }

export function PhotoSettingsSheet({ clientAccountId, clientName, open, onOpenChange }: {
  clientAccountId: string; clientName: string; open: boolean; onOpenChange: (o: boolean) => void
}) {
  const [s, setS] = useState<Settings | null>(null)
  const [locs, setLocs] = useState<Loc[]>([])
  const [folder, setFolder] = useState('')
  const [wp, setWp] = useState({ url: '', user: '', password: '', pageId: '' })
  const [saving, startSaving] = useTransition()
  const [testing, startTesting] = useTransition()

  useEffect(() => {
    if (!open) return
    getPhotoSettings(clientAccountId).then((r) => {
      setS(r)
      setFolder(r.photosFolderId ?? '')
      setLocs(r.locations.map((l) => ({ city: l.city, state: l.state, lat: String(l.lat), lng: String(l.lng) })))
      setWp({ url: r.wpSiteUrl ?? '', user: r.wpUsername ?? '', password: '', pageId: r.wpGalleryPageId ? String(r.wpGalleryPageId) : '' })
    })
  }, [open, clientAccountId])

  function save() {
    if (!s) return
    startSaving(async () => {
      const res = await updatePhotoSettings(clientAccountId, {
        autoPublish: s.autoPublish,
        maxPerRun: s.maxPerRun,
        photosFolder: folder || null,
        locations: locs.filter((l) => l.city.trim()).map((l) => ({
          city: l.city, state: l.state,
          lat: l.lat.trim() ? Number(l.lat) : null, lng: l.lng.trim() ? Number(l.lng) : null,
        })),
        wpSiteUrl: wp.url || null,
        wpUsername: wp.user || null,
        ...(wp.password ? { wpAppPassword: wp.password } : {}),
        wpGalleryPageId: wp.pageId ? Number(wp.pageId) : null,
      })
      if (!res.ok) return toast.error(res.error)
      toast.success('Photo settings saved')
      setS(await getPhotoSettings(clientAccountId))
      setWp((w) => ({ ...w, password: '' }))
    })
  }

  function test() {
    startTesting(async () => {
      const r = await testPhotoWordPress(clientAccountId)
      r.ok ? toast.success(`Connected as ${r.user}${r.pageTitle ? ` · gallery page "${r.pageTitle}"` : ''}`) : toast.error(r.error)
    })
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
        <SheetHeader>
          <SheetTitle>Photo settings</SheetTitle>
          <SheetDescription>{clientName}</SheetDescription>
        </SheetHeader>
        {!s ? (
          <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : (
          <div className="space-y-6 px-4 pb-6">
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <Label>Auto-publish</Label>
                  <p className="text-[12px] text-muted-foreground">Off: picks wait for approval in Tools → GBP → Photos.</p>
                </div>
                <Switch checked={s.autoPublish} onCheckedChange={(v) => setS({ ...s, autoPublish: v })} />
              </div>
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="max">Max photos per run</Label>
                <Input id="max" type="number" min={1} max={10} className="h-8 w-20 tabular-nums"
                  value={s.maxPerRun} onChange={(e) => setS({ ...s, maxPerRun: Number(e.target.value) })} />
              </div>
            </section>

            <section className="space-y-2">
              <Label htmlFor="folder">Photos folder</Label>
              <Input id="folder" placeholder="Drive folder link (blank = automatic)" value={folder} onChange={(e) => setFolder(e.target.value)} />
              <p className="text-[12px] text-muted-foreground">
                {s.resolvedFolderId
                  ? <>Using <a className="underline" target="_blank" rel="noreferrer" href={`https://drive.google.com/drive/folders/${s.resolvedFolderId}`}>this folder</a>{folder ? '' : ' ("Project Photos" if it exists, else the project folder)'}.</>
                  : 'No Drive folder found for this client yet.'}
              </p>
            </section>

            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Service-area locations (for geotags)</Label>
                <Button size="sm" variant="ghost" className="h-7 gap-1" onClick={() => setLocs([...locs, { city: '', state: '', lat: '', lng: '' }])}>
                  <Plus className="h-3.5 w-3.5" />Add
                </Button>
              </div>
              {locs.length === 0 && <p className="text-[12px] text-muted-foreground">Add at least one city. Latitude/longitude fill in automatically on save.</p>}
              {locs.map((l, i) => (
                <div key={i} className="grid grid-cols-[1fr_56px_84px_84px_32px] gap-1.5">
                  <Input placeholder="City" value={l.city} onChange={(e) => setLocs(locs.map((x, j) => j === i ? { ...x, city: e.target.value } : x))} className="h-8" />
                  <Input placeholder="ST" maxLength={2} value={l.state} onChange={(e) => setLocs(locs.map((x, j) => j === i ? { ...x, state: e.target.value } : x))} className="h-8 uppercase" />
                  <Input placeholder="Lat" value={l.lat} onChange={(e) => setLocs(locs.map((x, j) => j === i ? { ...x, lat: e.target.value } : x))} className="h-8 tabular-nums" />
                  <Input placeholder="Lng" value={l.lng} onChange={(e) => setLocs(locs.map((x, j) => j === i ? { ...x, lng: e.target.value } : x))} className="h-8 tabular-nums" />
                  <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => setLocs(locs.filter((_, j) => j !== i))}><Trash2 className="h-3.5 w-3.5" /></Button>
                </div>
              ))}
            </section>

            <section className="space-y-2">
              <Label>WordPress (optional)</Label>
              <Input placeholder={s.websiteSuggestion ?? 'https://example.com'} value={wp.url} onChange={(e) => setWp({ ...wp, url: e.target.value })} className="h-8" />
              <div className="grid grid-cols-2 gap-1.5">
                <Input placeholder="Username" value={wp.user} onChange={(e) => setWp({ ...wp, user: e.target.value })} className="h-8" />
                <Input type="password" placeholder={s.hasWpPassword ? 'App password saved' : 'Application password'} value={wp.password} onChange={(e) => setWp({ ...wp, password: e.target.value })} className="h-8" />
              </div>
              <Input placeholder="Gallery page ID" inputMode="numeric" value={wp.pageId} onChange={(e) => setWp({ ...wp, pageId: e.target.value.replace(/\D/g, '') })} className="h-8" />
              <p className="text-[12px] text-muted-foreground">Photos are added to the first gallery block on that page. Without a page ID they only go to the media library.</p>
              <Button size="sm" variant="outline" className="h-8 gap-1.5" disabled={testing} onClick={test}>
                {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PlugZap className="h-3.5 w-3.5" />}Test connection
              </Button>
            </section>

            <Button className="w-full" disabled={saving} onClick={save}>
              {saving && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}Save
            </Button>
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}
```

(Test connection uses the saved credentials — the helper text should prompt "Save first" if `!s.hasWpPassword`.)

- [ ] **Step 2: Wire into the Clients panel.** In `AutomationDetailTabs.tsx` pass `automationKey={automation.key}`. In `AutomationClientsPanel.tsx`: add `automationKey?: string` to props; `const [photoFor, setPhotoFor] = useState<{ id: string; name: string } | null>(null)`; after the Discord toggle block in each row render, when `automationKey === PHOTO_AUTOMATION_KEY`:

```tsx
<Tooltip>
  <TooltipTrigger asChild>
    <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => setPhotoFor({ id: r.id, name: r.businessName })}>
      <Settings2 className="h-4 w-4" />
    </Button>
  </TooltipTrigger>
  <TooltipContent>Photo settings</TooltipContent>
</Tooltip>
```

and once at the end of the panel:

```tsx
{photoFor && (
  <PhotoSettingsSheet clientAccountId={photoFor.id} clientName={photoFor.name} open onOpenChange={(o) => !o && setPhotoFor(null)} />
)}
```

- [ ] **Step 3: Verify** — `npx tsc --noEmit`, `npm run lint`. Ask the user to run `npm run dev`; open `/automations/photo-optimization` → Clients → gear icon; save a location (geocodes), a bad max (toast error), WP test (toast). Check light + dark and a 375px width.
- [ ] **Step 4: Commit (only if asked)** — `feat(photos): per-client photo settings on the Automations page`

---

### Task 15: Photos tab in Tools → GBP

**Files:**
- Create: `src/components/tools/gbp/GbpPhotosTab.tsx`
- Modify: `src/components/tools/gbp/GbpManagerView.tsx` — extend `type Tab` with `"photos"`, add `["photos", "Photos", ImageIcon]` after Posts in the tab list (import `Image as ImageIcon` from lucide), render `{tab === "photos" && <GbpPhotosTab clientId={client.id} />}`.

**Interfaces:**
- Consumes: `listPhotoCandidates`, `getPhotoPanelState`, `setPhotoEnrollment`, `approvePhotos`, `rejectPhoto`, `retryPhoto`, `restorePhoto`, `updatePhoto` (Task 12); `PhotoCandidate` type from `@prisma/client`.
- Produces: `<GbpPhotosTab clientId={string} />`

- [ ] **Step 1: Build the tab** — `src/components/tools/gbp/GbpPhotosTab.tsx`

```tsx
"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { formatDistanceToNow, format } from "date-fns";
import { Check, X, RotateCcw, Undo2, Download, ExternalLink, Loader2, ImageOff } from "lucide-react";
import type { PhotoCandidate } from "@prisma/client";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  listPhotoCandidates, getPhotoPanelState, setPhotoEnrollment, approvePhotos,
  rejectPhoto, retryPhoto, restorePhoto, updatePhoto,
} from "@/actions/photos";

type Panel = Awaited<ReturnType<typeof getPhotoPanelState>>;
type Filter = "all" | "pending" | "published" | "held" | "rejected";
type UsageKey = "servicePage" | "lsa" | "social" | "blogPr" | "linkBuilding";

const USAGE: [UsageKey, string][] = [
  ["servicePage", "Service Page"], ["lsa", "LSA"], ["social", "Social/Reel"], ["blogPr", "Blog/PR"], ["linkBuilding", "Link Building"],
];
const inFilter = (c: PhotoCandidate, f: Filter) =>
  f === "all" ||
  (f === "pending" && c.status === "PENDING_APPROVAL") ||
  (f === "published" && ["PUBLISHED", "PARTIAL", "PUBLISHING", "FAILED"].includes(c.status)) ||
  (f === "held" && c.status === "HELD") ||
  (f === "rejected" && (c.status === "REJECTED_AI" || c.status === "REJECTED_TEAM"));

const STATUS_CHIP: Record<string, string> = {
  PENDING_APPROVAL: "bg-amber-500/12 text-amber-600 dark:text-amber-300 ring-amber-500/25",
  PUBLISHING: "bg-primary/12 text-primary ring-primary/25",
  PUBLISHED: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 ring-emerald-500/25",
  PARTIAL: "bg-amber-500/12 text-amber-600 dark:text-amber-300 ring-amber-500/25",
  FAILED: "bg-rose-500/12 text-rose-600 dark:text-rose-300 ring-rose-500/25",
  HELD: "bg-sky-500/12 text-sky-600 dark:text-sky-300 ring-sky-500/25",
  REJECTED_AI: "bg-muted text-muted-foreground ring-border",
  REJECTED_TEAM: "bg-muted text-muted-foreground ring-border",
};
const STATUS_LABEL: Record<string, string> = {
  PENDING_APPROVAL: "Pending", PUBLISHING: "Publishing", PUBLISHED: "Published", PARTIAL: "Partial",
  FAILED: "Failed", HELD: "Held", REJECTED_AI: "Rejected (AI)", REJECTED_TEAM: "Rejected",
};

const thumb = (c: PhotoCandidate) => `https://drive.google.com/thumbnail?id=${c.optimizedFileId ?? c.sourceFileId}&sz=w160`;
const fileUrl = (c: PhotoCandidate) => `https://drive.google.com/file/d/${c.optimizedFileId ?? c.sourceFileId}/view`;

export function GbpPhotosTab({ clientId }: { clientId: string }) {
  const [rows, setRows] = useState<PhotoCandidate[] | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [filter, setFilter] = useState<Filter>("pending");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, startBusy] = useTransition();

  async function reload() {
    const [r, p] = await Promise.all([listPhotoCandidates(clientId), getPhotoPanelState(clientId)]);
    setRows(r); setPanel(p); setSelected(new Set());
  }
  useEffect(() => { reload(); }, [clientId]); // eslint-disable-line react-hooks/exhaustive-deps

  const counts = useMemo(() => {
    const c = { all: 0, pending: 0, published: 0, held: 0, rejected: 0 } as Record<Filter, number>;
    for (const r of rows ?? []) for (const f of Object.keys(c) as Filter[]) if (inFilter(r, f)) c[f] += 1;
    return c;
  }, [rows]);
  const shown = (rows ?? []).filter((r) => inFilter(r, filter));

  function run(fn: () => Promise<{ ok: boolean; error?: string }>, success: string) {
    startBusy(async () => {
      const res = await fn();
      if (!res.ok) toast.error(res.error ?? "Failed"); else toast.success(success);
      await reload();
    });
  }
  function approve(ids: string[]) {
    startBusy(async () => {
      const res = await approvePhotos(ids);
      const bad = res.results.filter((r) => r.status !== "PUBLISHED");
      bad.length ? toast.warning(`${ids.length - bad.length} published, ${bad.length} need attention`) : toast.success(`${ids.length} published`);
      await reload();
    });
  }
  function patchLocal(id: string, patch: Partial<PhotoCandidate>) {
    setRows((rs) => rs?.map((r) => (r.id === id ? { ...r, ...patch } : r)) ?? null);
  }
  function exportCsv() {
    const head = ["#", "File Name", "Image Link", "Service", "Location", "Alt Text", "Caption", "Keywords", "Date Added", "Status",
      "Website/Gallery", "GBP Post", ...USAGE.map(([, l]) => l), "Notes/URL Where Used"];
    const lines = shown.map((r, i) => {
      const u = (r.usage as Record<string, boolean> | null) ?? {};
      return [i + 1, r.filename ?? r.sourceName ?? "", fileUrl(r), r.service ?? "", r.city ? `${r.city}, ${r.state}` : "",
        r.altText ?? "", r.caption ?? "", r.keywords ?? "", format(r.createdAt, "yyyy-MM-dd"), STATUS_LABEL[r.status],
        !!r.wpMediaId, !!r.gbpMediaName, ...USAGE.map(([k]) => !!u[k]), r.notes ?? ""];
    });
    const csv = [head, ...lines].map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `photos-${filter}.csv`;
    a.click();
  }

  if (!rows || !panel) return <div className="flex justify-center py-12"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="space-y-4">
      {/* Status strip */}
      <div className="rounded-2xl border border-border/60 bg-card/60 p-4 flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="flex items-center gap-2.5">
          <Switch checked={panel.enrolled} disabled={busy || !panel.automation}
            onCheckedChange={(v) => run(() => setPhotoEnrollment(clientId, v), v ? "Photo automation on for this client" : "Photo automation off for this client")} />
          <span className="text-[13px] font-medium">Photo automation {panel.enrolled ? "on" : "off"}</span>
        </div>
        <span className="text-[12.5px] text-muted-foreground">{panel.autoPublish ? "Auto-publish" : "Approval required"}</span>
        <span className="text-[12.5px] text-muted-foreground">
          {panel.lastRun ? <>Last run {formatDistanceToNow(panel.lastRun.at, { addSuffix: true })}: <span className="text-foreground">{panel.lastRun.headline || "no summary"}</span></> : "Not run yet"}
        </span>
        {panel.automation?.enabled && panel.automation.nextRunAt && (
          <span className="text-[12.5px] text-muted-foreground">Next run {format(panel.automation.nextRunAt, "MMM d")}</span>
        )}
        <Link href="/automations/photo-optimization" className="ml-auto inline-flex items-center gap-1 text-[12.5px] font-medium text-primary hover:underline">
          Manage in Automations <ExternalLink className="h-3.5 w-3.5" />
        </Link>
      </div>

      {/* Filters + bulk actions */}
      <div className="flex flex-wrap items-center gap-2">
        {(["pending", "published", "held", "rejected", "all"] as Filter[]).map((f) => (
          <button key={f} onClick={() => { setFilter(f); setSelected(new Set()); }}
            className={`rounded-full px-3 py-1 text-[12px] font-medium ring-1 ring-inset transition-colors ${filter === f ? "bg-primary/12 text-primary ring-primary/25" : "bg-muted/85 dark:bg-card/40 text-muted-foreground ring-border/60 hover:text-foreground"}`}>
            {f[0].toUpperCase() + f.slice(1)} <span className="tabular-nums">{counts[f]}</span>
          </button>
        ))}
        <div className="ml-auto flex gap-2">
          {filter === "pending" && selected.size > 0 && (
            <Button size="sm" className="h-8 gap-1.5" disabled={busy} onClick={() => approve([...selected])}><Check className="h-3.5 w-3.5" />Approve {selected.size}</Button>
          )}
          <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={exportCsv} disabled={shown.length === 0}><Download className="h-3.5 w-3.5" />CSV</Button>
        </div>
      </div>

      {shown.length === 0 ? (
        <div className="rounded-2xl border border-border/60 py-12 text-center">
          <ImageOff className="mx-auto h-6 w-6 text-muted-foreground" />
          <p className="mt-2 text-[13px] font-semibold">No photos here yet</p>
          <p className="text-[12px] text-muted-foreground">{panel.enrolled ? "Results appear after the next run (or use Run now in Automations)." : "Turn the photo automation on for this client to start."}</p>
        </div>
      ) : (
        <div className="analytics-table-scroll overflow-x-auto rounded-2xl border border-border/60 max-h-[70vh]">
          <table className="w-full min-w-[1500px] text-[12.5px]">
            <thead className="sticky top-0 z-10 bg-card">
              <tr className="text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                {filter === "pending" && <th className="p-2 w-8" />}
                <th className="p-2">#</th><th className="p-2">File</th><th className="p-2">Service</th><th className="p-2">Location</th>
                <th className="p-2 w-[220px]">Alt text</th><th className="p-2 w-[260px]">Caption</th><th className="p-2">Keywords</th>
                <th className="p-2">Added</th><th className="p-2">Status</th><th className="p-2">Website</th><th className="p-2">GBP</th>
                {USAGE.map(([, l]) => <th key={l} className="p-2">{l}</th>)}
                <th className="p-2 w-[200px]">Notes / URL</th><th className="p-2" />
              </tr>
            </thead>
            <tbody>
              {shown.map((r, i) => {
                const usage = (r.usage as Record<string, boolean> | null) ?? {};
                const editable = r.status === "PENDING_APPROVAL";
                const issue = r.rejectReason ?? r.error ?? [r.gbpError, r.wpError].filter(Boolean).join(" · ");
                return (
                  <tr key={r.id} className="border-t border-border/50 align-top">
                    {filter === "pending" && (
                      <td className="p-2"><Checkbox checked={selected.has(r.id)} onCheckedChange={(v) => {
                        const n = new Set(selected); if (v) n.add(r.id); else n.delete(r.id); setSelected(n);
                      }} /></td>
                    )}
                    <td className="p-2 tabular-nums text-muted-foreground">{i + 1}</td>
                    <td className="p-2">
                      <a href={fileUrl(r)} target="_blank" rel="noreferrer" className="flex items-center gap-2 hover:underline">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={thumb(r)} alt="" className="h-10 w-14 rounded-md object-cover bg-muted" loading="lazy" />
                        <span className="max-w-[220px] truncate font-medium">{r.filename ?? r.sourceName ?? r.sourceFileId}</span>
                      </a>
                    </td>
                    <td className="p-2">{r.service ?? "—"}</td>
                    <td className="p-2 whitespace-nowrap">{r.city ? `${r.city}, ${r.state}` : "—"}</td>
                    <td className="p-2">{editable
                      ? <Input className="h-8" defaultValue={r.altText ?? ""} onBlur={(e) => e.target.value !== (r.altText ?? "") && run(() => updatePhoto(r.id, { altText: e.target.value }), "Alt text saved")} />
                      : r.altText ?? "—"}</td>
                    <td className="p-2">{editable
                      ? <Input className="h-8" defaultValue={r.caption ?? ""} onBlur={(e) => e.target.value !== (r.caption ?? "") && run(() => updatePhoto(r.id, { caption: e.target.value }), "Caption saved")} />
                      : r.caption ?? "—"}</td>
                    <td className="p-2 text-muted-foreground">{r.keywords ?? "—"}</td>
                    <td className="p-2 whitespace-nowrap tabular-nums">{format(r.createdAt, "MMM d, yyyy")}</td>
                    <td className="p-2">
                      <span title={issue || undefined} className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${STATUS_CHIP[r.status]}`}>{STATUS_LABEL[r.status]}</span>
                      {issue && <p className="mt-1 max-w-[180px] text-[11px] text-muted-foreground line-clamp-2">{issue}</p>}
                    </td>
                    <td className="p-2">{r.wpUrl ? <a href={r.wpUrl} target="_blank" rel="noreferrer" className="text-primary"><Check className="h-4 w-4" /></a> : <Checkbox checked={false} disabled />}</td>
                    <td className="p-2">{r.gbpMediaName ? <Check className="h-4 w-4 text-emerald-500" /> : <Checkbox checked={false} disabled />}</td>
                    {USAGE.map(([k]) => (
                      <td key={k} className="p-2"><Checkbox checked={!!usage[k]} onCheckedChange={(v) => {
                        patchLocal(r.id, { usage: { ...usage, [k]: !!v } });
                        updatePhoto(r.id, { usage: { [k]: !!v } });
                      }} /></td>
                    ))}
                    <td className="p-2"><Input className="h-8" defaultValue={r.notes ?? ""} placeholder="Where used…"
                      onBlur={(e) => e.target.value !== (r.notes ?? "") && updatePhoto(r.id, { notes: e.target.value })} /></td>
                    <td className="p-2 whitespace-nowrap">
                      {r.status === "PENDING_APPROVAL" && (<>
                        <Button size="icon" variant="ghost" className="h-8 w-8 text-emerald-600 dark:text-emerald-300" disabled={busy} title="Approve" onClick={() => approve([r.id])}><Check className="h-4 w-4" /></Button>
                        <Button size="icon" variant="ghost" className="h-8 w-8 text-rose-600 dark:text-rose-300" disabled={busy} title="Reject" onClick={() => run(() => rejectPhoto(r.id), "Rejected")}><X className="h-4 w-4" /></Button>
                      </>)}
                      {(r.status === "PARTIAL" || r.status === "FAILED") && (
                        <Button size="icon" variant="ghost" className="h-8 w-8" disabled={busy} title="Retry" onClick={() => run(() => retryPhoto(r.id), "Retried")}><RotateCcw className="h-4 w-4" /></Button>
                      )}
                      {(r.status === "REJECTED_AI" || r.status === "REJECTED_TEAM") && (
                        <Button size="icon" variant="ghost" className="h-8 w-8" disabled={busy} title="Restore (reconsidered next run)" onClick={() => run(() => restorePhoto(r.id), "Restored")}><Undo2 className="h-4 w-4" /></Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Wire the tab** in `GbpManagerView.tsx` as listed under Files.
- [ ] **Step 3: Verify** — `npx tsc --noEmit`, `npm run lint`. User runs `npm run dev`; open `/tools/gbp` → a client → Photos: empty state, enrollment switch toggles (and the Automations Clients tab reflects it), filter chips, CSV. Seed 3 fake `PhotoCandidate` rows via `npx prisma studio` (pending, published, rejected) to check each row state; delete them after. Light + dark, 375px width (table scrolls sideways, strip wraps). Follow `docs/ui-patterns.md` §13.5 alignment.
- [ ] **Step 4: Commit (only if asked)** — `feat(gbp): Photos results table with approvals`

---

### Task 16: End-to-end verification, docs, roadmap

**Files:**
- Modify: `CLAUDE.md` (new "Photo Optimization Automation" subsection under the AI Agents / Automations area: flow, models, MCP tools, env `DISCORD_WEBHOOK_PHOTO_OPTIMIZATION`), `docs/superpowers/goals/2026-09-27-bryce-roadmap.md` (tick goal-2 boxes)

- [ ] **Step 1: Full suite** — `npx tsc --noEmit`, `npm run lint`, `npx jest` → all green.
- [ ] **Step 2: Pilot run (needs the user's OK + a pilot client).** On the pilot: set Photo settings (1+ location, approval on), confirm the client has services + AI Context + a GBP location + a Drive folder with a few photos, enroll it, **Run now** on the Automations Clients tab. Expect the run log's first line to be an `OK — …` headline (or a clear `BLOCKED — …`), rows in Tools → GBP → Photos, and optimized files in the client's "Optimized Photos" folder (open one: 2048px, filename convention, GPS in EXIF, no camera EXIF).
- [ ] **Step 3: One live publish (needs the user's OK).** Approve one photo. Confirm it on the GBP listing (Photos) and, if WP is configured, in the WP media library + gallery page. If the user wants it removed afterwards, delete it on GBP/WP manually.
- [ ] **Step 4: HEIC check** — include one iPhone HEIC photo in the pilot folder; confirm preview + optimized output work (Drive rendition path). If Drive returns no `thumbnailLink` for a fresh HEIC, it shows as `FAILED — HEIC photo has no Drive rendition yet` and is retried next run; note it for the user.
- [ ] **Step 5: Docs** — update `CLAUDE.md` and the roadmap as listed.
- [ ] **Step 6: Commit (only if asked)** — `docs: photo optimization automation`
