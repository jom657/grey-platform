# LSA Booked/Archived write-back — design

**Date:** 2026-09-16
**Status:** Draft (awaiting review)
**Branch:** feat/lsa-tools-polish (or a new feat/lsa-booked-writeback)

## Problem

Google Local Services Ads (LSA) lets a provider mark each lead **Booked** (an
appointment/job was scheduled) or **Archived** (junk / didn't convert). These are
not cosmetic: **Booked is a machine-learning signal** — Google sends more and
better-matched leads when you mark booked (providers report large lead-volume
gains). Archived tells Google to stop sending similar low-quality leads.

There is **no official API** for this. The Google Ads API exposes only
`AppendLeadConversation` (reply) and `ProvideLeadFeedback` (rate/dispute) on
leads; the standalone Local Services API is read-only reporting. Confirmed across
v18–v25. Getting a *refund* for a bad lead is the dispute flow
(`ProvideLeadFeedback(DISSATISFIED)`), which MagnetOS already does. The one
genuinely missing, high-value capability is **Mark Booked** — and it exists only
in the LSA **provider dashboard** UI.

Third-party tools (e.g. LSArespond) do this by **driving the provider dashboard**
as a Google account that has been **granted access** to each LSA account via the
dashboard's "Account Access" tab (roles: Administrator / Standard / Read-Only;
Standard or Admin can act). There is no hidden official endpoint.

## Goal

Let a MagnetOS operator push **Mark Booked** and **Archive** into the real LSA
dashboard from the lead detail, safely, without risking the primary agency
manager account.

## Scope

### In (v1)
- **Manual Mark Booked / Archive** for **any lead** (call or message), triggered
  from the MagnetOS lead detail. The write path is lead-type-agnostic.
- **Review-first auto-suggest for calls only** (a pre-flag; a human still
  confirms every push):
  - `callCategory = WON` → suggest **Booked**.
  - `callCategory = SPAM` → suggest **Archive**.
- Per-lead sync state + operator feedback (synced / pending / failed → retry).

### Out (deferred to v2+)
- Auto-suggest for **message** leads (would need a new "did they book?" thread
  classifier — messages are **manual only** in v1).
- **Auto-fill lead data** in the LSA UI (job type, customer name).
- **Full-auto** (no human confirm) marking.
- **Bulk backfill** of historical leads.

## Identity & auth (the safety core)

- Use a **dedicated automation Google account** (e.g. `lsa-bot@…`) — **never** the
  primary agency manager account. This isolates ban risk: if Google ever flags the
  automation for automated access, only the throwaway account is affected; the
  manager account and client accounts stay clean. (Mirrors the Vaultwarden
  scoped-agent pattern.)
- For each pilot/rollout client, **grant the bot account Standard/Admin** via the
  client's LSA **Account Access** tab. This grant also *gates eligibility* — only
  granted clients can be targeted.
- The bot's Google **session is seeded once** by a human logging it in on the
  sidecar; Playwright persists `storageState` (cookies) and reuses/refreshes it.
  The session secret is stored via the existing secrets mechanism (Vaultwarden).
