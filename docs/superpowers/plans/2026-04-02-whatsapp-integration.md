# WhatsApp Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add per-project WhatsApp group chat integration — a "WhatsApp" tab inside the existing floating chat widget that mirrors the linked GC feed and auto-creates tasks when a member replies `/task` to any message.

**Architecture:** `@whiskeysockets/baileys` runs as a Node.js global singleton, auto-reconnecting from credentials stored in `.whatsapp-auth/` on disk. Three new Prisma models (WhatsappConnection, WhatsappGroup, WhatsappMessage) store state. New messages are fanned out to browser clients via SSE. The existing `FloatingChat` component gains a two-tab switcher (Team | WhatsApp).

**Tech Stack:** @whiskeysockets/baileys 6.x, qrcode, Next.js 16 App Router, Prisma 7, SSE (ReadableStream), React 19, shadcn/ui, TypeScript

---

## File Map

### New Files
| Path | Responsibility |
|------|---------------|
| `src/lib/whatsapp/connection.ts` | baileys singleton — connect, disconnect, QR, auto-reconnect |
| `src/lib/whatsapp/broadcaster.ts` | In-memory SSE registry — QR clients + per-project feed clients |
| `src/lib/whatsapp/message-handler.ts` | Receive messages, save to DB, broadcast, detect `/task` |
| `src/actions/whatsapp.ts` | Server actions for UI (status, groups, link, unlink, messages) |
| `src/app/api/whatsapp/status/route.ts` | GET connection status |
| `src/app/api/whatsapp/qr/route.ts` | SSE — streams QR codes to admin UI |
| `src/app/api/whatsapp/groups/route.ts` | GET list of joined GCs |
| `src/app/api/whatsapp/link/route.ts` | POST link a GC to a project |
| `src/app/api/whatsapp/unlink/[projectId]/route.ts` | DELETE unlink |
| `src/app/api/whatsapp/feed/[projectId]/route.ts` | SSE — streams new messages to project chat |
| `src/components/admin/whatsapp-settings.tsx` | Client component — QR display + disconnect |
| `src/app/(dashboard)/admin/whatsapp/page.tsx` | Admin server page — auth guard + data fetch |
| `src/components/chat/whatsapp-chat-panel.tsx` | WhatsApp feed tab UI |

### Modified Files
| Path | Change |
|------|--------|
| `prisma/schema.prisma` | Add WhatsappConnection, WhatsappGroup, WhatsappMessage + enum |
| `next.config.ts` | Add `serverExternalPackages` for baileys |
| `instrumentation.ts` (root) | Auto-connect baileys on server start |
| `src/components/chat/floating-chat.tsx` | Add Team/WhatsApp tab switcher |
| `src/app/(dashboard)/projects/[projectId]/settings/page.tsx` | Add WhatsApp section |
| `.gitignore` | Ignore `.whatsapp-auth/` |

---

## Task 1: Install dependencies and configure Next.js

**Files:**
- Modify: `package.json` (via npm)
- Modify: `next.config.ts`
- Modify: `.gitignore`

- [ ] **Step 1: Install packages**

```bash
cd "d:/Magnet Marketing/magnetos/mm-tracker"
npm install @whiskeysockets/baileys qrcode
npm install --save-dev @types/qrcode
```

Expected: packages install without errors. baileys v6 will pull in `pino`, `@hapi/boom`, and signal-protocol dependencies.

- [ ] **Step 2: Configure Next.js to not bundle baileys**

Open `next.config.ts` and replace its contents:

```ts
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@whiskeysockets/baileys", "pino", "pino-pretty"],
};

export default nextConfig;
```

- [ ] **Step 3: Add auth folder to .gitignore**

Open `.gitignore` and add at the bottom:

```
# WhatsApp auth session
.whatsapp-auth/
```

- [ ] **Step 4: Commit**

```bash
git add next.config.ts .gitignore package.json package-lock.json
git commit -m "feat: install baileys and configure Next.js for WhatsApp integration"
```

---

## Task 2: Prisma schema — add WhatsApp models

**Files:**
- Modify: `prisma/schema.prisma`

- [ ] **Step 1: Add models to schema**

Open `prisma/schema.prisma`. At the very end of the file, append:

```prisma
// ─── WhatsApp Integration ────────────────────────────────────────────────────

enum WhatsappStatus {
  DISCONNECTED
  QR_PENDING
  CONNECTED
}

model WhatsappConnection {
  id          String         @id  // always "default" — singleton row
  status      WhatsappStatus @default(DISCONNECTED)
  phoneNumber String?
  updatedAt   DateTime       @updatedAt
}

model WhatsappGroup {
  id        String            @id @default(cuid())
  waGroupId String            @unique
  name      String
  projectId String            @unique
  syncedAt  DateTime?
  createdAt DateTime          @default(now())

  project  Project           @relation(fields: [projectId], references: [id], onDelete: Cascade)
  messages WhatsappMessage[]
}

model WhatsappMessage {
  id            String        @id @default(cuid())
  waMessageId   String        @unique
  groupId       String
  senderName    String
  senderPhone   String
  content       String
  isTaskCreated Boolean       @default(false)
  taskId        String?
  timestamp     DateTime
  createdAt     DateTime      @default(now())

  group WhatsappGroup @relation(fields: [groupId], references: [id], onDelete: Cascade)
  task  Task?         @relation(fields: [taskId], references: [id], onDelete: SetNull)
}
```

