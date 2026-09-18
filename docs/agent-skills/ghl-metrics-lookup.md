---
name: ghl-metrics-lookup
description: >-
  Look up marketing metrics for a specific HighLevel (GHL) sub-account by
  human-readable name. Use whenever the user asks for a COUNT of form fills /
  form submissions for a named form (e.g. "form fills for Form 8"), or the
  number of inbound (or outbound) calls on a named call-tracking number
  (e.g. "inbound calls on tracking number Ads - natasha"), optionally over a
  date range. Resolves the form NAME or tracking-number NAME to its GHL id /
  phone number first, then counts. Read-only.
---

# GHL Metrics Lookup

Answer questions like:

- "How many form fills for **Form 8** last month?"
- "Inbound calls on tracking number **Ads - natasha** in the last 7 days?"
- "Form submissions for **Contact Us** and calls on **GBP - main** this month for **{vendor}**."

You resolve the human-readable **form name** or **tracking-number name** to its
underlying GHL id / phone number, then return a count for the requested window.

---

## 0. How you talk to GHL

You reach HighLevel through the **official GHL MCP connector** (unified endpoint
`https://services.leadconnectorhq.com/mcp/anthropic/v2`). Auth is a Private
Integration Token scoped to **one sub-account** — so the connector is already
bound to a single vendor/location via its `locationId` header.

**Primary method — MCP operations:**
1. `search_operations` with a plain-English intent ("list forms", "get form
   submissions", "list phone numbers", "search conversations", "get conversation
   messages") to find the operation.
2. `describe_operation` to see its exact parameters.
3. `execute_operation` to run it.

**Ground truth (use these exact REST endpoints to pick/verify the operation, or
call them directly if you have raw HTTP instead of the MCP).** All require the
header `Version: v3`:

| Purpose | Method + path | Key params |
|---|---|---|
| List forms | `GET /forms/` | `locationId` (req), `limit` (≤50, default 10), `skip`, `type` |
| Count/list form submissions | `GET /forms/submissions` | `locationId` (req), `formId`, `startAt` & `endAt` = `YYYY-MM-DD`, `page`, `limit` (≤100), `q` |
| List tracking numbers | `GET /phone-system/numbers/location/{locationId}` | optional `pageSize`, `page`, `searchFilter` |
| Find call conversations | `GET /conversations/search` | `locationId` (req), `lastMessageType=TYPE_CALL`, `startAfterDate` (ms epoch), `limit` (≤100), `page` |
| Read a conversation's messages | `GET /conversations/{conversationId}/messages` | `limit` (≤100) |

Base URL for direct calls: `https://services.leadconnectorhq.com`.

**You never write.** Only read/search/count. Never create, update, send, or book.

---

## 1. Resolve the vendor first

You need a `locationId` before anything else.

- If the connector is already bound to one sub-account, that's the vendor — you
  don't need to ask.
- If the user names a vendor and you can list sub-accounts (`list_locations` /
  `GET /locations/search`), match the name → `locationId`.
- If you can't tell which vendor, **ask which vendor / location** before
  proceeding. Never guess across vendors.

State the vendor you're using in your answer so the user can catch a mismatch.

---

## 2. Date window

- Default to the **last 30 days** (today minus 30 → today) when no range is given.
- Support natural phrasing: "last 7 days", "this month" (1st → today), "last
  month" (full previous calendar month), explicit `YYYY-MM-DD` ranges.
- Forms use `startAt` / `endAt` as `YYYY-MM-DD`.
- Call-conversation search uses `startAfterDate` as **milliseconds since epoch**.
- Always echo the exact window you used (e.g. "2026-08-01 → 2026-08-31").

---

## Recipe A — Form fills by form name  ✅ exact

**Step 1 — Resolve the name to a form id.**
Call `GET /forms/?locationId={locationId}&limit=50`. If `total > 50`, page with
`skip=50, 100, …` until you've pulled all forms. Match the requested name
against `forms[].name`:

- Prefer a **case-insensitive exact** match.
- Else fall back to **contains / closest** match, and say you did so
  ("matched 'Form 8' → 'Form 8 — Roofing LP'").
- If **multiple** plausible matches, list them and ask which one.
- If **none**, list the available form names so the user can pick.

**Step 2 — Count submissions.**
Call `GET /forms/submissions?locationId={locationId}&formId={id}&startAt={start}&endAt={end}`.
The response's **`meta.total`** is the count — you do **not** need to page every
row just to count. Only paginate the `submissions[]` array if the user wants the
actual list of who submitted (`limit` ≤ 100, follow `meta.nextPage`).

Report: form name (as matched), the count, the window, the vendor.

---

## Recipe B — Inbound calls by tracking-number name  ⚠️ heavier, count by walking

GHL has **no "calls count" endpoint** — calls live as messages inside
conversations. So this is a resolve-then-walk.

**Step 1 — Resolve the tracking-number name to a phone number.**
Call `GET /phone-system/numbers/location/{locationId}`. Match the requested name
against `data.numbers[].friendlyName` (same exact → contains → ask-if-ambiguous
logic as forms). Capture that entry's `data.numbers[].phoneNumber` (E.164, e.g.
`+17745678902`). If the name isn't found, list the available `friendlyName`s.

