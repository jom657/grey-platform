# Content placements: design

Status: implemented (2026-11-04), not yet verified in the browser
Branch: builds on `feat/meta-social` (Facebook / Instagram connectors and Reels)

## Why

Every blog post now goes to several places: the client's WordPress, the Google
Business Profile, a YouTube Short, Facebook and Instagram (post and Reel), and
manual channels. Today nobody can see that at a glance. The team opens each
post's panel to check what went out, and clients only see a title, a status
and one live link.

Fooch Brain's client portal has a "Placements" page. We take only the part that
fits us: show where each post went, what still needs a decision, and give a
one-click way to act. No podcast, no audio, no pricing upsell, no new page.

## What changes

1. The project page's **Blog** tab becomes **Content**.
2. Each post row gets **placement icons**, one per destination, colored by state.
3. Clicking an icon opens a **menu of actions** for that state.
4. A **"Needs you" strip** sits above the team Tracker and filters it.
5. Clients see a **placement count** and their own short version of all of the above.
6. Manual channels get **Mark as posted** (paste the link) so they count too.

Everything reads data we already store. Publishing still runs through the
existing post panel and actions; the icons and menus are shortcuts into them.

## 1. Tab rename

- `project-page-tabs.tsx`: tab id `blog` → `content`, label "Content", same
  `Newspaper` icon, same `blogEnabled` gate.
- `?tab=blog` keeps working: it maps to `content` (same validation path that
  already handles `contentGmb`). Notifications and Discord links
  (`src/lib/blog/notify.ts`, `research/approve.ts`, `blog-tracker.ts`) switch to
  `?tab=content`.
- Component files keep their `project-blog/` names (internal only).

## 2. Placements model (derived, no new table)

A **placement** is one destination for one post. `buildPlacements(post)` in a
new pure module `src/lib/blog/placements.ts` returns an ordered list:

| Placement | Source of truth |
|---|---|
| Website (WordPress) | `BlogPost.wpUrl` / post status; only when the client has WordPress set up or the post went there |
| Google profile | `SocialPost` channel `GBP` |
| Facebook post | `SocialPost` `FACEBOOK` |
| Instagram post | `SocialPost` `INSTAGRAM` |
| YouTube Short | `BlogVideo.youtubeStatus` / `youtubeUrl` |
| Facebook Reel | `BlogVideoShare` `FACEBOOK` |
| Instagram Reel | `BlogVideoShare` `INSTAGRAM` |
| LinkedIn / X / Pinterest | `SocialPost` with status `MANUAL` (or posted via Mark as posted) |

Rules:
- A destination appears only if the post is going there (a `SocialPost` row
  exists, a video exists, WordPress is configured). No empty or "not
  connected" slots.
- `SKIPPED` social rows are hidden.
- Facebook and Instagram each render as **one icon**. When both the post and the
  Reel exist, the icon shows a small "2" and its menu lists both.
- Order: Website, Google, YouTube, Facebook, Instagram, then manual channels.

Each placement has a **state**:

| State | Color | Badge | When |
|---|---|---|---|
| `NEEDS_APPROVAL` | yellow | ! | post is `PENDING_APPROVAL`, `CLIENT_REVIEW` or `CHANGES_REQUESTED` and this placement isn't live |
| `GOING_OUT` | blue | spinner dot | post `APPROVED` / `PUBLISHING`, social `PENDING` after approval, YouTube `UPLOADING`, share `SHARING` / `PROCESSING` |
| `LIVE` | green | ✓ | has a live URL / `PUBLISHED` / `UPLOADED` / `SHARED` |
| `FAILED` | red | ! | `FAILED` on that destination |
| `REJECTED` | red | ✕ | post `REJECTED` |
| `MANUAL` | grey outline | none | `MANUAL` social row not yet marked posted |
| `NOT_MADE` | grey outline | + | video placements when no finished video exists yet (team only) |

A video placement (YouTube / Reel) that is ready but not yet shared is `NEEDS_APPROVAL`:
the team's click is the approval, as today.

Combined Facebook / Instagram icon state = the "worst" of its parts, in this
order: FAILED > NEEDS_APPROVAL > GOING_OUT > MANUAL > LIVE.

Colors use theme tokens (amber / sky / emerald / rose / muted per
`docs/ui-patterns.md`), and verified in light and dark. The badge carries the
meaning too, for colorblind users.

## 3. Click menu per state

Icons are buttons (`aria-label` = "Facebook: live", etc.). Clicking opens a
small popover menu. Every write action calls an existing server action, except
Mark as posted.

**Team**