- [ ] **Step 2: Add back-relation to Project and Task**

In the `Project` model block (around line 64), add inside the relations section:

```prisma
  whatsappGroup WhatsappGroup?
```

In the `Task` model block (around line 124), add inside the relations section:

```prisma
  whatsappMessages WhatsappMessage[]
```

- [ ] **Step 3: Run migration**

```bash
cd "d:/Magnet Marketing/magnetos/mm-tracker"
npx prisma migrate dev --name add_whatsapp_models
```

Expected output: `✔ Generated Prisma Client` and no errors. A new migration file appears in `prisma/migrations/`.

- [ ] **Step 4: Verify Prisma client generated**

```bash
npx prisma generate
```

Expected: `✔ Generated Prisma Client` — confirms the new models are available.

- [ ] **Step 5: Commit**

```bash
git add prisma/schema.prisma prisma/migrations/
git commit -m "feat: add WhatsApp Prisma models (WhatsappConnection, WhatsappGroup, WhatsappMessage)"
```

---

## Task 3: Broadcaster utility

**Files:**
- Create: `src/lib/whatsapp/broadcaster.ts`

- [ ] **Step 1: Create broadcaster**

Create `src/lib/whatsapp/broadcaster.ts`:

```ts
import QRCode from "qrcode";

type SSEController = ReadableStreamDefaultController<Uint8Array>;
const enc = new TextEncoder();

// ── QR SSE clients (admin waiting for QR) ──────────────────────────────────
const qrClients = new Set<SSEController>();

export function subscribeQR(ctrl: SSEController) {
  qrClients.add(ctrl);
}

export function unsubscribeQR(ctrl: SSEController) {
  qrClients.delete(ctrl);
}

export async function broadcastQR(rawQR: string) {
  const dataUrl = await QRCode.toDataURL(rawQR, { width: 256, margin: 1 });
  const payload = enc.encode(`data: ${JSON.stringify({ qr: dataUrl })}\n\n`);
  for (const ctrl of [...qrClients]) {
    try {
      ctrl.enqueue(payload);
    } catch {
      qrClients.delete(ctrl);
    }
  }
}

export function broadcastConnected(phoneNumber: string) {
  const payload = enc.encode(
    `data: ${JSON.stringify({ connected: true, phoneNumber })}\n\n`
  );
  for (const ctrl of [...qrClients]) {
    try {
      ctrl.enqueue(payload);
    } catch {
      qrClients.delete(ctrl);
    }
  }
}

// ── Feed SSE clients (per-project message feed) ────────────────────────────
const feedClients = new Map<string, Set<SSEController>>();

export function subscribeFeed(projectId: string, ctrl: SSEController) {
  if (!feedClients.has(projectId)) feedClients.set(projectId, new Set());
  feedClients.get(projectId)!.add(ctrl);
}

export function unsubscribeFeed(projectId: string, ctrl: SSEController) {
  feedClients.get(projectId)?.delete(ctrl);
}

export function broadcastMessage(
  projectId: string,
  message: {
    id: string;
    senderName: string;
    content: string;
    timestamp: string;
    isTaskCreated: boolean;
    taskId?: string | null;
  }
) {
  const clients = feedClients.get(projectId);
  if (!clients?.size) return;
  const payload = enc.encode(`data: ${JSON.stringify(message)}\n\n`);
  for (const ctrl of [...clients]) {
    try {
      ctrl.enqueue(payload);
    } catch {
      clients.delete(ctrl);
    }
  }
}
```

- [ ] **Step 2: Commit**

```bash
git add src/lib/whatsapp/broadcaster.ts
git commit -m "feat: add WhatsApp SSE broadcaster utility"
```

---

## Task 4: WhatsApp connection service

**Files:**
- Create: `src/lib/whatsapp/connection.ts`
- Create: `instrumentation.ts` (project root)

- [ ] **Step 1: Create connection service**

Create `src/lib/whatsapp/connection.ts`:

