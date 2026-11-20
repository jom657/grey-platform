# Q&A Short Template with Client Brand: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Video editor runs get each client's colours and logo (from client data, else detected from the site and saved back), and the "Blog → Q&A short" preset renders from a designed HyperFrames template that uses them.

**Architecture:** MagnetOS resolves a brand per client (`src/lib/video-editor/brand*.ts`), turns its colours into contrast-safe roles, serves the logo through a run-token route, and adds a BRAND section to the editor prompt. The sidecar gets a `qa-short` template that reads `brand.json` + `content.json` + the transcript; the agent only writes content.

**Tech Stack:** Next.js 16 / TypeScript / Prisma 7 / Jest; sharp (already used by `src/app/api/video/runs/[runId]/sources/[fileId]/route.ts`); HyperFrames 0.7.109 + GSAP 3.14.2 on the sidecar.

**Spec:** `docs/superpowers/specs/2026-11-20-video-qa-template-brand-design.md`

## Global Constraints

- No LLM calls in any brand code; every LLM call stays on the sidecar (`runSidecarPrompt`).
- MagnetOS reads client sites and fetches logos; the sidecar never fetches a client site.
- No schema migration. New stored data: `frontPage.brandDetectedAt` (ISO string) inside `ProjectOverview.sectionData`.
- Detected values fill **only empty** `frontPage.logo` / `frontPage.brandColors`; never overwrite team-typed values (see Review Focus 1 for text without hex).
- Never use Magnet colours/logo or `Agency.logoUrl` for a client's brand. Neutral fallback palette: `bg #0F172A`, `accent #38BDF8` (slate/sky, not Magnet blue/orange).
- Contrast guarantees: `accent` vs `bg` ≥ 3:1; `text` vs `bg` ≥ 4.5:1; `onAccent` vs `accent` ≥ 4.5:1.
- Dark background only (no light variant).
- HyperFrames pinned to 0.7.109; fonts bundled locally in the template (no Google Fonts at render).
- Repo rules: never commit unless the user asked; stage specific files only; `npx tsc --noEmit` and `npm run lint` clean; commit prefix `feat(video):`.

## Review Focus

1. **Client Details `brandColors` holds words but no hex ("navy and gold")** → colours count as empty, detection runs, and the save **appends** ` (detected: #aaaaaa, #bbbbbb)` to the existing text instead of replacing it; next run parses those hexes. Test in Task 3.
2. **Stored logo URL is dead, an HTML page, or a huge image** → the logo route answers 404 (not 500), the prompt still names the route, and MAGNETOS.md says a 404 means "use the wordmark". Test in Task 4.
3. **Single very light brand colour (e.g. only `#FFD400`)** → `bg` is a dark shade of the same hue and all three contrast guarantees hold. Test in Task 1.
4. **White-label client whose agency has `logoUrl` and no agents `Client` row** → resolved logo is null (wordmark), never the agency logo; colours never Magnet's. Test in Task 3.
5. **Client account with no project (no ProjectOverview)** → detection runs every time, nothing is saved, no throw, run continues. Test in Task 3.

---

### Task 1: Colour parsing and roles

**Files:**
- Create: `src/lib/video-editor/brand-roles.ts`
- Test: `src/lib/video-editor/__tests__/brand-roles.test.ts`

**Interfaces:**
- Consumes: `normalize`, `luminance`, `contrast` from `src/lib/blog/template/brand.ts`.
- Produces:
  - `parseHexList(raw: unknown): string[]` — accepts free text, a JSON string array, or an array; returns uppercase `#RRGGBB`, `#abc` expanded, de-duplicated, in order.
  - `type BrandRoles = { bg: string; bg2: string; accent: string; text: string; muted: string; onAccent: string }`
  - `brandRoles(colors: string[]): BrandRoles`
  - `NEUTRAL_ROLES: BrandRoles` (from bg `#0F172A`, accent `#38BDF8`).

- [ ] **Step 1: Write the failing tests**