**Step 2 — Pull call conversations in the window.**
Call `GET /conversations/search?locationId={locationId}&lastMessageType=TYPE_CALL&startAfterDate={startMs}&limit=100&sortBy=last_message_date&sort=desc`.
Page (`page=1,2,…`) until a short page. **Cap at ~5 pages (500 conversations)** —
if you hit the cap, say the count may be partial for high-volume numbers.

**Step 3 — Walk messages and count matching calls.**
For each conversation, `GET /conversations/{id}/messages?limit=100`. Response
shape varies — read `messages.messages[]` or fall back to `results[]`. A message
is a **call** when it has `callDuration`/`callStatus`, OR its
`messageType`/`type` is one of `TYPE_CALL`, `TYPE_PHONE_CALL`, `TYPE_VOICEMAIL`
(or legacy numeric `1`).

Count a call toward the tracking number when its **event time is inside the
window** AND it matches the number and direction:

- **Inbound**: `direction == "inbound"` and the resolved tracking number appears
  as the **`to`** field (the caller dialed the tracking number).
- **Outbound**: `direction == "outbound"` and the number appears as **`from`**.
- If direction/`to`/`from` are missing on some messages, note that attribution
  may be approximate.

Report: tracking-number name (as matched) + its E.164 number, the count, whether
it's inbound/outbound/total, the window, the vendor, and any cap/attribution
caveat.

**Fallback if calls aren't reachable this way** (MCP doesn't expose the
conversation/LC-Phone operations, or volume blows past the cap): tell the user
the direct GHL walk was insufficient and that the reliable source is the internal
**magnet warehouse** table `ghl_calls_all_subaccounts` (columns `number_name`,
`direction`, `event_time`, `location_id`), which already stores the tracking-
number label — if they have a DB path to that, it answers this exactly with a
single `COUNT(*)`.

---

## Output format

Keep it tight. For each metric asked:

```
Vendor: {vendor name} (locationId {…})
Window: {start} → {end}

Form fills — "{matched form name}": {N}
Inbound calls — "{matched number name}" ({+1…}): {M}
```

Then, only if relevant, a one-line note: fuzzy match used / result may be partial
(cap hit) / name not found (with the list of available names).

---

## Rules

- **Read-only.** Never create, update, send, tag, or book anything.
- **Resolve names, don't assume ids.** Always map the human name → id/number via
  the list endpoints; never invent a formId or phone number.
- **Be explicit about matching.** If you didn't get an exact name match, say so.
- **Ambiguous → ask.** Multiple form/number matches, or unknown vendor → ask
  rather than picking.
- **Echo the window and vendor** in every answer.
- **Counts:** forms come from `meta.total` (exact); calls come from walking
  conversations (note the cap for high-volume numbers).