```ts
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  type WASocket,
} from "@whiskeysockets/baileys";
import { Boom } from "@hapi/boom";
import pino from "pino";
import path from "path";
import prisma from "@/lib/prisma";
import { broadcastQR, broadcastConnected } from "./broadcaster";

const AUTH_DIR = path.join(process.cwd(), ".whatsapp-auth");

// Prevent duplicate sockets during Next.js HMR
const g = globalThis as typeof globalThis & {
  _waSocket: WASocket | null;
  _waConnecting: boolean;
};
if (g._waSocket === undefined) g._waSocket = null;
if (g._waConnecting === undefined) g._waConnecting = false;

async function upsertConnection(
  status: "DISCONNECTED" | "QR_PENDING" | "CONNECTED",
  phoneNumber?: string | null
) {
  await prisma.whatsappConnection.upsert({
    where: { id: "default" },
    create: { id: "default", status, phoneNumber: phoneNumber ?? null },
    update: { status, ...(phoneNumber !== undefined ? { phoneNumber } : {}) },
  });
}

export async function connect() {
  if (g._waConnecting || g._waSocket) return;
  g._waConnecting = true;

  try {
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    const { version } = await fetchLatestBaileysVersion();

    const sock = makeWASocket({
      version,
      auth: state,
      logger: pino({ level: "silent" }),
      printQRInTerminal: false,
      markOnlineOnConnect: false,
    });

    g._waSocket = sock;
    g._waConnecting = false;

    sock.ev.on("creds.update", saveCreds);

    sock.ev.on("connection.update", async ({ connection, lastDisconnect, qr }) => {
      if (qr) {
        await upsertConnection("QR_PENDING");
        broadcastQR(qr);
      }

      if (connection === "open") {
        const phone = sock.user?.id?.split(":")[0] ?? null;
        await upsertConnection("CONNECTED", phone);
        if (phone) broadcastConnected(phone);
      }

      if (connection === "close") {
        const code = (lastDisconnect?.error as Boom)?.output?.statusCode;
        const loggedOut = code === DisconnectReason.loggedOut;
        g._waSocket = null;
        await upsertConnection("DISCONNECTED", null);
        if (!loggedOut) {
          // Reconnect after 3 s unless explicitly logged out
          setTimeout(() => connect(), 3000);
        }
      }
    });

    // Message handler registered after import to avoid circular dep
    const { handleIncomingMessages } = await import("./message-handler");
    sock.ev.on("messages.upsert", handleIncomingMessages);
  } catch (err) {
    g._waConnecting = false;
    console.error("[WhatsApp] connect() error:", err);
  }
}

export async function disconnect() {
  try {
    await g._waSocket?.logout();
  } catch {}
  g._waSocket = null;
  await upsertConnection("DISCONNECTED", null);
}

export function getSocket(): WASocket | null {
  return g._waSocket;
}

export async function getStatus() {
  const row = await prisma.whatsappConnection.findUnique({ where: { id: "default" } });
  return row ?? { id: "default", status: "DISCONNECTED" as const, phoneNumber: null };
}

/** Call once on server start — reconnects if credentials already exist */
export async function autoConnect() {
  const row = await prisma.whatsappConnection
    .findUnique({ where: { id: "default" } })
    .catch(() => null);
  if (row?.status === "CONNECTED" || !g._waSocket) {
    await connect();
  }
}
```

- [ ] **Step 2: Create instrumentation file for auto-connect**

Create `instrumentation.ts` in the project root (same level as `package.json`):

```ts
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { autoConnect } = await import("./src/lib/whatsapp/connection");
    await autoConnect().catch((err) =>
      console.error("[WhatsApp] autoConnect failed:", err)
    );
  }
}
```

- [ ] **Step 3: Enable instrumentation in Next.js config**

Open `next.config.ts` and add `experimental.instrumentationHook`:

```ts
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@whiskeysockets/baileys", "pino", "pino-pretty"],
  experimental: {
    instrumentationHook: true,
  },
};

export default nextConfig;
```

- [ ] **Step 4: Commit**

```bash
git add src/lib/whatsapp/connection.ts instrumentation.ts next.config.ts
git commit -m "feat: add WhatsApp connection service with auto-reconnect"
```

---

## Task 5: Message handler

**Files:**
- Create: `src/lib/whatsapp/message-handler.ts`

- [ ] **Step 1: Create message handler**

Create `src/lib/whatsapp/message-handler.ts`:

```ts
import type { proto } from "@whiskeysockets/baileys";
import prisma from "@/lib/prisma";
import { broadcastMessage } from "./broadcaster";
import { getSocket } from "./connection";

export async function handleIncomingMessages({
  messages,
  type,
}: {
  messages: proto.IWebMessageInfo[];
  type: string;
}) {
  if (type !== "notify") return;

  for (const msg of messages) {
    // Only handle group messages, skip our own
    if (!msg.key.remoteJid?.endsWith("@g.us")) continue;
    if (msg.key.fromMe) continue;

    const waGroupId = msg.key.remoteJid;
    const group = await prisma.whatsappGroup.findUnique({ where: { waGroupId } });
    if (!group) continue;

    const senderJid = msg.key.participant ?? "";
    const senderPhone = senderJid.split("@")[0];
    const senderName = msg.pushName ?? senderPhone;
    const waMessageId = msg.key.id ?? "";
    if (!waMessageId) continue;

    // Extract text content
    const content =
      msg.message?.conversation ??
      msg.message?.extendedTextMessage?.text ??
      msg.message?.ephemeralMessage?.message?.conversation ??
      "";
    if (!content.trim()) continue;

    // Upsert message (idempotent)
    const saved = await prisma.whatsappMessage.upsert({
      where: { waMessageId },
      create: {
        waMessageId,
        groupId: group.id,
        senderName,
        senderPhone,
        content,
        timestamp: new Date(Number(msg.messageTimestamp) * 1000),
      },
      update: {}, // already saved — skip
    });

    broadcastMessage(group.projectId, {
      id: saved.id,
      senderName: saved.senderName,
      content: saved.content,
      timestamp: saved.timestamp.toISOString(),
      isTaskCreated: saved.isTaskCreated,
      taskId: saved.taskId,
    });

    // ── /task detection ───────────────────────────────────────────────────
    if (content.trim().toLowerCase() === "/task") {
      const quoted =
        msg.message?.extendedTextMessage?.contextInfo?.quotedMessage
          ?.conversation ??
        msg.message?.extendedTextMessage?.contextInfo?.quotedMessage
          ?.extendedTextMessage?.text;

      if (quoted?.trim()) {
        await createTaskFromMessage(group.projectId, saved.id, quoted.trim(), waGroupId);
      }
    }
  }
}

async function createTaskFromMessage(
  projectId: string,
  messageId: string,
  title: string,
  waGroupId: string
) {
  // Find first subproject → first column of project
  const subproject = await prisma.subproject.findFirst({
    where: { projectId },
    orderBy: { position: "asc" },
    include: {
      columns: { orderBy: { position: "asc" }, take: 1 },
    },
  });

  const column = subproject?.columns[0];
  if (!subproject || !column) return;

  // Use project owner as task creator (system-originated task)
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { ownerId: true },
  });
  if (!project) return;

  // Find next position
  const lastTask = await prisma.task.findFirst({
    where: { columnId: column.id },
    orderBy: { position: "desc" },
    select: { position: true },
  });

  const task = await prisma.task.create({
    data: {
      title: title.slice(0, 255),
      columnId: column.id,
      projectId,
      subprojectId: subproject.id,
      creatorId: project.ownerId,
      position: (lastTask?.position ?? 0) + 1000,
    },
  });

  await prisma.whatsappMessage.update({
    where: { id: messageId },
    data: { isTaskCreated: true, taskId: task.id },
  });

  // Confirm in WhatsApp GC
  const sock = getSocket();
  if (sock) {
    await sock
      .sendMessage(waGroupId, { text: `✅ Task created: *${title.slice(0, 100)}*` })
      .catch(() => {}); // non-fatal
  }

  // Broadcast updated message (now isTaskCreated=true) to feed
  broadcastMessage(projectId, {
    id: messageId,
    senderName: "",
    content: "",
    timestamp: new Date().toISOString(),
    isTaskCreated: true,
    taskId: task.id,
  });
}
```

- [ ] **Step 2: Commit**

```bash
git add src/lib/whatsapp/message-handler.ts
git commit -m "feat: add WhatsApp message handler with /task detection"
```

---

## Task 6: Server actions

**Files:**
- Create: `src/actions/whatsapp.ts`

- [ ] **Step 1: Create server actions**

Create `src/actions/whatsapp.ts`:

```ts
"use server";

import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { connect, disconnect, getSocket, getStatus } from "@/lib/whatsapp/connection";
import { revalidatePath } from "next/cache";

// ── Connection ────────────────────────────────────────────────────────────

export async function getWhatsappStatus() {
  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };
  return getStatus();
}

export async function initiateWhatsappConnect() {
  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (user?.role !== "ADMIN") return { error: "Forbidden" };

  await connect();
  return { success: true };
}

export async function disconnectWhatsapp() {
  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (user?.role !== "ADMIN") return { error: "Forbidden" };

  await disconnect();
  revalidatePath("/admin/whatsapp");
  return { success: true };
}

// ── Groups ────────────────────────────────────────────────────────────────

export async function getAvailableGroups(): Promise<
  { error: string } | { groups: { id: string; name: string }[] }
> {
  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  const sock = getSocket();
  if (!sock) return { error: "WhatsApp not connected" };

  try {
    const groups = await sock.groupFetchAllParticipating();
    return {
      groups: Object.entries(groups).map(([id, meta]) => ({
        id,
        name: (meta as { subject: string }).subject,
      })),
    };
  } catch {
    return { error: "Failed to fetch groups" };
  }
}

// ── Project Linking ───────────────────────────────────────────────────────

export async function linkGroupToProject(
  waGroupId: string,
  projectId: string
): Promise<{ error?: string; success?: boolean }> {
  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  // Get group metadata for name
  const sock = getSocket();
  let name = waGroupId;
  if (sock) {
    try {
      const meta = await sock.groupMetadata(waGroupId);
      name = meta.subject;
    } catch {}
  }

  await prisma.whatsappGroup.upsert({
    where: { projectId },
    create: { waGroupId, name, projectId },
    update: { waGroupId, name },
  });

  revalidatePath(`/projects/${projectId}/settings`);
  return { success: true };
}

export async function unlinkGroupFromProject(
  projectId: string
): Promise<{ error?: string; success?: boolean }> {
  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };

  await prisma.whatsappGroup.deleteMany({ where: { projectId } });
  revalidatePath(`/projects/${projectId}/settings`);
  return { success: true };
}

export async function getProjectWhatsappGroup(projectId: string) {
  const session = await auth();
  if (!session?.user) return null;
  return prisma.whatsappGroup.findUnique({ where: { projectId } });
}

// ── Messages ──────────────────────────────────────────────────────────────

export async function getWhatsappMessages(projectId: string, limit = 50) {
  const session = await auth();
  if (!session?.user) return [];

  const group = await prisma.whatsappGroup.findUnique({ where: { projectId } });
  if (!group) return [];

  return prisma.whatsappMessage.findMany({
    where: { groupId: group.id },
    orderBy: { timestamp: "asc" },
    take: limit,
  });
}
```