- Known real-world caveats: needs Admin/Standard (Read-Only can't act); a
  **May-2026 "Account Access" bug** can block adding users on some accounts —
  verify grant works during setup.

## Architecture

```
MagnetOS (Railway)                         Sidecar VPS (magnetos-claude-sidecar)
─────────────────                          ────────────────────────────────────
lead detail button / confirm
   → server action
     pushLeadStatusToGoogle(               POST /lsa/lead-status  (Bearer)
       lsaCustomerId, leadId, action)  ──▶   { lsaCustomerId, googleLeadId,
                                                action: "BOOKED"|"ARCHIVE" }
   ◀── { ok } | { error, code }              Playwright (headless):
   persist sync state on LsaLead              - load bot storageState
                                              - open client's LSA dashboard
                                              - locate lead (id / phone / time)
                                              - click Mark Booked / Archive
                                              - return {ok} | typed error
```

- **MagnetOS never sees the Google session** — the sidecar owns it. MagnetOS only
  holds `CLAUDE_SIDECAR_URL` + `CLAUDE_SIDECAR_TOKEN` (already configured).
- The sidecar runs Playwright **headless** on the VPS; actions are
  **rate-limited + jittered** to behave like a human.
- New MagnetOS pieces: a server action `pushLeadStatusToGoogle`, a thin client in
  `src/lib/lsa/portal-sync.ts` that POSTs to the sidecar, and UI wiring.
- New sidecar piece (separate repo): a **Playwright service + `/lsa/lead-status`
  endpoint**. The sidecar currently runs `claude -p`, not a browser — this is an
  additive service in that repo. Its exact selectors come from reconnaissance.

## UX

- The lead detail already has **Mark booked / Archive** buttons that today set
  *MagnetOS-internal* status only. Wire them so the operator can also push to
  Google: after setting internal status, call `pushLeadStatusToGoogle`. Show a
  small status line: **"Synced to Google ✓ / Pending… / Failed — Retry"**.
- **Calls only:** when `callCategory = WON`, show a **"Suggested: Mark Booked"**
  badge next to the summary with a one-click **Confirm** (fires the same action).
  When `callCategory = SPAM`, show **"Suggested: Archive"**. Nothing is pushed
  until the operator clicks.
- Message leads show the manual buttons only (no suggestion).
- Every push is a **human click** (review-first) — no silent writes to Google.

## Data model

Add to `LsaLead`:
- `googleStatusSyncState` — enum-like string: `NONE` | `PENDING` | `SYNCED` | `FAILED` (default `NONE`).
- `googleStatusSyncAction` — `BOOKED` | `ARCHIVE` | null (what was last pushed).
- `googleStatusSyncedAt` — DateTime? (when it succeeded).
- `googleStatusSyncError` — String? (last failure reason, for the Retry surface).

Idempotency: don't re-push an action already `SYNCED` for the same target action.
(Additive migration, same flow as prior LSA migrations.)

## Error handling

- Sidecar returns typed errors: `SESSION_EXPIRED`, `LEAD_NOT_FOUND`,
  `ACCESS_DENIED` (bot not granted on this account), `UI_CHANGED` (selector miss),
  `RATE_LIMITED`, `UNKNOWN`. MagnetOS maps these to `googleStatusSyncError` +
  a friendly toast; the button offers **Retry**.
- `SESSION_EXPIRED` surfaces a clear "re-seed the bot login" operator message.
- All failures are best-effort and never corrupt the MagnetOS-internal status.

## Safety & rollout

- **Feature-flagged per client**; **pilot on Founders Roofing only** first.
- Dedicated bot account isolates risk; per-account Account Access grant gates
  eligibility; actions rate-limited + jittered; every push logged.
- **Honest risk acceptance:** undocumented UI (maintenance when Google changes
  it), and automated portal access is ToS-gray (small flag risk, contained to the
  throwaway account). This is the same class of automation LSArespond runs.

## Session management (sidecar) — the hard part

The bot **logs in once**, not per action. Google login (password + 2FA + possible
"confirm it's you") is interactive and can't be fully automated (that's the point
of 2FA). After a successful login the browser holds Google's auth cookies;
Playwright persists them and reuses them for every Booked/Archive click.

**Model:**
- Session is stored as a **persistent Playwright profile** (`user-data-dir`), not
  just a cookie dump — keeps a stable device fingerprint so Google treats it as a
  returning device (fewer challenges). Stored on the sidecar, encrypted at rest
  (Vaultwarden pattern).
- **Per action:** launch (or reuse a warm) browser context from that profile →
  load dashboard → click → close. The *session file* persists; the browser need
  not stay open. (A long-lived warm context is an option if volume grows / to keep
  cookies fresh.)
- **Seed the login FROM the VPS itself** so the login IP + device match the IP that
  later drives automation — this is the single biggest lever against
  re-verification. A datacenter IP that Google has never seen for the account is
  what triggers "confirm it's you."
- Run the browser **headed under a virtual display (xvfb)**, not headless —
  headless is more detectable.
- **Keep the session warm** (occasional dashboard load) to reduce expiry.

