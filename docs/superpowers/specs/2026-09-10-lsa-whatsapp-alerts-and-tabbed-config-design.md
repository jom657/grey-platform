# LSA WhatsApp Lead Alerts + Tabbed Config — Design

**Date:** 2026-09-10
**Status:** Approved (brainstorm) — pending spec review
**Sub-project of:** LSA feature enhancement (Tier A — official Google Ads API only)

---

## Summary

Add a tabbed configuration surface to the per-client LSA settings and ship one
working feature inside it: **WhatsApp lead alerts** — when an LSA message-lead
event occurs, post a notification into that client's WhatsApp group.

The config surface also *stages* (UI only, no logic) the **Auto-Rate** controls
so the settings match LSArespond's "Auto Mark / Rate Leads" screen and are ready
for a follow-up spec. Auto-Rate controls persist their values but are visibly
**not active yet** — no switch may imply auto-rating is running.

This is Tier A: **message leads only.** Customer name/phone, call recordings,
missed-call and answered-call intelligence are Tier B (require unofficial LSA
provider-portal access) and are explicitly out of scope. See "Non-goals."

---

## Context

- The LSA read-only ingestion (`src/lib/lsa/sync.ts` → `syncClientLeads`) already
  writes `LsaLead` + inbound `LsaMessage` rows for every active client with an LSA
  id, and the reply layer (`src/lib/lsa/scheduler.ts`) sends auto-replies +
  followups. All of this is message-lead based.
- MagnetOS already has a system WhatsApp send path with no API key:
  `sendSystemMessageToProject({ projectId, body })` in
  `src/lib/whatsapp/agent-send.ts` — agency-attributed, whapi-gated (silent no-op
  under `WHATSAPP_PROVIDER=baileys`, i.e. local dev), persists an outbound
  `WhatsappMessage` and broadcasts over SSE.
- `LsaAutomationConfig` already carries `businessInfo`, `replyInstructions`,
  `sensitivity` (Int 0–100, default 50), `alertsEnabled`, business hours, and the
  message-lead templates. The Auto-Rate intensity slider reuses `sensitivity`.
- Consumer PII (`contact_details.*`) is **redacted** by the Google Ads API, so
  `LsaLead.contactName` / `phone` are effectively always null. Notification
  content must not depend on them.

---

## Goals

1. Reorganize the per-client LSA config dialog into **three tabs**: Message Lead,
   Auto-Rate, Notifications.
2. Ship **WhatsApp lead alerts** (the Notifications tab, WhatsApp section): four
   independently-toggleable events per client, delivered to the client's WhatsApp
   group, idempotent, no-PII content.
3. Stage the **Auto-Rate** tab: instructions textarea + intensity slider +
   analysis toggles persist; the master enable is disabled with a "Coming soon"
   badge and an explicit "not live yet" banner.

## Non-goals (named follow-up specs)

- **Auto-Rate logic** (AI judges a lead → `provideLeadFeedback`) + the Auto-Rate
  Report table — sub-project #1, its own spec.
- **Email / SMS alert channels** — sub-project #2. Shown as a "Coming soon" row
  only.
- Any **call-lead** feature (missed-call auto-text, answered-call AI summaries,
  recordings, transcript search) and any **customer name/phone** surfacing — Tier
  B, requires provider-portal access, investigated separately.
- MagnetOS deep links inside the WhatsApp message (client-user access to the LSA
  tab is a separate concern).

---

## Architecture

### Components