```ts
import { parseHexList, brandRoles, NEUTRAL_ROLES } from "@/lib/video-editor/brand-roles";
import { contrast, luminance } from "@/lib/blog/template/brand";

test("parseHexList reads free text, JSON and short hex", () => {
  expect(parseHexList("Blue #1962a3 and orange #F70")).toEqual(["#1962A3", "#FF7700"]);
  expect(parseHexList('["#112233","#112233"]')).toEqual(["#112233"]);
  expect(parseHexList("navy and gold")).toEqual([]);
  expect(parseHexList(null)).toEqual([]);
});

const ok = (r: ReturnType<typeof brandRoles>) => {
  expect(contrast(r.accent, r.bg)).toBeGreaterThanOrEqual(3);
  expect(contrast(r.text, r.bg)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(r.onAccent, r.accent)).toBeGreaterThanOrEqual(4.5);
  expect(luminance(r.bg)).toBeLessThan(0.06);
};

test.each([
  [["#1962A3", "#FF7700"]],            // Magnet-style blue + orange
  [["#231129", "#FFC30C"]],            // Believe Plumbing (dark + yellow)
  [["#FFD400"]],                       // single light colour
  [["#2E7D32"]],                       // single mid green
  [["#FFFFFF", "#000000", "#C62828"]], // neutrals + one brand red
])("brandRoles keeps contrast for %j", (colors) => ok(brandRoles(colors)));

test("dark brand colour is used as bg as-is", () => {
  expect(brandRoles(["#231129", "#FFC30C"]).bg).toBe("#231129");
});

test("bg keeps the brand hue when derived", () => {
  const bg = brandRoles(["#2E7D32"]).bg; // green → deep green
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(bg.slice(i, i + 2), 16));
  expect(g).toBeGreaterThan(r);
  expect(g).toBeGreaterThan(b);
});

test("no colours → neutral roles", () => {
  expect(brandRoles([])).toEqual(NEUTRAL_ROLES);
  ok(NEUTRAL_ROLES);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx jest src/lib/video-editor/__tests__/brand-roles.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `brand-roles.ts`**

Rules from the spec §3: `bg` = darkest colour with luminance < 0.06, else the most saturated non-neutral colour darkened in HSL (keep hue, lower lightness) until luminance is in 0.03–0.05. `bg2` = `bg` lightened ~12 % (cards/glow). `accent` = most saturated remaining colour (ignore pure white/black); if none, a lightened tint of `bg`'s hue; then step lightness up until `contrast(accent, bg) ≥ 3`. `text` = `#FFFFFF` (always passes on a dark bg; assert in code). `muted` = `text` mixed 30 % toward `bg`. `onAccent` = `#FFFFFF` or `#111111`, whichever has higher contrast with `accent`; if neither reaches 4.5, darken/lighten `accent` until one does. Write small HSL helpers locally.

- [ ] **Step 4: Run to verify pass**

Run: `npx jest src/lib/video-editor/__tests__/brand-roles.test.ts`
Expected: PASS.

- [ ] **Step 5: Stage**

`git add src/lib/video-editor/brand-roles.ts src/lib/video-editor/__tests__/brand-roles.test.ts`

---

### Task 2: Detect colours and logo from the website

**Files:**
- Create: `src/lib/video-editor/brand-detect.ts`
- Test: `src/lib/video-editor/__tests__/brand-detect.test.ts`

**Interfaces:**
- Consumes: `colorsFromCss` from `src/lib/blog/template/detect.ts`; `looksBlocked` from `src/lib/video-editor/reference.ts`; `parseHexList` (Task 1).
- Produces:
  - `type FetchFn = (url: string, init?: RequestInit) => Promise<Response>`
  - `findLogo(html: string, baseUrl: string): string | null`
  - `type DetectedBrand = { colors: string[]; logoUrl: string | null }`
  - `detectBrandFromSite(website: string, fetchFn?: FetchFn): Promise<DetectedBrand | null>` — null when nothing at all was found or the site couldn't be read. Never throws.

- [ ] **Step 1: Write the failing tests**

```ts
import { findLogo, detectBrandFromSite } from "@/lib/video-editor/brand-detect";

const base = "https://acme-roofing.com";

test("JSON-LD Organization.logo wins", () => {
  const html = `<script type="application/ld+json">{"@type":"Organization","logo":"/wp-content/logo.png"}</script>
    <header><img class="custom-logo" src="/other.png"></header>`;
  expect(findLogo(html, base)).toBe("https://acme-roofing.com/wp-content/logo.png");
});

test("custom-logo img in the header", () => {
  expect(findLogo(`<header><a><img class="custom-logo" src="https://cdn.x/acme.svg"></a></header>`, base)).toBe("https://cdn.x/acme.svg");
});

test("badge images are skipped", () => {
  const html = `<header><img class="site-logo" src="/google-guaranteed-badge.png" alt="Google Guaranteed"><img class="site-logo" src="/acme.png"></header>`;
  expect(findLogo(html, base)).toBe("https://acme-roofing.com/acme.png");
});

test("apple-touch-icon is the last resort; nothing → null", () => {
  expect(findLogo(`<link rel="apple-touch-icon" href="/icon-180.png">`, base)).toBe("https://acme-roofing.com/icon-180.png");
  expect(findLogo(`<p>hi</p>`, base)).toBeNull();
});

const res = (body: string, status = 200) => new Response(body, { status });

test("reads Elementor colours + logo from the home page", async () => {
  const fetchFn = jest.fn(async () => res(`<style>:root{--e-global-color-primary:#0A2342;--e-global-color-accent:#C9A227}</style><header><img class="custom-logo" src="/l.png"></header>`));
  expect(await detectBrandFromSite("acme-roofing.com", fetchFn)).toEqual({ colors: ["#0A2342", "#C9A227"], logoUrl: "https://acme-roofing.com/l.png" });
});

