import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { getPlatformBrand } from "@/lib/platform/brand";
import { getProviderForProject } from "@/lib/whatsapp/provider";
import { groupAllowsManualSend, WHITE_LABEL_READ_ONLY } from "@/lib/whatsapp/group-policy";
import { broadcastMessage } from "@/lib/whatsapp/broadcaster";

const IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);
const DOC_MIMES = new Set(["application/pdf"]);
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_DOC_BYTES = 10 * 1024 * 1024; // 10 MB

export const runtime = "nodejs";

export async function POST(req: Request): Promise<Response> {
  const provider = (process.env.WHATSAPP_PROVIDER ?? "baileys").toLowerCase();
  if (provider !== "whapi") {
    return NextResponse.json(
      { ok: false, error: "Outbound media is only available when WHATSAPP_PROVIDER=whapi" },
      { status: 400 }
    );
  }

  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const formData = await req.formData();
  const projectId = String(formData.get("projectId") ?? "");
  const caption = String(formData.get("caption") ?? "");
  const file = formData.get("file");

  if (!projectId) {
    return NextResponse.json({ ok: false, error: "projectId is required" }, { status: 400 });
  }
  if (!(file instanceof File)) {
    return NextResponse.json({ ok: false, error: "file is required" }, { status: 400 });
  }

  // Project membership
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: { members: { select: { id: true } } },
  });
  if (!project) {
    return NextResponse.json({ ok: false, error: "Project not found" }, { status: 404 });
  }
  const isMember =
    project.ownerId === session.user.id ||
    project.members.some((m: { id: string }) => m.id === session.user!.id);
  if (!isMember) {
    return NextResponse.json({ ok: false, error: "Not a member of this project" }, { status: 403 });
  }

  if (!(await groupAllowsManualSend(projectId))) {
    return NextResponse.json({ ok: false, error: WHITE_LABEL_READ_ONLY }, { status: 403 });
  }

  // Resolve linked group
  const group = await prisma.whatsappGroup.findUnique({ where: { projectId } });
  if (!group) {
    return NextResponse.json(
      { ok: false, error: "No WhatsApp group linked to this project" },
      { status: 400 }
    );
  }

  const mime = file.type || "application/octet-stream";
  const filename = file.name || "file";

  // Validate MIME + size by category
  let kind: "image" | "document";
  if (IMAGE_MIMES.has(mime)) {
    kind = "image";
    if (file.size > MAX_IMAGE_BYTES) {
      return NextResponse.json(
        { ok: false, error: `Image too large (max ${MAX_IMAGE_BYTES / 1024 / 1024} MB)` },
        { status: 400 }
      );
    }
  } else if (DOC_MIMES.has(mime)) {
    kind = "document";
    if (file.size > MAX_DOC_BYTES) {
      return NextResponse.json(
        { ok: false, error: `Document too large (max ${MAX_DOC_BYTES / 1024 / 1024} MB)` },
        { status: 400 }
      );
    }
  } else {
    return NextResponse.json(
      {
        ok: false,
        error: `Unsupported file type "${mime}". Allowed: ${[...IMAGE_MIMES, ...DOC_MIMES].join(", ")}`,
      },
      { status: 400 }
    );
  }

  // Read bytes
  const bytes = Buffer.from(await file.arrayBuffer());

  // Auto-extract @-mentions from caption
  const extracted = (caption.match(/@\+?\d{7,15}/g) ?? []).map((m) =>
    m.replace(/^@\+?/, "")
  );

  const conn = await prisma.whatsappConnection.findUnique({ where: { id: "default" } });
  const senderPhone = conn?.phoneNumber ?? "";

  try {
    const prov = await getProviderForProject(projectId);
    const { messageId } = await prov.sendMediaToGroup({
      groupJid: group.waGroupId,
      kind,
      mimeType: mime,
      filename,
      bytes,
      caption: caption.trim() || undefined,
      mentions: extracted.length > 0 ? extracted : undefined,
    });

    const row = await prisma.whatsappMessage.create({
      data: {
        waMessageId: messageId,
        groupId: group.id,
        senderName: `${session.user.name ?? "Team"} (via ${getPlatformBrand().name})`,
        senderPhone,
        content: caption.trim(),
        timestamp: new Date(),
        isTaskCreated: false,
        isOutbound: true,
        mediaType: kind,
        mediaMimeType: mime,
        mediaFilename: kind === "document" ? filename : null,
        // Whapi will return a hosted URL on the inbound echo; we leave
        // mediaUrl null on the outbound row and let the echo (if any)
        // fill it in via upsert. For UI, the optimistic bubble carries
        // a blob URL client-side.
      },
    });

    broadcastMessage(projectId, {
      id: row.id,
      senderName: row.senderName,
      content: row.content,
      timestamp: row.timestamp.toISOString(),
      isTaskCreated: false,
      isOutbound: true,
      taskId: null,
      mediaType: row.mediaType,
      mediaUrl: row.mediaUrl,
      mediaMimeType: row.mediaMimeType,
      mediaFilename: row.mediaFilename,
    });

    return NextResponse.json({ ok: true, messageId: row.id });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Send failed" },
      { status: 500 }
    );
  }
}