1. **`src/lib/lsa/notify.ts`** — new. The single choke point.
   - `type LsaNotifyEvent = "newLead" | "consumerReply" | "autoReply" | "sequenceComplete"`
   - `notifyLeadEvent(params: { config: LsaAutomationConfig | null; lead: LsaLead; event: LsaNotifyEvent; preview?: string | null; followupCount?: number }): Promise<void>`
     1. Read `config.notifyWhatsapp`. If config is null, or the master or the
        per-event toggle is off → return.
     2. Resolve `lsaCustomerId → projectId` (see Resolution). No project/group →
        return (silent skip).
     3. Format the body (see Content).
     4. `sendSystemMessageToProject({ projectId, body })`.
   - Pure helpers, exported for unit tests: `parseNotifyWhatsapp(raw): NotifyWhatsappSettings`,
     `shouldNotify(settings, event): boolean`,
     `formatNotification(event, { service, at, preview, followupCount }): string`.
   - All failures are swallowed + logged (`[lsa-notify] …`) — a notification must
     never break ingestion or replies.
   - **Idempotency is inherited, not added:** each of the four events is already
     emitted from a once-only code path — new-lead inside the `created` block,
     consumer-reply inside the `transitionedToResponded` block, auto-reply/followup
     right after the outbound `LsaMessage` create (guarded by the `firstAutoReplyAt`
     / `followupIndex` claims), sequence-complete when the followup claim flips
     `sequenceComplete`. So no dedup columns are introduced; WhatsApp sends sit
     beside the existing best-effort Discord calls, matching that convention (a
     dropped send is not retried, same as Discord today).

2. **`src/lib/lsa/notify-resolve.ts`** — new. `resolveProjectForLsaCustomer(lsaCustomerId): Promise<string | null>`.
   - Query the magnet DB (`magnetQuery`) for `clients` whose `lsa_customer_id`
     matches, **comma-aware** (the column may hold `"111,222"`). Return the magnet
     `clients.id`.
   - `prisma.project.findFirst({ where: { magnetClientId }, select: { id: true } })`.
   - Confirm a `WhatsappGroup` exists for that project (else null).
   - Small in-tick cache keyed by `lsaCustomerId` to avoid repeat cross-DB hits.

3. **Call sites** (emit the events at the points already detecting them):
   - `syncClientLeads` (`src/lib/lsa/sync.ts`): on new `LsaLead` create →
     `newLead`; on a new inbound `LsaMessage` for an existing lead →
     `consumerReply`.
   - `tickLsaReply` / `tickLsaFollowups` (`src/lib/lsa/scheduler.ts`): after a
     successful `appendLeadConversation` → `autoReply`; when a lead's sequence is
     marked complete with no consumer response → `sequenceComplete`.

4. **Config surface** — `src/components/tools/lsa/LsaAutomationView.tsx` (+ small
   sub-components): the config dialog becomes a shadcn `Tabs` with
   `Message Lead` / `Auto-Rate` / `Notifications`.

5. **Server actions** — `src/actions/lsa-automation.ts`: extend the config
   upsert to accept `notifyWhatsapp`, `rateInstructions`, `autoRateEnabled`,
   `rateMessageAnalysis`, `rateCallAnalysis` (all validated).

### Data flow (WhatsApp alert)

```
sync/reply tick detects event  (already inside a once-only guard)
  └─ notifyLeadEvent({ config, lead, event, preview })
       ├─ config?.notifyWhatsapp.enabled && [event] === true ?  (else stop)
       ├─ resolveProjectForLsaCustomer(lsaCustomerId)           (else stop)
       ├─ body = formatNotification(event, {...})
       └─ sendSystemMessageToProject({ projectId, body })       (whapi-gated)
```

---

## Data model (Prisma)

`LsaAutomationConfig` — new columns:

```prisma
notifyWhatsapp     Json?    // { enabled, onNewLead, onConsumerReply, onAutoReply, onSequenceComplete } — USED NOW
rateInstructions   String?  @db.Text   // Auto-Rate "improve the AI" box — persist only
autoRateEnabled    Boolean  @default(false)  // persist only; UI keeps it disabled until logic ships
rateMessageAnalysis Boolean @default(true)   // persist only
rateCallAnalysis    Boolean @default(false)  // persist only; Tier B, UI disabled
// `sensitivity` (existing) = the Auto-Rate intensity slider
```

No changes to `LsaMessage` or `LsaLead` — the four events already fire from
once-only code paths, so no dedup columns are needed (see the Architecture note).

**`notifyWhatsapp` shape** (all default false → opt-in):
```ts
{ enabled: boolean;
  onNewLead: boolean; onConsumerReply: boolean;
  onAutoReply: boolean; onSequenceComplete: boolean }
```

