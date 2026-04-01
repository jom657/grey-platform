# WhatsApp Integration — Design Spec

**Date:** 2026-04-02
**Status:** Approved

---

## Context

Magnet Marketing uses WhatsApp group chats (GCs) per client project for day-to-day communication. The goal is to surface those conversations inside MagnetOS so the team doesn't have to context-switch between the app and WhatsApp. Any message in the GC can be turned into a tracked task by replying `/task` — bridging informal chat with formal project management.

---

## Approach

**Embedded WhatsApp Gateway** using `@whiskeysockets/baileys` (lightweight WebSocket-based WhatsApp client) running as a persistent background service inside the Next.js app. One shared company WhatsApp account connected via QR code scan by an admin. Messages stored in PostgreSQL. Real-time delivery via Server-Sent Events (SSE). WhatsApp chat surfaces as a second tab inside the existing bottom-right floating chat widget.

---

## Data Model

Three new Prisma models added to `prisma/schema.prisma`:

```prisma
model WhatsappConnection {
  id          String         @id @default(cuid())
  status      WhatsappStatus @default(DISCONNECTED)
  phoneNumber String?
  authData    Json?          // serialized baileys credentials
  updatedAt   DateTime       @updatedAt
}

enum WhatsappStatus {
  DISCONNECTED
  QR_PENDING
  CONNECTED
}

model WhatsappGroup {
  id        String            @id @default(cuid())
  waGroupId String            @unique  // WhatsApp internal group ID
  name      String
  iconUrl   String?
  projectId String            @unique
  project   Project           @relation(fields: [projectId], references: [id], onDelete: Cascade)
  syncedAt  DateTime?
  messages  WhatsappMessage[]
  createdAt DateTime          @default(now())
}

model WhatsappMessage {
  id            String        @id @default(cuid())
  waMessageId   String        @unique  // dedup key
  groupId       String
  group         WhatsappGroup @relation(fields: [groupId], references: [id], onDelete: Cascade)
  senderName    String
  senderPhone   String
  content       String
  mediaUrl      String?
  isTaskCreated Boolean       @default(false)
  taskId        String?
  task          Task?         @relation(fields: [taskId], references: [id], onDelete: SetNull)
  timestamp     DateTime
  createdAt     DateTime      @default(now())
}
```

`Project` model gets: `whatsappGroup WhatsappGroup?`

---

## Backend Architecture

### Connection Service — `src/lib/whatsapp/connection.ts`

Singleton baileys socket manager. On module load, checks DB for saved `authData` and auto-reconnects if present (no re-scan required after server restart). Emits: `qr` (base64 QR image), `open` (connected + phone number), `close` (disconnected). Exports: `getSocket()`, `connect()`, `disconnect()`, `getStatus()`. Auth credentials serialized to JSON and saved in `WhatsappConnection.authData` — no filesystem dependency.

### Message Handler — `src/lib/whatsapp/message-handler.ts`

Called on each `messages.upsert` event from baileys:
1. Look up `WhatsappGroup` by `waGroupId` → ignore if no project linked
2. Upsert `WhatsappMessage` (skip duplicates via `waMessageId`)
3. Broadcast to SSE clients subscribed to that `projectId`
4. Detect `/task` trigger: message starts with `/task` AND is a reply to another message
   - Extract quoted message content as task title
   - Call `createTask()` server action (projectId, title, first column)
   - Send WhatsApp reply: "✅ Task created: *[title]*"
   - Update `WhatsappMessage`: `isTaskCreated = true`, `taskId`

### API Routes — `src/app/api/whatsapp/`

| Route | Method | Purpose |
|-------|--------|---------|
| `qr/route.ts` | GET | SSE stream — pushes `{ qr: base64 }` during pairing |
| `status/route.ts` | GET | Returns `{ status, phoneNumber }` |
| `groups/route.ts` | GET | Lists all GCs the connected account is in |
| `link/route.ts` | POST | Links a GC to a project (admin only) |
| `unlink/[projectId]/route.ts` | DELETE | Removes GC link |
| `feed/[projectId]/route.ts` | GET | SSE stream — pushes new messages in real-time |