**Re-seed flow:** sessions expire / get challenged eventually. When a push returns
`SESSION_EXPIRED`, MagnetOS surfaces "re-login the bot." A human re-seeds once
(same method as initial seed). Expect this every few weeks, or whenever Google
gets suspicious — a maintenance chore, not per-click.

### Guided in-app bot login (session-seeding UX)

Rather than making the operator SSH-tunnel + run a local VNC viewer, seeding the
bot session is a **guided in-app flow** using **embedded noVNC** (browser-based
remote screen). The operator never leaves MagnetOS.

**Flow:**
1. Operator clicks **"Connect / Re-login LSA bot"** (LSA bot settings, admin-only).
2. MagnetOS calls the sidecar `POST /lsa/login/start`; the sidecar launches headed
   Chromium (xvfb) with the bot's persistent profile on the Google/LSA login page
   and starts a **noVNC** server for that screen, returning a **one-time,
   short-lived, token-gated URL**.
3. MagnetOS embeds that URL in an **iframe panel** — the operator sees the VPS's
   browser on the login page.
4. Operator enters the bot password and completes **2FA / verification** in the
   embedded view (the human-only part).
5. Sidecar detects login success (dashboard reachable), **persists the profile**,
   tears down the noVNC exposure. MagnetOS polls `GET /lsa/login/status` and flips
   the indicator to **"Bot connected ✓."**
6. On a later `SESSION_EXPIRED` push error, the lead detail / settings surfaces
   **"Re-login the bot"** → same button → same guided screen.

**MagnetOS pieces (thin):** a "Connect bot" button + session-status indicator
(Connected / Expired / Never) + the embedded noVNC iframe + polling. No Google
session ever touches MagnetOS — it only embeds the sidecar's tokenized screen URL.

**Sidecar pieces (the bulk, separate repo):** headed Chromium + xvfb, x11vnc +
noVNC/websockify, `POST /lsa/login/start` (→ one-time noVNC URL), `GET
/lsa/login/status`, success detection, profile persistence, auto-teardown.

**Security:** noVNC URL is one-time + short-lived + admin-only + HTTPS; raw VNC
bound to localhost on the VPS, only ever reachable through the token-gated proxy;
session torn down immediately after login.

**Manual fallback** (below) stays valid for operators who prefer the terminal.

### How to log the bot in on a terminal-only VPS (manual fallback)

The VPS has no desktop, but Google login needs an interactive browser. Recommended
(keeps login IP == automation IP):

1. On the VPS, run headed Chromium with a **persistent profile** under **xvfb**
   (virtual display).
2. Expose that display to yourself over a **VNC server bound to localhost**, and
   reach it via an **SSH tunnel** (`ssh -L 5900:localhost:5900 vps`) + a local VNC
   viewer — never expose VNC to the open internet.
3. In that remote view, open the LSA dashboard, sign in as the bot, complete 2FA /
   any verification by hand.
4. Close the VNC exposure. The **profile stays on the VPS**; Playwright launches
   against the same `user-data-dir` and is already authenticated.
5. Re-seed the same way when the session dies.

**Fallback (simpler, more fragile):** log the bot in on your laptop, export
`storageState`, copy it to the VPS. Faster, but the session was created on a
different IP → Google is more likely to challenge it. Prefer the VPS-seed method.

**Optional hardening:** a stable residential/consistent egress proxy so the
account's IP looks steady over time.

## Reconnaissance (before build)

1. Log the bot account into a real LSA dashboard (a client that granted it).
2. Capture the exact **Mark Booked** and **Archive** UI flow (navigation to the
   lead, dialog fields, button selectors, any confirmation step).
3. Confirm the Account-Access grant works (May-2026 bug check).
   — Done by the user, or via an authorized browser session.

## Testing

- MagnetOS: unit-test `pushLeadStatusToGoogle` (state transitions, idempotency,
  error mapping) with the sidecar client mocked. UI: suggestion badge shows for
  WON/SPAM calls; manual buttons available on all lead types.
- Sidecar: the Playwright flow is validated against the live dashboard during
  reconnaissance/pilot (can't be unit-tested against Google).

## Open dependencies

- Sidecar Playwright service (separate repo) — new work there.
- Bot Google account created + granted on the pilot client.
- Selector reconnaissance from a live dashboard.