**Migration:** author SQL via
`prisma migrate diff --from-config-datasource prisma.config.ts --to-schema prisma/schema.prisma --script`
then `prisma migrate deploy` (the interactive `migrate dev` prompt is unusable in
this shell; this is the established workaround on this repo/DB).

---

## Notification content (no PII)

Built only from data we actually have on `LsaLead`: `serviceId`→humanized
service (via the existing `humanizeService` helper in `lsa-ui.tsx`), the lead
timestamp, and the message body preview truncated to ~140 chars. **No name/phone**
(redacted) and **no location** — `LsaLead` has no location column (location in
LSArespond's UI is provider-portal data, Tier B). Business category (`categoryId`)
is available if a richer line is wanted, but v1 keeps it to service + preview.

| Event | Template |
|---|---|
| `newLead` | `🔔 New LSA lead — {service} · {time}\n"{preview}"` |
| `consumerReply` | `💬 {service} lead replied:\n"{preview}"` |
| `autoReply` | `✅ Auto-replied to {service} lead:\n"{preview}"` |
| `sequenceComplete` | `⏳ {service} lead went cold — no reply after {n} follow-ups.` |

Sender attribution is the agency name (`sendSystemMessageToProject` default).

---

## UI

The config dialog (`LsaAutomationView`) becomes a `Tabs`:

- **Message Lead** — existing controls, moved verbatim into the tab. Wired.
- **Auto-Rate** — instructions textarea (`rateInstructions`), intensity slider
  (`sensitivity`), Message Lead Analysis toggle (`rateMessageAnalysis`), Call Lead
  Analysis toggle (`rateCallAnalysis`, rendered **disabled** with a "Tier B" note).
  The master **Enable Auto-Rate** control is **disabled** with a "Coming soon"
  badge, above an info banner: *"Auto-rating isn't live yet — these settings will
  apply when it ships."* Editable fields save; activation is impossible.
- **Notifications** — **WhatsApp lead alerts**: master toggle + four event
  toggles, wired. When the client has no linked WhatsApp group, show a hint
  ("Link a WhatsApp group to this client's project to enable alerts") and leave
  the toggles editable (they simply won't fire). Below it, an **Email / SMS
  alerts** row marked "Coming soon" (no controls).

Follows existing dialog styling and the app's dark/light guardrails.

---

## Error handling

- `notifyLeadEvent` never throws to its caller; every failure is caught + logged.
- Resolution miss (no magnet match / no project / no group) → silent skip, debug
  log only.
- Send failure (`AgentSendResult.ok === false`) → log the `code`. Best-effort:
  not retried (same as the existing Discord alerts).
- Provider is baileys (local) → `sendSystemMessageToProject` returns
  `WRONG_PROVIDER`; treated as a silent skip, no error surfaced.

---

## Testing

- **`notify.ts` (pure):** `classifyInboundEvent`, `formatNotification` for all four
  events (with/without location, preview truncation), toggle gating logic.
- **`notifyLeadEvent` (mocked resolve + send):** stops on null config, stops on
  master-off, stops on event-off, stops when resolution returns null, and calls
  `sendSystemMessageToProject` with the formatted body when all gates pass.
- **`resolveProjectForLsaCustomer` (mocked magnet + prisma):** comma-aware match,
  no-match → null, project-without-group → null, cache hit.
- **config action:** save/load round-trip for the new fields (incl. Auto-Rate
  persist-only fields).

No integration send test in CI (whapi-gated); verified manually in prod after
deploy.

---

## Rollout / verification

1. Migration applied to the shared DB.
2. All new toggles default off → zero behavior change for existing clients.
3. Manual prod check: enable WhatsApp `onNewLead` for one pilot client with a
   linked WA group, trigger/await a lead, confirm the message lands in the group
   once (the `created` guard means the next sync tick won't resend).

---

## Open decisions (resolved)

- **Data source:** Tier A now (official API); provider-portal (Tier B)
  investigated as a separate spec. ✅
- **Triggers:** all four, per-client configurable, off by default. ✅
- **Scope:** settings UI first (full tabbed surface incl. staged Auto-Rate),
  WhatsApp logic wired now, Auto-Rate logic later. ✅ Dead-switch risk accepted;
  mitigated by disabling the Auto-Rate enable + "not live yet" banner.