- [ ] **Step 2: Commit**

```bash
git add src/actions/whatsapp.ts
git commit -m "feat: add WhatsApp server actions (status, groups, link, messages)"
```

---

## Task 7: API routes

**Files:**
- Create: `src/app/api/whatsapp/status/route.ts`
- Create: `src/app/api/whatsapp/qr/route.ts`
- Create: `src/app/api/whatsapp/groups/route.ts`
- Create: `src/app/api/whatsapp/link/route.ts`
- Create: `src/app/api/whatsapp/unlink/[projectId]/route.ts`
- Create: `src/app/api/whatsapp/feed/[projectId]/route.ts`

- [ ] **Step 1: Status route**

Create `src/app/api/whatsapp/status/route.ts`:

```ts
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getStatus } from "@/lib/whatsapp/connection";

export async function GET() {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const status = await getStatus();
  return NextResponse.json(status);
}
```

- [ ] **Step 2: QR SSE route**

Create `src/app/api/whatsapp/qr/route.ts`:

```ts
import { auth } from "@/lib/auth";
import { subscribeQR, unsubscribeQR } from "@/lib/whatsapp/broadcaster";
import { connect } from "@/lib/whatsapp/connection";
import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";

export async function GET() {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (user?.role !== "ADMIN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  // Trigger connect (generates QR if not already connected)
  connect().catch(() => {});

  const stream = new ReadableStream({
    start(controller) {
      subscribeQR(controller);
    },
    cancel(controller) {
      unsubscribeQR(controller);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
```

- [ ] **Step 3: Groups route**

Create `src/app/api/whatsapp/groups/route.ts`:

```ts
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getAvailableGroups } from "@/actions/whatsapp";

export async function GET() {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const result = await getAvailableGroups();
  if ("error" in result) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json(result);
}
```

- [ ] **Step 4: Link route**

Create `src/app/api/whatsapp/link/route.ts`:

```ts
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { linkGroupToProject } from "@/actions/whatsapp";

export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { waGroupId, projectId } = await request.json();
  if (!waGroupId || !projectId)
    return NextResponse.json({ error: "Missing waGroupId or projectId" }, { status: 400 });

  const result = await linkGroupToProject(waGroupId, projectId);
  if (result.error) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json({ success: true });
}
```

- [ ] **Step 5: Unlink route**

Create `src/app/api/whatsapp/unlink/[projectId]/route.ts`:

```ts
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { unlinkGroupFromProject } from "@/actions/whatsapp";

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { projectId } = await params;
  const result = await unlinkGroupFromProject(projectId);
  if (result.error) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json({ success: true });
}
```

- [ ] **Step 6: Feed SSE route**

Create `src/app/api/whatsapp/feed/[projectId]/route.ts`:

```ts
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { subscribeFeed, unsubscribeFeed } from "@/lib/whatsapp/broadcaster";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { projectId } = await params;

  const stream = new ReadableStream({
    start(controller) {
      subscribeFeed(projectId, controller);
      // Send a heartbeat comment to keep the connection alive
      const hb = new TextEncoder().encode(": heartbeat\n\n");
      controller.enqueue(hb);
    },
    cancel(controller) {
      unsubscribeFeed(projectId, controller);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
```

- [ ] **Step 7: Commit**

```bash
git add src/app/api/whatsapp/
git commit -m "feat: add WhatsApp API routes (status, QR SSE, groups, link, feed SSE)"
```

---

## Task 8: Admin WhatsApp settings page

**Files:**
- Create: `src/components/admin/whatsapp-settings.tsx`
- Create: `src/app/(dashboard)/admin/whatsapp/page.tsx`

- [ ] **Step 1: Create settings client component**

Create `src/components/admin/whatsapp-settings.tsx`:

```tsx
"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Wifi, WifiOff, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { disconnectWhatsapp } from "@/actions/whatsapp";
import { toast } from "sonner";

interface Props {
  initialStatus: "DISCONNECTED" | "QR_PENDING" | "CONNECTED";
  initialPhone: string | null;
}

export function WhatsappSettings({ initialStatus, initialPhone }: Props) {
  const [status, setStatus] = useState(initialStatus);
  const [phone, setPhone] = useState(initialPhone);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const esRef = useRef<EventSource | null>(null);

  const startQRStream = () => {
    if (esRef.current) esRef.current.close();
    setQrDataUrl(null);
    setStatus("QR_PENDING");

    const es = new EventSource("/api/whatsapp/qr");
    esRef.current = es;

    es.onmessage = (e) => {
      const data = JSON.parse(e.data);
      if (data.qr) {
        setQrDataUrl(data.qr);
      }
      if (data.connected) {
        setStatus("CONNECTED");
        setPhone(data.phoneNumber);
        setQrDataUrl(null);
        es.close();
        toast.success("WhatsApp connected!");
      }
    };

    es.onerror = () => {
      es.close();
    };
  };

  useEffect(() => {
    return () => {
      esRef.current?.close();
    };
  }, []);

  const handleDisconnect = () => {
    startTransition(async () => {
      const result = await disconnectWhatsapp();
      if (result.error) {
        toast.error(result.error);
      } else {
        setStatus("DISCONNECTED");
        setPhone(null);
        setQrDataUrl(null);
        toast.success("WhatsApp disconnected");
      }
    });
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            {status === "CONNECTED" ? (
              <Wifi className="h-5 w-5 text-green-500" />
            ) : (
              <WifiOff className="h-5 w-5 text-muted-foreground" />
            )}
            Connection Status
          </CardTitle>
          <CardDescription>
            One shared WhatsApp account for all projects.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {status === "CONNECTED" && (
            <div className="flex items-center justify-between rounded-lg border p-4">
              <div>
                <p className="text-sm font-medium">Connected</p>
                <p className="text-xs text-muted-foreground">{phone}</p>
              </div>
              <Button
                variant="destructive"
                size="sm"
                onClick={handleDisconnect}
                disabled={isPending}
              >
                {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Disconnect
              </Button>
            </div>
          )}

          {status === "DISCONNECTED" && (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Not connected. Click below to generate a QR code, then scan it
                with the WhatsApp app on your company phone.
              </p>
              <Button onClick={startQRStream} className="gap-2">
                <RefreshCw className="h-4 w-4" />
                Connect WhatsApp
              </Button>
            </div>
          )}

          {status === "QR_PENDING" && (
            <div className="space-y-3">
              {qrDataUrl ? (
                <div className="flex flex-col items-center gap-3">
                  <img
                    src={qrDataUrl}
                    alt="WhatsApp QR Code"
                    className="rounded-lg border"
                    width={256}
                    height={256}
                  />
                  <p className="text-xs text-muted-foreground text-center">
                    Open WhatsApp → Linked Devices → Link a Device → scan this
                    code
                  </p>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Generating QR code...
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
```

- [ ] **Step 2: Create admin page**

Create `src/app/(dashboard)/admin/whatsapp/page.tsx`:

```tsx
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { WhatsappSettings } from "@/components/admin/whatsapp-settings";

export default async function AdminWhatsappPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (currentUser?.role !== "ADMIN") redirect("/dashboard");

  const conn = await prisma.whatsappConnection
    .findUnique({ where: { id: "default" } })
    .catch(() => null);

  return (
    <div className="p-6">
      <div className="mx-auto max-w-2xl space-y-6">
        <div>
          <h1 className="text-2xl font-bold">WhatsApp Integration</h1>
          <p className="text-muted-foreground mt-1">
            Connect a WhatsApp account to enable group chat feeds in projects.
          </p>
        </div>
        <WhatsappSettings
          initialStatus={conn?.status ?? "DISCONNECTED"}
          initialPhone={conn?.phoneNumber ?? null}
        />
      </div>
    </div>
  );
}
```

- [ ] **Step 3: Add WhatsApp link to admin sidebar/nav**

Open the admin sidebar or navigation component (check `src/components/shared/sidebar.tsx` or similar admin nav). Find where admin links are listed (e.g., `/admin/users`, `/admin/settings`) and add:

```tsx
{ href: "/admin/whatsapp", label: "WhatsApp", icon: MessageSquareMore }
```

Import `MessageSquareMore` from `lucide-react` alongside existing icon imports.

- [ ] **Step 4: Commit**

```bash
git add src/components/admin/whatsapp-settings.tsx src/app/(dashboard)/admin/whatsapp/
git commit -m "feat: add WhatsApp admin settings page with QR pairing UI"
```

---

## Task 9: Floating chat tab system

**Files:**
- Modify: `src/components/chat/floating-chat.tsx`

- [ ] **Step 1: Read the current file**

Read `src/components/chat/floating-chat.tsx` in full to confirm the current structure before editing.

- [ ] **Step 2: Add tab state and tab switcher**

The current `FloatingChat` component renders a static header with "Team Chat". Replace it to support two tabs.

At the top of the component, after existing `useState` declarations, add:

```tsx
const [activeTab, setActiveTab] = useState<"team" | "whatsapp">("team");
```

Add this import at the top of the file alongside existing imports:

```tsx
import { WhatsappChatPanel } from "./whatsapp-chat-panel";
```

Find the existing header render (the `<div>` that shows "Team Chat" and member count). Replace the header content with this two-tab switcher. The exact diff depends on the current header structure, but the header should become:

```tsx
{/* Header */}
<div className="flex items-center justify-between border-b px-4 py-2 shrink-0">
  {/* Tab switcher */}
  <div className="flex gap-0">
    <button
      onClick={() => setActiveTab("team")}
      className={cn(
        "px-3 py-1.5 text-xs font-medium rounded-md transition-colors",
        activeTab === "team"
          ? "bg-primary/10 text-primary"
          : "text-muted-foreground hover:text-foreground"
      )}
    >
      💬 Team
    </button>
    <button
      onClick={() => setActiveTab("whatsapp")}
      className={cn(
        "px-3 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center gap-1",
        activeTab === "whatsapp"
          ? "bg-green-500/10 text-green-600 dark:text-green-400"
          : "text-muted-foreground hover:text-foreground"
      )}
    >
      <span className="text-[11px]">📱</span> WhatsApp
    </button>
  </div>
  {/* Close button — keep existing */}
  <button onClick={handleClose} aria-label="Close chat">
    <X className="h-4 w-4 text-muted-foreground" />
  </button>
</div>
```

