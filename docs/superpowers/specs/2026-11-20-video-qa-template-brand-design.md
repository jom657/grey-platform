# Q&A short template with client brand: design

Date: 2026-11-20. Status: draft for approval.

## Intent

The video editor's "Blog → Q&A short" preset makes flat, generic videos: one static text card per question on a stock blue background, single-word captions, no imagery (v1 of "Hire an SEO Agency in Arizona: 7 Questions to Ask"). The cause is that Claude designs every short from scratch from a one-paragraph brief, and gets no brand data (the editor sends only the client's notes, `src/lib/video-editor/run.ts:114`).

A hand-built test (v2, same voiceover) proved a designed HyperFrames composition looks far better: something changes every 1–3 s (question words revealed as spoken, animated price range, count-up, drawn timeline, red-flag card, lock/unlock), 2–4-word captions with the active word highlighted, brand colours, a clean end card, 10 Mb/s.

The user wants that design as a **template**, but with the **background colour, colour combination and logo taken from each client's own data**, not Magnet's. When a client has none, the run detects them from the client's website **and saves them to the client**, so the next run already has a reference.

## Goals

- One reusable Q&A short template on the sidecar that the agent fills with content instead of designing.
- Each video uses the client's background, colour combination and logo.
- Brand comes from data the team already maintains; missing brand is detected from the site once and saved back where the team can see and correct it.
- Same polished result on every run.

## Non-goals

- Fonts from client data. The template keeps its own typefaces (Archivo display + Inter Tight body); client site fonts are often paid or unloadable in a render. Can be added later.
- Several template styles / per-trade looks. One layout; brand changes the colours and logo only.
- Applying the template to other presets. They get the BRAND section in their prompt; their layouts don't change.
- The Blog video automation (`src/lib/blog/video/`): no longer started from the UI, left untouched.
- A light-background variant. Every video uses a dark background derived from the client's colours (stable from run to run, no headless browser needed to measure a site). A light variant can come later as a saved key the team sets.
- A new brand editor screen. Corrections happen in the existing Client Details tab.

## Anti-goals (a failure even if it works)