All routes check `auth()`. Mutating routes require admin role.

### Server Actions — `src/actions/whatsapp.ts`

- `getWhatsappStatus()` — returns connection status
- `getWhatsappGroups()` — lists available GCs (requires CONNECTED status)
- `linkGroupToProject(waGroupId, projectId)` — creates `WhatsappGroup` record
- `unlinkGroupFromProject(projectId)` — deletes `WhatsappGroup` record
- `getWhatsappMessages(projectId, limit?)` — fetches recent messages for a project

---

## Frontend Components

### Modified: `src/components/chat/floating-chat.tsx`

- Add `activeTab: 'team' | 'whatsapp'` state (default: `'team'`)
- Replace static "Team Chat" header with two-tab switcher
- WhatsApp tab shows green dot if project has a linked GC
- Conditionally render `ProjectChatPanel` (team) or `WhatsappChatPanel` (WhatsApp)

### New: `src/components/chat/whatsapp-chat-panel.tsx`

Three-section layout mirroring `ProjectChatPanel`:
1. **Header** — GC name + green "Live" dot if connected, link to Project Settings
2. **Message feed** — scrollable list, polls every 10s via `getWhatsappMessages()`
   - Each message: sender initial avatar, name, timestamp, content
   - Messages with `isTaskCreated: true` show inline green badge "✅ Task created"
   - Quoted message context shown for `/task` trigger messages
3. **Footer** — read-only: "Read-only · Reply in WhatsApp"

Empty state when no GC linked: prompt to configure in Project Settings.

### Modified: Project Settings

New **WhatsApp** section:
- If linked: GC name + "Unlink" button
- If not linked: dropdown of available GCs + "Link" button
- Admin/owner role required

### New: `src/app/(dashboard)/admin/whatsapp/page.tsx`

- Connection status card
- QR code display fed by SSE from `/api/whatsapp/qr`
- Connected state: phone number + "Disconnect" button
- Disconnected: "Connect WhatsApp" button

---

## Task Creation Flow

1. Team member replies to a WhatsApp GC message with `/task`
2. `message-handler.ts` detects `/task` reply pattern
3. Extracts quoted message text as task title
4. Calls `createTask()` — task created in project's first column
5. Updates `WhatsappMessage`: `isTaskCreated = true`, `taskId` set
6. Sends WhatsApp reply: "✅ Task created: *[title]*"
7. `WhatsappChatPanel` shows badge on that message within 10s (next poll)

---

## New Dependencies

```
@whiskeysockets/baileys  ^6.x
qrcode                   ^1.5.x
```

---

## New Files

| File | Purpose |
|------|---------|
| `src/lib/whatsapp/connection.ts` | Singleton baileys socket |
| `src/lib/whatsapp/message-handler.ts` | Message processing + task creation |
| `src/app/api/whatsapp/qr/route.ts` | SSE QR stream |
| `src/app/api/whatsapp/status/route.ts` | Connection status |
| `src/app/api/whatsapp/groups/route.ts` | List GCs |
| `src/app/api/whatsapp/link/route.ts` | Link GC to project |
| `src/app/api/whatsapp/unlink/[projectId]/route.ts` | Unlink GC |
| `src/app/api/whatsapp/feed/[projectId]/route.ts` | SSE message feed |
| `src/actions/whatsapp.ts` | Server actions |
| `src/components/chat/whatsapp-chat-panel.tsx` | Chat feed UI |
| `src/app/(dashboard)/admin/whatsapp/page.tsx` | Admin QR pairing |

## Modified Files

| File | Change |
|------|--------|
| `prisma/schema.prisma` | Add 3 models + enum |
| `src/components/chat/floating-chat.tsx` | Add tab system |
| Project settings page | Add WhatsApp section |

---

## Verification

1. `/admin/whatsapp` → QR code appears → scan → status shows "Connected"
2. Project Settings → WhatsApp → select GC → save link
3. Floating chat → WhatsApp tab → messages from GC appear
4. Reply `/task` in WhatsApp GC → badge in app feed + task on Kanban board
5. Restart server → connection auto-restores, no re-scan required
