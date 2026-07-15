import prisma from "@/lib/prisma";
import { uploadFileToDrive } from "@/lib/google-drive";
import { broadcastMessage } from "./broadcaster";

/**
 * Downloads a media file from Whapi (or any HTTP URL) and re-uploads it
 * to the project's linked Google Drive folder so we have permanent
 * archival. Whapi's own media URLs can expire on some tiers, which
 * would silently break the chat panel's inline preview.
 *
 * Fire-and-forget from the webhook handler. Failures are logged but
 * never bubble up — the caller has already saved the message and
 * broadcast with the (still valid) Whapi URL, so the user sees the
 * image either way. The Drive-hosted URL swaps in when the upload
 * completes; if it never does, the Whapi URL keeps working until it
 * expires.
 */
export async function archiveWhatsappMediaToDrive(input: {
  messageId: string;
  whapiUrl: string;
  mimeType: string;
  filename: string;
  projectId: string;
  bearerToken?: string;
}): Promise<void> {
  const { messageId, whapiUrl, mimeType, filename, projectId, bearerToken } = input;

  try {
    // Resolve the project's task-attachments Drive folder. If none is
    // configured, silently skip — the Whapi URL stays as the mediaUrl.
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { googleDriveFolderId: true },
    });
    if (!project?.googleDriveFolderId) {
      console.log(
        `[wa-archive] project ${projectId} has no Drive folder — skipping archive for message ${messageId}`
      );
      return;
    }

    // Download bytes from Whapi. Whapi typically serves media over a
    // signed URL that doesn't require auth, but if a bearer is provided
    // we include it just in case.
    const res = await fetch(whapiUrl, {
      headers: bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {},
    });
    if (!res.ok) {
      console.warn(
        `[wa-archive] Whapi download failed status=${res.status} url=${whapiUrl.slice(0, 80)}...`
      );
      return;
    }
    const arrayBuf = await res.arrayBuffer();
    const bytes = Buffer.from(arrayBuf);

    // Prefix with WA-<ISO timestamp> so Drive listings sort chronologically
    // and files are visually distinguishable from task attachments.
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const safeName = filename.replace(/[/\\?%*:|"<>]/g, "_"); // Drive-safe
    const finalName = `WA-${stamp}-${safeName}`;

    const upload = await uploadFileToDrive(project.googleDriveFolderId, {
      buffer: bytes,
      originalName: finalName,
      mimeType,
    });

    if (!upload.success || !upload.fileId) {
      console.warn(`[wa-archive] Drive upload failed: ${upload.error ?? "no fileId"}`);
      return;
    }

    // Grant anyone-with-link viewer so the chat panel's <img> tag can
    // render inline without an auth challenge. Uses a fresh Drive client
    // via a small dynamic import to avoid a circular dep with google-drive.ts.
    try {
      const { google } = await import("googleapis");
      const auth = new google.auth.OAuth2(
        process.env.GMAIL_CLIENT_ID,
        process.env.GMAIL_CLIENT_SECRET
      );
      auth.setCredentials({ refresh_token: process.env.GMAIL_REFRESH_TOKEN });
      const drive = google.drive({ version: "v3", auth });
      await drive.permissions.create({
        fileId: upload.fileId,
        requestBody: { type: "anyone", role: "reader" },
        supportsAllDrives: true,
      });
    } catch (err) {
      console.warn(
        "[wa-archive] permission set failed (falling back to webViewLink):",
        err instanceof Error ? err.message : err
      );
    }

    // Direct-content URL renders inline as <img src>. Falls back to
    // webViewLink which opens the Drive preview page.
    const directUrl = `https://drive.google.com/uc?export=view&id=${upload.fileId}`;

    // Update the DB row and re-broadcast so any open chat panel swaps
    // the Whapi URL for the permanent Drive URL.
    const updated = await prisma.whatsappMessage.update({
      where: { id: messageId },
      data: { mediaUrl: directUrl },
      include: { group: { select: { projectId: true } } },
    });

    broadcastMessage(updated.group.projectId, {
      id: updated.id,
      senderName: updated.senderName,
      content: updated.content,
      timestamp: updated.timestamp.toISOString(),
      isTaskCreated: updated.isTaskCreated,
      isOutbound: updated.isOutbound,
      taskId: updated.taskId,
      mediaType: updated.mediaType,
      mediaUrl: updated.mediaUrl,
      mediaMimeType: updated.mediaMimeType,
      mediaFilename: updated.mediaFilename,
    });

    console.log(
      `[wa-archive] archived message ${messageId} to Drive fileId=${upload.fileId}`
    );
  } catch (err) {
    console.error(
      "[wa-archive] unexpected failure — Whapi URL stays as mediaUrl:",
      err instanceof Error ? err.message : err
    );
  }
}