- A white-label client's video showing Magnet's name, logo or colours, or the agency's logo.
- Unreadable text because a brand colour was dropped on a background without a contrast check.
- Overwriting brand values the team typed in.
- A wrong logo (partner badge, "Google Guaranteed" seal, a client's client logo) going out unchecked with no way to fix it.

## Constraints

- Every LLM call stays on the sidecar (`runSidecarPrompt`); brand detection and colour roles are plain code in MagnetOS, no LLM.
- Client sites often show the sidecar's datacenter IP a captcha, so **MagnetOS** reads the site and fetches the logo, never the sidecar (same reason as `reference.ts`).
- Shared prod DB: no migration is needed by this design (see Data). If one becomes necessary it's additive only, written with the Write tool.
- Single Railway instance; no new workers.

## Approaches considered

- **A. Saved brand per client, filled from existing data (picked).** Read the brand the team already keeps; the team corrects it in one place; every video uses it.
- **B. Work it out every run, save nothing.** No UI work, but bad guesses can't be corrected and the same client can look different from video to video.
- **C. The agent extracts the brand during the run** (e.g. dembrandt on the sidecar). Least MagnetOS work, but captchas block the sidecar and nobody checks the result.

**Picked: A, with B as its fallback that saves.** When none of the stored sources has a colour or logo, the run detects them from the website (B) and writes them into the client's Client Details fields so the next run reads them like any other stored value.

## Design

### 1. Brand sources and order (MagnetOS, `src/lib/video-editor/brand.ts`, new)

`resolveClientBrand(clientAccountId)` returns `{ colors: string[], logoUrl: string | null, source: per-field "client-details" | "overview" | "agents-client" | "blog-design" | "detected" }`. First non-empty wins, per field (colours and logo resolved separately):

1. **Client Details tab** (`ProjectOverview.sectionData.frontPage.brandColors` / `.logo` of the client's project). This is where detected values are saved, so after the first detection it's always hit.
2. `ProjectOverview.brandColors` column (onboarding writes free text here, so parse it the same way as 1).
3. AI-Agents `Client` linked to the account: `primaryColor`, `secondaryColor`, `accentColor`, `logoUrl`.
4. Blog design settings (`BlogAutomationConfig.design` accent / dark, `src/lib/blog/template/brand.ts`).
5. **Detect from the website** (`ClientAccount.website`), see 2.

`brandColors` (both 1 and 2) is free text; tolerate a JSON list too. Parse every hex in it (`#abc` / `#aabbcc`); words with no hex ("blue and orange") count as empty for colours.

### 2. Detect from site and save (fallback B)

- Colours: reuse the parsing in `src/lib/blog/template/detect.ts` (Elementor global colours, WP theme presets, `theme-color`), using its full `found` list (up to 12), not only `pickBrand`'s two picks.
- Logo, best first: schema.org `Organization.logo` in JSON-LD; `<img>` inside the header/`.site-logo`/`.custom-logo` (WordPress `custom_logo`, Elementor site-logo widget); `og:image` only if square-ish and small; `apple-touch-icon` last. Skip images whose filename/alt match badge words (google-guaranteed, bbb, angi, homeadvisor, partner, award, badge, seal).
- Fetch: direct with a browser UA and the `looksBlocked` check (`reference.ts`); if blocked, Jina Reader with its HTML return format (`X-Return-Format: html`), then fetch the linked stylesheets the same way. `detectSiteBrand` currently throws on a failed home page; the new detector returns empty instead. Still nothing → neutral palette, a SYSTEM note in the thread ("couldn't read the brand from <site>; add it in Client Details"), nothing saved. Read-only.
- **Save:** write the found hex list into `frontPage.brandColors` and the logo URL into `frontPage.logo` **only where empty** (Brand Colors with words but no hex, e.g. "navy and gold", keeps its text and gets ` (detected: #…, #…)` appended), plus `frontPage.brandDetectedAt` (ISO date). Runs can start with no session (`finishRun`, blog Q&A), so this goes through a new system-actor helper in `src/lib/` (no `getSessionUser` / `ensureProjectAccess`) that reads `sectionData`, merges only the empty keys, saves, and still calls `upsertClientAccountForProject` so the hub sync is kept. Nothing found → save nothing; the run uses the neutral palette (4).
- **Client Details shows** a small "Auto-detected from the website, check it" hint next to Logo / Brand Colors while `brandDetectedAt` is set. The tab saves the whole `frontPage` object, so the overview save action clears `brandDetectedAt` only when `logo` or `brandColors` actually changed (server-side diff against the stored value). A "Looks right" link next to the hint clears it without other changes.

### 3. Colour roles (MagnetOS, deterministic, unit-tested)

`brandRoles(colors, siteIsLight)` turns the list into the template's tokens:

- `bg`: the client's darkest brand colour if luminance < 0.06, else the main colour darkened to luminance ≈ 0.03–0.05 (keeps its hue, so a green brand gets a deep green background).
- `bg2`: a lighter/brighter step of `bg` for the glow and cards.
- `accent`: the most saturated remaining colour (`pickBrand`); if it fails WCAG 3:1 against `bg`, lighten/darken it until it passes.
- `text` / `muted`: white or near-black by contrast with `bg` (≥ 4.5:1); `muted` at 70 % of that.
- `onAccent`: text colour for the URL pill, by contrast with `accent`.

Only one colour → derive `bg` and `accent` from it (shade + tint). No colours at all → a neutral slate palette, never Magnet blue/orange.

### 4. Logo handling

- MagnetOS serves the logo to the run through a new token route `GET /api/video/runs/[runId]/brand/logo?t=` (fetches the URL server-side, follows Drive file links via our Drive client, caps size). The sidecar never touches the client site.
- The template checks the logo's luminance against `bg`: a dark logo on a dark background gets a white rounded plate behind it.
- No logo → a text wordmark of `ClientAccount.businessName` in the display font.

### 5. Prompt

`buildEditorPrompt` gets a **BRAND** section for every editor run with a client: the resolved roles as hex, the logo route URL (or "none: use the business name wordmark"), and where each value came from.

### 6. Template (sidecar repo, `video-editor/templates/qa-short/`)

- The v2 composition turned into a template: `index.html` reads `brand.json` (roles + logo path + business name + site) and `content.json` (scenes), builds the timeline from them. No hard-coded copy or colours.
- Scene types the agent can pick per answer: `question` (words revealed on the word timings), `range` (two values + bar), `stat` (count-up number + unit + optional check line), `timeline` (axis + up to two bands + curve), `warning` (flagged quote, struck through), `statement` (icon + headline + sub, incl. lock/unlock), `checklist` (up to 3 ticked lines), `end` (logo/wordmark, "Read the full guide on", URL pill).
- Captions are built by the template from the transcript JSON (2–4 words, break on punctuation or gap > 0.35 s, active word in `accent`), hidden during `question` and `end` scenes.
- `MAGNETOS.md` gets a "Q&A short" section: copy the template, write `content.json` from the reference post (only facts the post makes, question count = what the title promises when the post has that many, else 3), generate the voiceover, transcribe, render `--quality delivery --video-bitrate 10M`, then check the contact sheet for clipping/overlap before registering. The preset text in `src/lib/video-editor/presets.ts` points to the template; `scripts/add-video-presets.ts` updates the live row.
- Vendored with HyperFrames pinned to the sidecar's version (0.7.109). Fonts bundled as local files in the template (no Google Fonts fetch at render).

### 7. Data

No schema change. Detected values live in the existing `ProjectOverview.sectionData.frontPage` keys (`logo`, `brandColors`) plus one new JSON key `brandDetectedAt`. A client without a project (no `ProjectOverview`) detects every run and saves nothing; the run notes it in the thread.

## White label

1. **Whose accounts?** None needed: detection reads the client's public website; no agency or house login is used.
2. **Does it reach the client?** No. The video goes to the team's Drive output folder as today. The template has no Magnet name, logo or colours anywhere; the neutral fallback palette is not Magnet's. The agency's `logoUrl` is never used: the video is the client's.
3. **Per-agency feature?** No new key; the video editor's existing gating applies.
4. **Data:** nothing goes to the magnet DB.
5. **What the team sees:** the "auto-detected" hint in Client Details, same for house and white-label clients.
6. **Agents:** no new MCP/REST surface.
7. **Tests:** a white-label client resolves its own brand (never the agency logo, never Magnet colours) next to the house-client test.

## Testing

- Jest: source order and per-field fallthrough; system-actor save fills only empty keys and calls the hub sync; hint cleared only on a real logo/colour change or "Looks right"; blocked site → nothing saved + thread note; hex parsing of free text; `brandRoles` contrast guarantees (accent ≥ 3:1, text ≥ 4.5:1) over a table of real client palettes incl. light brands and single-colour brands; detection save only fills empty fields and sets `brandDetectedAt`; editing clears the hint; logo badge filter; white-label test.
- Sidecar: render the template with three brand.json fixtures (dark brand, light brand, no logo) and check the contact sheets.
- Live: re-run the Arizona post on staging and one white-label client's post.

## Left to the builder

- Exact luminance thresholds and tint math, as long as the contrast guarantees hold.
- Logo size caps and how to normalise it (sharp is not a dependency; serving the original PNG/JPEG/SVG/WebP with a size cap and letting the sidecar convert with ffmpeg is fine).
- Wording of the Client Details hint.