- [ ] **Step 3: Conditionally render panels**

Find where `<ProjectChatPanel .../>` (or the `{chatPanel}` variable) is rendered. Wrap it with a conditional:

```tsx
<div className="flex-1 min-h-0">
  {activeTab === "team" ? (
    <ProjectChatPanel
      projectId={projectId}
      projectMembers={projectMembers}
      initialMessages={initialMessages}
      currentUserId={currentUserId}
      currentUserRole={currentUserRole}
      hasDriveFolder={hasDriveFolder}
    />
  ) : (
    <WhatsappChatPanel projectId={projectId} />
  )}
</div>
```

Apply this change in both the mobile `Sheet` body and the desktop floating `div`.

- [ ] **Step 4: Commit**

```bash
git add src/components/chat/floating-chat.tsx
git commit -m "feat: add Team/WhatsApp tab switcher to floating chat widget"
```

---

## Task 10: WhatsApp chat panel component

**Files:**
- Create: `src/components/chat/whatsapp-chat-panel.tsx`

- [ ] **Step 1: Create the component**

Create `src/components/chat/whatsapp-chat-panel.tsx`:

```tsx
"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, WifiOff } from "lucide-react";
import { getWhatsappMessages, getProjectWhatsappGroup } from "@/actions/whatsapp";
import { cn } from "@/lib/utils";

interface WaMessage {
  id: string;
  senderName: string;
  content: string;
  timestamp: string;
  isTaskCreated: boolean;
  taskId?: string | null;
}

interface WaGroup {
  id: string;
  waGroupId: string;
  name: string;
  projectId: string;
}

interface Props {
  projectId: string;
}

export function WhatsappChatPanel({ projectId }: Props) {
  const [group, setGroup] = useState<WaGroup | null | undefined>(undefined);
  const [messages, setMessages] = useState<WaMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const bottomRef = useRef<HTMLDivElement>(null);
  const esRef = useRef<EventSource | null>(null);

  // Initial load
  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      const [g, msgs] = await Promise.all([
        getProjectWhatsappGroup(projectId),
        getWhatsappMessages(projectId, 60),
      ]);
      if (cancelled) return;
      setGroup(g);
      setMessages(
        (msgs as WaMessage[]).map((m) => ({
          ...m,
          timestamp: new Date(m.timestamp).toISOString(),
        }))
      );
      setLoading(false);
    }

    load();
    return () => { cancelled = true; };
  }, [projectId]);

  // SSE for real-time messages
  useEffect(() => {
    if (!group) return;

    const es = new EventSource(`/api/whatsapp/feed/${projectId}`);
    esRef.current = es;

    es.onmessage = (e) => {
      if (e.data?.trim() === "") return;
      try {
        const msg: WaMessage = JSON.parse(e.data);
        // If it's a task-created update, patch the existing message
        if (msg.isTaskCreated && !msg.senderName) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === msg.id ? { ...m, isTaskCreated: true, taskId: msg.taskId } : m
            )
          );
          return;
        }
        setMessages((prev) => {
          if (prev.some((m) => m.id === msg.id)) return prev; // dedup
          return [...prev, msg];
        });
      } catch {}
    };

    es.onerror = () => es.close();

    return () => {
      es.close();
      esRef.current = null;
    };
  }, [projectId, group]);

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center h-full">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!group) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 h-full text-center">
        <WifiOff className="h-8 w-8 text-muted-foreground" />
        <p className="text-sm text-muted-foreground">
          No WhatsApp group linked to this project.
        </p>
        <p className="text-xs text-muted-foreground">
          Go to Project Settings → WhatsApp to link a group.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full">
      {/* GC name bar */}
      <div className="flex items-center gap-2 px-3 py-2 border-b shrink-0 bg-muted/30">
        <span className="h-2 w-2 rounded-full bg-green-500" />
        <span className="text-xs font-medium truncate">{group.name}</span>
      </div>

      {/* Message feed */}
      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-3 min-h-0">
        {messages.length === 0 && (
          <p className="text-xs text-muted-foreground text-center pt-4">
            No messages yet. Send a message in the WhatsApp group to see it here.
          </p>
        )}

        {messages.map((msg) => (
          <div key={msg.id} className="flex gap-2 items-start">
            {/* Sender avatar */}
            <div
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/20 text-[10px] font-bold text-primary uppercase"
            >
              {msg.senderName.slice(0, 2)}
            </div>

            <div className="flex-1 min-w-0">
              <div className="flex items-baseline gap-1.5 mb-0.5">
                <span className="text-[11px] font-semibold truncate">{msg.senderName}</span>
                <span className="text-[10px] text-muted-foreground shrink-0">
                  {new Date(msg.timestamp).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              </div>
              <p
                className={cn(
                  "text-xs break-words",
                  msg.content === "/task" && "text-muted-foreground italic"
                )}
              >
                {msg.content}
              </p>
              {msg.isTaskCreated && (
                <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-green-500/10 px-2 py-0.5 text-[10px] font-medium text-green-600 dark:text-green-400">
                  ✅ Task created
                </span>
              )}
            </div>
          </div>
        ))}

        <div ref={bottomRef} />
      </div>

      {/* Read-only footer */}
      <div className="shrink-0 border-t px-3 py-2 bg-muted/20">
        <p className="text-[11px] text-muted-foreground text-center">
          Read-only · Reply in WhatsApp
        </p>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add src/components/chat/whatsapp-chat-panel.tsx
git commit -m "feat: add WhatsappChatPanel with real-time SSE feed and task badges"
```