test("blocked home page falls back to Jina with HTML return format", async () => {
  const fetchFn = jest.fn()
    .mockResolvedValueOnce(res("<title>Just a moment...</title>", 403))
    .mockResolvedValueOnce(res(`<meta name="theme-color" content="#123456">`));
  const out = await detectBrandFromSite(base, fetchFn);
  expect(fetchFn.mock.calls[1][0]).toBe(`https://r.jina.ai/${base}`);
  expect((fetchFn.mock.calls[1][1]?.headers as Record<string, string>)["X-Return-Format"]).toBe("html");
  expect(out?.colors).toEqual(["#123456"]);
});

test("unreadable site → null, no throw", async () => {
  const fetchFn = jest.fn(async () => { throw new Error("ECONNRESET"); });
  await expect(detectBrandFromSite(base, fetchFn)).resolves.toBeNull();
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx jest src/lib/video-editor/__tests__/brand-detect.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `brand-detect.ts`**

Logo order (spec §2): JSON-LD `Organization`/`LocalBusiness` `.logo` (string or `{url}`) → `<img>` whose class/id/parent class matches `custom-logo|site-logo|elementor-widget-theme-site-logo|logo` → `og:image` only when its `og:image:width`/`height` are both ≤ 600 and within 2:1 → `apple-touch-icon`. Skip any candidate whose src or alt matches `/google[-_ ]?guaranteed|bbb|angi|homeadvisor|partner|award|badge|seal|trust/i`. Resolve relative URLs against `baseUrl`. Fetch: direct with the browser UA from `detect.ts`, 12 s timeout; if `!ok` or `looksBlocked(status, html)` → `https://r.jina.ai/<url>` with header `X-Return-Format: html` (add `Authorization: Bearer ${JINA_API_KEY}` when set). CSS: inline `<style>` + up to 4 linked sheets matching the `detect.ts` filter, fetched the same way. Colours: `colorsFromCss` + `theme-color` meta, mapped to hex, capped at 12.

- [ ] **Step 4: Run to verify pass**

Run: `npx jest src/lib/video-editor/__tests__/brand-detect.test.ts`
Expected: PASS.

- [ ] **Step 5: Stage**

`git add src/lib/video-editor/brand-detect.ts src/lib/video-editor/__tests__/brand-detect.test.ts`

---

### Task 3: Resolve a client's brand and save detections

**Files:**
- Create: `src/lib/video-editor/brand.ts`
- Test: `src/lib/video-editor/__tests__/brand.test.ts` (mock `@/lib/prisma` and `@/lib/clients/upsert` the way `run.test.ts` mocks prisma)

**Interfaces:**
- Consumes: `parseHexList`, `brandRoles`, `BrandRoles` (Task 1); `detectBrandFromSite`, `DetectedBrand`, `FetchFn` (Task 2); `parseFrontPage`, `upsertClientAccountForProject` from `src/lib/clients/upsert.ts`; `parseDesign` from `src/lib/blog/template/brand.ts`.
- Produces:
  - `type BrandSource = "client-details" | "overview" | "agents-client" | "blog-design" | "detected" | "none"`
  - `type ResolvedBrand = { colors: string[]; logoUrl: string | null; roles: BrandRoles; businessName: string; website: string | null; source: { colors: BrandSource; logo: BrandSource }; detectFailed: boolean }`
  - `resolveClientBrand(clientAccountId: string, opts?: { detect?: boolean; fetchFn?: FetchFn }): Promise<ResolvedBrand>` — `detect` defaults to `false`; when true and colours or logo are still missing after sources 1–4, calls `detectBrandFromSite`, then `saveDetectedBrand`. `detectFailed` = detection was attempted and found nothing.
  - `saveDetectedBrand(projectId: string, found: DetectedBrand): Promise<boolean>` — system actor (no session); returns whether anything was written.

- [ ] **Step 1: Write the failing tests**

Fixture helper builds a `clientAccount.findUnique` result with `businessName`, `website`, `agency`, `agentClient`, `blogConfig.design`, `project.overview.{brandColors, sectionData}`.

```ts
test("Client Details colours + logo win over every other source", async () => {
  // frontPage.brandColors "#0A2342, #C9A227", frontPage.logo "https://acme.com/l.png", agentClient.primaryColor "#FF0000"
  const b = await resolveClientBrand("ca1");
  expect(b.colors).toEqual(["#0A2342", "#C9A227"]);
  expect(b.logoUrl).toBe("https://acme.com/l.png");
  expect(b.source).toEqual({ colors: "client-details", logo: "client-details" });
});

test("per-field fallthrough: colours from overview column, logo from agents client", async () => {
  // frontPage empty; overview.brandColors "Navy #0A2342"; agentClient.logoUrl "https://x/l.png"
  const b = await resolveClientBrand("ca1");
  expect(b.source).toEqual({ colors: "overview", logo: "agents-client" });
});

test("blog design accent/dark used when nothing else has colours", async () => {
  // blogConfig.design { accent: "#C62828", dark: "#1B1B1B" }
  expect((await resolveClientBrand("ca1")).colors).toEqual(["#1B1B1B", "#C62828"]);
});

test("detect=false never touches the network", async () => {
  const fetchFn = jest.fn();
  const b = await resolveClientBrand("ca1", { fetchFn });
  expect(fetchFn).not.toHaveBeenCalled();
  expect(b.source.colors).toBe("none");
  expect(b.roles).toEqual(NEUTRAL_ROLES);
});

test("detect=true saves found values into empty Client Details fields + brandDetectedAt, then hub sync", async () => {
  // detectBrandFromSite mocked → { colors: ["#0A2342"], logoUrl: "https://acme.com/l.png" }
  await resolveClientBrand("ca1", { detect: true });
  const saved = JSON.parse(prismaMock.projectOverview.update.mock.calls[0][0].data.sectionData).frontPage;
  expect(saved.brandColors).toBe("#0A2342");
  expect(saved.logo).toBe("https://acme.com/l.png");
  expect(typeof saved.brandDetectedAt).toBe("string");
  expect(upsertClientAccountForProject).toHaveBeenCalledWith("p1");
});

test("team-typed logo is never overwritten", async () => {
  // frontPage.logo "https://team/l.png", no colours; detection finds colours + another logo
  await resolveClientBrand("ca1", { detect: true });
  const saved = JSON.parse(prismaMock.projectOverview.update.mock.calls[0][0].data.sectionData).frontPage;
  expect(saved.logo).toBe("https://team/l.png");
});

test("words without hex get detected hexes appended, text kept", async () => {
  // frontPage.brandColors "navy and gold"; detection → ["#0A2342", "#C9A227"]
  await resolveClientBrand("ca1", { detect: true });
  const saved = JSON.parse(prismaMock.projectOverview.update.mock.calls[0][0].data.sectionData).frontPage;
  expect(saved.brandColors).toBe("navy and gold (detected: #0A2342, #C9A227)");
});

test("white-label: agency logo is never used, roles never Magnet's", async () => {
  // agency { kind: "WHITE_LABEL", logoUrl: "https://agency/logo.png" }, no agentClient, no frontPage logo
  const b = await resolveClientBrand("ca1");
  expect(b.logoUrl).toBeNull();
  expect([b.roles.bg, b.roles.accent]).not.toContain("#1962A3");
});

test("no project: detects, saves nothing, does not throw", async () => {
  // clientAccount.project = null
  const b = await resolveClientBrand("ca1", { detect: true });
  expect(prismaMock.projectOverview.update).not.toHaveBeenCalled();
  expect(b.source.colors).toBe("detected");
});

test("detection finds nothing → detectFailed, nothing saved", async () => {
  // detectBrandFromSite mocked → null
  const b = await resolveClientBrand("ca1", { detect: true });
  expect(b.detectFailed).toBe(true);
  expect(prismaMock.projectOverview.update).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx jest src/lib/video-editor/__tests__/brand.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `brand.ts`**

One `prisma.clientAccount.findUnique` selecting `businessName, website, agentClient { primaryColor, secondaryColor, accentColor, logoUrl }, blogConfig { design }, project { id, overview { brandColors, sectionData } }`. Do not select `agency.logoUrl`. Colours order: frontPage.brandColors → overview.brandColors → agentClient [primary, secondary, accent] → `parseDesign(blogConfig.design)` as `[dark, accent]`. Logo order: frontPage.logo → agentClient.logoUrl. `saveDetectedBrand`: read `sectionData` fresh, merge only empty keys (Review Focus 1 append rule for text-without-hex), set `brandDetectedAt: new Date().toISOString()` only if something was written, `prisma.projectOverview.update`, then `upsertClientAccountForProject(projectId)` in try/catch (log, don't throw).

- [ ] **Step 4: Run to verify pass**

Run: `npx jest src/lib/video-editor/__tests__/brand.test.ts`
Expected: PASS.

- [ ] **Step 5: Stage**

`git add src/lib/video-editor/brand.ts src/lib/video-editor/__tests__/brand.test.ts`

---

### Task 4: Logo route for the run

**Files:**
- Create: `src/app/api/video/runs/[runId]/brand/logo/route.ts`
- Create: `src/lib/video-editor/logo-fetch.ts`
- Test: `src/lib/video-editor/__tests__/logo-fetch.test.ts`

**Interfaces:**
- Consumes: `runForToken` from `src/lib/video-editor/run.ts`; `resolveClientBrand` (Task 3, `detect: false`); `fetchFullImage` from `src/lib/photos/drive.ts`.
- Produces:
  - `driveFileIdFromUrl(url: string): string | null` — `drive.google.com/file/d/<id>/…`, `open?id=<id>`, `uc?id=<id>`.
  - `fetchLogoPng(url: string, fetchFn?: FetchFn): Promise<Buffer | null>` — Drive ids via `fetchFullImage`, else HTTP GET (12 s, 8 MB cap, must be `image/*`); converts with sharp (`density: 300` for SVG) to PNG, max 1200 px on the long side, alpha kept. Any failure → null.
  - Route `GET /api/video/runs/[runId]/brand/logo?t=` → 200 `image/png`, 403 bad token, 404 no logo / unreachable logo.

- [ ] **Step 1: Write the failing tests**

```ts
import { driveFileIdFromUrl, fetchLogoPng } from "@/lib/video-editor/logo-fetch";

test("drive URL forms", () => {
  expect(driveFileIdFromUrl("https://drive.google.com/file/d/AbC123_x/view?usp=sharing")).toBe("AbC123_x");
  expect(driveFileIdFromUrl("https://drive.google.com/open?id=AbC123_x")).toBe("AbC123_x");
  expect(driveFileIdFromUrl("https://acme.com/logo.png")).toBeNull();
});

test("HTML page instead of an image → null", async () => {
  const fetchFn = jest.fn(async () => new Response("<html>", { headers: { "content-type": "text/html" } }));
  expect(await fetchLogoPng("https://acme.com/logo", fetchFn)).toBeNull();
});

test("404 → null", async () => {
  expect(await fetchLogoPng("https://acme.com/x.png", jest.fn(async () => new Response("", { status: 404 })))).toBeNull();
});

test("PNG in → PNG out, capped at 1200px", async () => {
  const big = await sharp({ create: { width: 3000, height: 1000, channels: 4, background: "#0A2342" } }).png().toBuffer();
  const out = await fetchLogoPng("https://acme.com/l.png", jest.fn(async () => new Response(big, { headers: { "content-type": "image/png" } })));
  const meta = await sharp(out!).metadata();
  expect(meta.format).toBe("png");
  expect(meta.width).toBe(1200);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx jest src/lib/video-editor/__tests__/logo-fetch.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `logo-fetch.ts` and the route**

Route mirrors `sources/[fileId]/route.ts`: `runForToken` → load `videoProject.clientAccountId` → `resolveClientBrand(id)` → `fetchLogoPng(logoUrl)` → `NextResponse` with `Content-Type: image/png`, `Cache-Control: no-store`.

- [ ] **Step 4: Run to verify pass**

Run: `npx jest src/lib/video-editor/__tests__/logo-fetch.test.ts`
Expected: PASS.

- [ ] **Step 5: Stage**

`git add src/lib/video-editor/logo-fetch.ts src/lib/video-editor/__tests__/logo-fetch.test.ts "src/app/api/video/runs/[runId]/brand/logo/route.ts"`

---

### Task 5: BRAND in the editor prompt and run

**Files:**
- Modify: `src/lib/video-editor/prompt.ts` (type `EditorPromptInput`, `buildEditorPrompt`)
- Modify: `src/lib/video-editor/run.ts:114-160` (`startRun`)
- Test: `src/lib/video-editor/__tests__/prompt.test.ts`, `src/lib/video-editor/__tests__/run.test.ts`

**Interfaces:**
- Consumes: `resolveClientBrand`, `ResolvedBrand` (Task 3); logo route path (Task 4).
- Produces: `EditorPromptInput.brand: ResolvedBrand | null` (new required field; existing test fixtures pass `brand: null`).

- [ ] **Step 1: Write the failing tests**

```ts
// prompt.test.ts
test("BRAND section lists roles, logo route and sources", () => {
  const brand = { colors: ["#0A2342", "#C9A227"], logoUrl: "https://acme.com/l.png", businessName: "Acme Roofing", website: "https://acme.com",
    roles: { bg: "#0A2342", bg2: "#1B3A5E", accent: "#C9A227", text: "#FFFFFF", muted: "#B5BDC8", onAccent: "#111111" },
    source: { colors: "client-details", logo: "detected" }, detectFailed: false } as const;
  const q = buildEditorPrompt({ ...base, brand });
  expect(q).toContain("BRAND");
  expect(q).toContain("- bg #0A2342, bg2 #1B3A5E, accent #C9A227, text #FFFFFF, muted #B5BDC8, onAccent #111111");
  expect(q).toContain(`- Logo: ${base.appUrl}/api/video/runs/${base.runId}/brand/logo?t=${base.token} (404 = use the business name wordmark)`);
  expect(q).toContain("- Business name: Acme Roofing");
  expect(q).toContain("- From: colours client-details, logo detected");
});

test("no logo → wordmark line", () => {
  const q = buildEditorPrompt({ ...base, brand: { ...brand, logoUrl: null, source: { colors: "none", logo: "none" } } });
  expect(q).toContain("- Logo: none, use the business name wordmark");
});

// run.test.ts
test("startRun resolves the brand with detection and notes a failed detection", async () => {
  // resolveClientBrand mocked → { ...brand, detectFailed: true, website: "https://acme.com" }
  await startRun(/* project with clientAccountId "ca1" */);
  expect(resolveClientBrand).toHaveBeenCalledWith("ca1", { detect: true });
  expect(prismaMock.videoMessage.create).toHaveBeenCalledWith(expect.objectContaining({
    data: expect.objectContaining({ role: "SYSTEM", content: "Couldn't read the brand from https://acme.com; add the logo and brand colours in the project's Client Details." }),
  }));
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx jest src/lib/video-editor/__tests__/prompt.test.ts src/lib/video-editor/__tests__/run.test.ts`
Expected: FAIL (no BRAND section, resolveClientBrand not called).

- [ ] **Step 3: Implement**

`buildEditorPrompt`: after the CLIENT block, when `i.brand` is set, push `"", "BRAND", roles line, logo line, business name line, "- Website: <url>" when set, "- From: …"`, plus `- The team's colours and logo: use exactly these, never Magnet's.` `startRun`: when `project.clientAccountId`, `resolveClientBrand(id, { detect: true }).catch(() => null)`; if `detectFailed`, create the SYSTEM message above (`.catch(() => undefined)` like the reference note).

- [ ] **Step 4: Run to verify pass**

Run: `npx jest src/lib/video-editor`
Expected: PASS (all video-editor suites).

- [ ] **Step 5: Stage**

`git add src/lib/video-editor/prompt.ts src/lib/video-editor/run.ts src/lib/video-editor/__tests__/prompt.test.ts src/lib/video-editor/__tests__/run.test.ts`

---

### Task 6: "Auto-detected" hint in Client Details

**Files:**
- Create: `src/lib/clients/brand-hint.ts`
- Modify: `src/actions/overview.ts` (`updateSectionData` frontPage branch; new action `dismissBrandHint`)
- Modify: `src/components/project/project-overview.tsx` (field rows for `logo` / `brandColors`, near line 682)
- Test: `src/lib/clients/__tests__/brand-hint.test.ts`

**Interfaces:**
- Produces:
  - `applyBrandHint(prev: FrontPage, incoming: FrontPage): FrontPage` — returns `incoming` with `brandDetectedAt` removed when `logo` or `brandColors` differ from `prev` (trimmed string compare); otherwise keeps `prev.brandDetectedAt` (the client may not send it back).
  - `dismissBrandHint(projectId: string): Promise<ActionResult>` — `getSessionUser` + `ensureProjectAccess`, deletes `frontPage.brandDetectedAt`, `revalidatePath`.

- [ ] **Step 1: Write the failing tests**

```ts
import { applyBrandHint } from "@/lib/clients/brand-hint";
const prev = { logo: "https://a/l.png", brandColors: "#0A2342", brandDetectedAt: "2026-11-20T00:00:00.000Z", website: "a.com" };

test("editing an unrelated field keeps the hint", () => {
  expect(applyBrandHint(prev, { ...prev, website: "b.com" }).brandDetectedAt).toBe(prev.brandDetectedAt);
});
test("hint survives a save that omits it", () => {
  const { brandDetectedAt, ...rest } = prev;
  expect(applyBrandHint(prev, rest).brandDetectedAt).toBe(brandDetectedAt);
});
test("changing logo or colours clears it", () => {
  expect(applyBrandHint(prev, { ...prev, logo: "https://a/new.png" }).brandDetectedAt).toBeUndefined();
  expect(applyBrandHint(prev, { ...prev, brandColors: "#0A2342, #C9A227" }).brandDetectedAt).toBeUndefined();
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx jest src/lib/clients/__tests__/brand-hint.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement**

In `updateSectionData`, when `sectionKey === "frontPage"`, set `data = applyBrandHint(current.frontPage ?? {}, data)` before merging. In the component, under the Logo and Brand Colors labels, when `frontPage.brandDetectedAt` is set, render a muted line "Auto-detected from the website, check it" and a text button "Looks right" calling `dismissBrandHint` then refreshing. Semantic tokens only (`text-muted-foreground`, `text-primary`); check light and dark mode in the browser.

- [ ] **Step 4: Run to verify pass, types, lint**

Run: `npx jest src/lib/clients && npx tsc --noEmit && npm run lint`
Expected: PASS, no type or lint errors.

- [ ] **Step 5: Stage**

`git add src/lib/clients/brand-hint.ts src/lib/clients/__tests__/brand-hint.test.ts src/actions/overview.ts src/components/project/project-overview.tsx`

---

### Task 7: The `qa-short` template on the sidecar

Repo: `D:\Magnet Marketing\magnetos\claude-sidecar`. Starting point: the approved v2 composition, saved during brainstorming at `C:\Users\PC\AppData\Local\Temp\claude\12c9aefd9ed3773c\090a1c91-ba00-41d7-add6-297e76c6beb5\scratchpad\qa2-index.src.html` (copy it into the repo first; that folder is temporary).

**Files:**
- Create: `video-editor/templates/qa-short/index.html`
- Create: `video-editor/templates/qa-short/fonts/` (Archivo 700/800/900, Inter Tight 500–900 `.woff2`, OFL licence files)
- Create: `video-editor/templates/qa-short/README.md` (the `brand.json` / `content.json` schema below)
- Create: `video-editor/templates/qa-short/fixtures/{dark-brand,light-brand,no-logo}/{brand.json,content.json,transcript.json}`
- Create: `video-editor/templates/qa-short/check.sh` (renders each fixture in draft and writes a `tile=6x3` contact sheet)
- Modify: `Dockerfile` (copy `video-editor/templates` next to MAGNETOS.md in the image), `video-editor/MAGNETOS.md` (new "Q&A short" section)

**Interfaces (files the agent writes, the template reads):**
- `brand.json`: `{ "roles": BrandRoles, "logo": "assets/logo.png" | null, "businessName": string, "site": string }`
- `content.json`: `{ "durationSec": number, "scenes": Scene[] }` where each `Scene` has `type`, `start`, `end` and per type:
  `question { n, of, label, text }` · `range { headline, chip?, low, high, unit }` · `stat { eyebrow?, label, prefix?, value: number, suffix?, check? }` · `timeline { eyebrow?, maxMonths, bands: [{ from, to, top, label }] (≤ 2) }` · `warning { flag, quote, verdict }` · `statement { icon: "lock"|"unlock"|"check"|"clock", headline, sub? , switchAt?, headline2? }` · `checklist { title, items (≤ 3) }` · `end { readLine, url }`.
- `transcript.json`: the `transcribe-magnetos.mjs` output (`words[]` with `start`/`end`).

- [ ] **Step 1: Write the fixtures and `check.sh`**

`dark-brand`: roles from `#231129`/`#FFC30C`, logo PNG. `light-brand`: roles from `["#FFD400"]`. `no-logo`: neutral roles, `logo: null`. Each content.json uses all eight scene types at least once across the three fixtures. `check.sh <fixture>` copies template + fixture into a temp dir, runs `npx --yes hyperframes@0.7.109 lint` then `render --quality draft`, then ffmpeg `fps=1/2.5,scale=360:-1,tile=6x3` → `out/<fixture>-sheet.jpg`.

- [ ] **Step 2: Run to verify failure**

Run: `bash video-editor/templates/qa-short/check.sh dark-brand`
Expected: FAIL (template missing).

- [ ] **Step 3: Implement the template**

Turn the v2 file into a data-driven composition: CSS variables from `brand.json.roles` (`--bg`, `--bg2`, `--accent`, `--text`, `--muted`, `--on-accent`), background glows from `bg2`/`accent`, local `@font-face` fonts. One builder function per scene type, reusing v2's animations; captions built from `transcript.json` exactly as v2 does (2–4 words, break on `.,?!` or gap > 0.35 s, active word in `--accent`), hidden during `question` and `end`. Logo: if `brand.logo` is set and its mean luminance (drawn to a canvas) is < 0.35 on our dark `bg`, place it on a white rounded plate; if null, render `businessName` as a wordmark in Archivo 900. Root `data-duration` and timeline end from `content.durationSec`. No hard-coded copy, colours, Magnet logo or URL.

- [ ] **Step 4: Run to verify pass on all fixtures**

Run: `for f in dark-brand light-brand no-logo; do bash video-editor/templates/qa-short/check.sh $f; done`
Expected: lint 0 errors each; three contact sheets with no clipped text, no overlap of captions with scene content, the logo plate on `dark-brand` only if its logo is dark, a wordmark on `no-logo`. Look at each sheet.

- [ ] **Step 5: Add MAGNETOS.md section and Dockerfile copy**

MAGNETOS.md "Q&A short" section: when the PRESET says Q&A short, copy `templates/qa-short/` into the project; write `brand.json` from the prompt's BRAND section (download the logo route to `assets/logo.png`; 404 → `logo: null`); write `content.json` from the REFERENCE (only facts the post states; as many questions as the title promises when the post answers that many, else 3; pick one answer scene type per answer); voiceover via `voiceover-magnetos.mjs`, transcribe, set scene times from the word timings; render `--quality delivery --video-bitrate 10M`, mux the voiceover + music; make the contact sheet and fix any clipping before registering. Never edit `index.html` except to fix a bug, and list that under "Decisions I made".

- [ ] **Step 6: Stage (sidecar repo)**

`git add video-editor/templates/qa-short video-editor/MAGNETOS.md Dockerfile`

---

### Task 8: Point the preset at the template, docs

**Files:**
- Modify: `src/lib/video-editor/presets.ts:107-115` (Blog → Q&A short `instructions`)
- Modify: `src/lib/video-editor/__tests__/presets.test.ts`
- Modify: `.claude/rules/video-editor.md` (one bullet: brand resolution + `brand/logo` route + `qa-short` template)

**Interfaces:**
- Consumes: Task 5's BRAND section, Task 7's template name.

- [ ] **Step 1: Write the failing test**

```ts
test("Q&A short preset uses the qa-short template and the BRAND section", () => {
  const qa = SEED_PRESETS.find((p) => p.name === "Blog → Q&A short")!;
  expect(qa.instructions).toContain("templates/qa-short");
  expect(qa.instructions).toContain("BRAND");
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx jest src/lib/video-editor/__tests__/presets.test.ts`
Expected: FAIL.

- [ ] **Step 3: Rewrite the instructions**

New text: "Build it with the qa-short template (MAGNETOS.md → Q&A short, `templates/qa-short`): fill content.json from the reference post and brand.json from the BRAND section. Questions the post really answers (as many as the title promises when the post answers them, else 3); each answer one or two short lines from the post, no facts or claims it doesn't make. Free voiceover, music low under it."

- [ ] **Step 4: Run tests, types, lint**

Run: `npx jest src/lib/video-editor && npx tsc --noEmit && npm run lint`
Expected: PASS, clean.

- [ ] **Step 5: Update the live preset row (needs the user's OK: shared prod DB)**

Ask first, then run: `npx tsx scripts/add-video-presets.ts "Blog → Q&A short"`. Check the script updates an existing row; if it only inserts missing seeds, extend it with an `--update` flag that overwrites `instructions` for the named preset, and test that path.

- [ ] **Step 6: Stage**

`git add src/lib/video-editor/presets.ts src/lib/video-editor/__tests__/presets.test.ts .claude/rules/video-editor.md` (+ `scripts/add-video-presets.ts` if changed)

---

### Task 9: Live check

- [ ] **Step 1:** Deploy the sidecar build with the template (user runs the deploy; confirm with them).
- [ ] **Step 2:** On staging, re-run "Make Q&A video" for the Arizona post. Expected: brand from Magnet's own Client Details or detected and saved; video matches v2's quality; captions synced.
- [ ] **Step 3:** Run one white-label client's post. Expected: the client's own colours and logo (or wordmark), no Magnet or agency branding, Client Details shows the auto-detected hint if detection ran.
- [ ] **Step 4:** Check Client Details hint and "Looks right" in light and dark mode.