| State | Actions |
|---|---|
| Needs approval | Review (opens the post panel on that channel) · Edit text · Approve & post · Reject |
| Needs approval (video) | Watch video · Upload to YouTube / Share as Reel · Open in video editor |
| Going out | View progress (opens the panel) |
| Live | Open live post · Copy link · Edit on WordPress (Website only) · Open in video editor + Copy YouTube description (video only) |
| Failed | See why (error text inline) · Retry · Edit text & retry |
| Rejected | See reason · Restore to draft (only where restore exists today; otherwise omitted) |
| Manual | Copy text · Mark as posted |
| Not made (video) | Make Q&A video · Open in video editor |

"Approve & post" on one icon publishes **that destination only** via
`publishBlogTargets(id, { wordpress, channels })`, the same as the panel's
per-item Post now. Same rules apply: WordPress first if chosen; title / meta
editable only before WordPress.

**Mark as posted** (new): a small dialog with an https URL field. Stores
`SocialPost.status = PUBLISHED`, `url`, `publishedAt = now`, and records who
did it. Team only. Undo = "Mark as not posted" on a live manual placement
(back to `MANUAL`).

**Client**

| State | Actions |
|---|---|
| Needs approval (only when the post is `CLIENT_REVIEW`) | Review · Approve · Request changes |
| Live | Open live post |
| Anything else | No menu; tooltip only ("Going out", "Planned") |

Clients never see `FAILED`, `REJECTED`, `MANUAL` or `NOT_MADE`. For them a
failed placement shows as **Going out** until the team fixes it, and manual /
not-made placements are hidden. A yellow (needs approval) placement shows to
the client only while the post is shared with them (`CLIENT_REVIEW`); team
drafts and channels the team hasn't chosen yet are hidden. Client actions reuse
`src/actions/blog-client.ts` (scoped by `requireProjectClient`).

## 4. "Needs you" strip (team)

Above the Tracker in **Tools → Content → Tracker** (all clients) and on the
project **Content** tab (that client only). It's a row of chips; each shows a
count and filters the table when clicked (click again to clear):

- **Drafts to approve**: posts `PENDING_APPROVAL`
- **Keyword lists**: `BlogKeywordResearch` `PENDING_APPROVAL`
- **Client asked for changes**: posts `CHANGES_REQUESTED`
- **Client approved**: posts `APPROVED`
- **Videos to share**: finished video with any not-shared, connected destination
- **Failed**: posts with any `FAILED` placement

Chips with 0 hide. With nothing waiting the strip reads "All caught up".
Counts come from the same query that loads the Tracker (no extra round trip
where avoidable).

## 5. Client view (project → Content)

- Top: two small stat tiles, **This month** (live placements with a live date in
  the current calendar month, plus "N posts") and **All time**. Only `LIVE`
  placements count; Mark as posted counts once marked.
- If anything waits on them: a line "1 draft to review · 1 keyword list to
  approve" that scrolls to it.
- Post list: date (or "Planned"), title, Local chip, icons. Planned posts show
  "Not live yet" and no icons.
- Replaces the current `clientTrackerRows` list in `ClientBlogView`; the
  keyword-approval and draft-review blocks stay as they are.

## 6. Team Tracker changes

- New **Placements** column replaces **Live URL** (the Website icon is the link).
- Row status pill unchanged.
- CSV export: keep a "Live URL" column and add one column per destination with
  its live URL (blank if none).

## Data loading

- `getBlogTracker` / `getProjectBlog` include, per post: `socialPosts`
  (channel, status, url, error), `video` (status, youtubeStatus, youtubeUrl,
  youtubeError) and `video.shares` (channel, status, url, error), plus whether
  WordPress and Meta / YouTube are connected for that client.
- `TrackerRow` gains `placements: Placement[]`. `ClientTrackerRow` gains
  `placements: ClientPlacement[]` built by a separate function that applies the
  client rules (no errors, failed → going out, hide manual / not made) on the
  server.
- Counts for the client tiles computed server-side.

## Out of scope

- Podcast, audio, upsell, TikTok / LinkedIn auto-posting.
- Deleting a placement from Google / Meta / YouTube.
- Rescheduling or a posting calendar.
- Per-placement analytics (views, clicks).
- Client downloads.

## Testing

- `placements.test.ts`: state for every status combination, merged FB / IG icon
  and "worst state" rule, hidden SKIPPED, no WordPress, video not made.
- Client mapping: failed → going out, manual / not-made hidden, no error text.
- Counts: this month vs all time boundaries (calendar month, PHT).
- Mark as posted: https only, team only, undo.
- Needs-you counts from fixture rows.
- Tab: `?tab=blog` resolves to Content.
- UI checked in the browser, light and dark, team and client.