---

## Task 11: Project settings — WhatsApp section

**Files:**
- Modify: `src/app/(dashboard)/projects/[projectId]/settings/page.tsx`

- [ ] **Step 1: Add WhatsApp section to project settings**

Open `src/app/(dashboard)/projects/[projectId]/settings/page.tsx`.

Add these imports at the top:

```tsx
import { getProjectWhatsappGroup, getAvailableGroups, linkGroupToProject, unlinkGroupFromProject } from "@/actions/whatsapp";
```

Add this state near the top of the component (after existing `useState` declarations):

```tsx
const [waGroup, setWaGroup] = useState<{ id: string; waGroupId: string; name: string } | null>(null);
const [waGroups, setWaGroups] = useState<{ id: string; name: string }[]>([]);
const [selectedWaGroup, setSelectedWaGroup] = useState("");
const [waLoading, setWaLoading] = useState(false);
const [waError, setWaError] = useState("");
```

Inside the `useEffect` that loads project data, add a call to also load WhatsApp group info:

```tsx
// Inside existing useEffect after project data loads:
const [g, groups] = await Promise.all([
  getProjectWhatsappGroup(projectId),
  getAvailableGroups(),
]);
setWaGroup(g);
if ("groups" in groups) setWaGroups(groups.groups);
```

Add this section at the bottom of the page's return JSX, before the closing `</div>`:

```tsx
{/* WhatsApp Section */}
<Card>
  <CardHeader>
    <CardTitle className="flex items-center gap-2">
      <span>📱</span> WhatsApp Group
    </CardTitle>
    <CardDescription>
      Link a WhatsApp group chat to this project. Messages will appear in the
      chat widget.
    </CardDescription>
  </CardHeader>
  <CardContent className="space-y-4">
    {waError && (
      <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
        {waError}
      </div>
    )}

    {waGroup ? (
      <div className="flex items-center justify-between rounded-lg border p-3">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-green-500" />
          <span className="text-sm font-medium">{waGroup.name}</span>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={waLoading}
          onClick={async () => {
            setWaLoading(true);
            setWaError("");
            const res = await unlinkGroupFromProject(projectId);
            if (res.error) setWaError(res.error);
            else setWaGroup(null);
            setWaLoading(false);
          }}
        >
          {waLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          Unlink
        </Button>
      </div>
    ) : (
      <div className="flex gap-2">
        <select
          className="flex-1 rounded-md border bg-background px-3 py-2 text-sm"
          value={selectedWaGroup}
          onChange={(e) => setSelectedWaGroup(e.target.value)}
          disabled={waGroups.length === 0}
        >
          <option value="">
            {waGroups.length === 0
              ? "No groups available (connect WhatsApp in Admin)"
              : "Select a group…"}
          </option>
          {waGroups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
        <Button
          disabled={!selectedWaGroup || waLoading}
          onClick={async () => {
            setWaLoading(true);
            setWaError("");
            const res = await linkGroupToProject(selectedWaGroup, projectId);
            if (res.error) {
              setWaError(res.error);
            } else {
              const g = await getProjectWhatsappGroup(projectId);
              setWaGroup(g);
              setSelectedWaGroup("");
            }
            setWaLoading(false);
          }}
        >
          {waLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Link"}
        </Button>
      </div>
    )}
  </CardContent>
</Card>
```

Also add `Loader2` to the existing lucide-react import if not already present.

- [ ] **Step 2: Commit**

```bash
git add src/app/(dashboard)/projects/
git commit -m "feat: add WhatsApp group linking section to project settings"
```

---

## Verification

After all tasks are complete, verify end-to-end:

- [ ] `npm run dev` starts without errors
- [ ] Go to `/admin/whatsapp` → "Connect WhatsApp" button appears
- [ ] Click "Connect WhatsApp" → QR code renders within 3 seconds
- [ ] Scan QR with WhatsApp (Linked Devices → Link a Device) → status changes to "Connected" with phone number
- [ ] Open any project → Settings → WhatsApp section shows group dropdown populated with joined GCs
- [ ] Select a group and click "Link" → group name appears with green dot
- [ ] Open the floating chat widget in that project → "WhatsApp" tab appears
- [ ] Click "WhatsApp" tab → shows the group name bar and recent message feed
- [ ] Send a message in the real WhatsApp GC → it appears in the app within a few seconds
- [ ] In WhatsApp, reply to any message with `/task` → confirmation message appears in GC + green "✅ Task created" badge appears on the message in the app + task appears on the Kanban board
- [ ] Restart dev server → WhatsApp reconnects automatically without re-scanning QR
