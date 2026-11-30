import { randomUUID } from "node:crypto";
import os from "os";
import { runSidecarPrompt } from "@/lib/agents/skills/sidecar";
import path from "path";
import { writeFile, unlink } from "fs/promises";
import prisma from "@/lib/prisma";
import { LsaMessageSource } from "@prisma/client";
import { downloadRecording } from "./ads-api";
import { resolveLsaRecordingsFolder, uploadCallRecording } from "./recordings-drive";
import { transcribeFile } from "@/lib/agents/ingestion/extractors/transcribe";

const MIN_CALL_MS = 10_000; // skip calls under 10s — no usable content
const CALL_CAP = 10; // transcriptions per run (Whisper is slow)

export type CallCategory = "WON" | "LOST" | "NEEDS_FOLLOWUP" | "SPAM";

export type CallSummary = {
  summary: string;
  category: CallCategory;
};

const CATEGORIES: CallCategory[] = ["WON", "LOST", "NEEDS_FOLLOWUP", "SPAM"];

export function buildCallSummaryPrompt(
  transcript: string,
  businessInfo: string | null
): string {
  return [
    "You summarize a phone call between a home-services business and a potential customer (a Google Local Services Ads lead).",
    "Write a concise 1–3 sentence summary of what the caller wanted and the outcome, then classify the call into ONE category:",
    "- WON: the customer booked / an appointment or job was scheduled.",
    "- LOST: a real prospect who will not proceed (price, went elsewhere, not a fit).",
    "- NEEDS_FOLLOWUP: a genuine prospect who hasn't booked yet and needs follow-up.",
    "- SPAM: robocall, solicitation, wrong number, or not a real service inquiry.",
    businessInfo ? `\nBUSINESS INFO:\n${businessInfo}` : "",
    `\nTRANSCRIPT:\n${transcript}`,
    '\nReturn ONLY JSON: {"category": "...", "summary": "<1-3 sentences>"}',
  ].join("\n");
}

export function parseCallSummary(raw: string): CallSummary | null {
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return null;
  let obj: unknown;
  try {
    obj = JSON.parse(match[0]);
  } catch {
    return null;
  }
  if (!obj || typeof obj !== "object") return null;
  const r = obj as Record<string, unknown>;
  const category = r.category;
  if (typeof category !== "string" || !CATEGORIES.includes(category as CallCategory)) {
    return null;
  }
  const summary = typeof r.summary === "string" ? r.summary.trim() : "";
  if (!summary) return null;
  return { category: category as CallCategory, summary };
}

export async function summarizeCall(
  transcript: string,
  businessInfo: string | null
): Promise<CallSummary | null> {
  // One `claude -p` on the Claude Code sidecar (Max subscription), never the API key.
  if (!process.env.CLAUDE_SIDECAR_URL || !process.env.CLAUDE_SIDECAR_TOKEN || !transcript.trim()) return null;
  try {
    const out = await runSidecarPrompt({
      runId: `lsa-call-summary-${randomUUID()}`,
      skillName: "lsa-call-summary",
      prompt: buildCallSummaryPrompt(transcript, businessInfo),
    });
    return parseCallSummary(out);
  } catch {
    return null;
  }
}

/**
 * Download + transcribe ONE call recording (Whisper) and store the transcript on
 * the CALL message. Reusable by the hourly sweep and the manual per-call button.
 * Returns the transcript, or null (no recording / empty audio). Throws only on
 * download/transcribe errors — callers decide how to handle.
 *
 * When `opts.driveFolderId` is provided and the call isn't archived yet, the
 * same downloaded buffer is also uploaded to the client's Drive ("LSA Recording"
 * folder) so the operator can play it back in-app. Archiving is best-effort —
 * a Drive failure never blocks transcription.
 */
export async function transcribeCallMessage(
  msg: {
    id: string;
    callRecordingUrl: string | null;
    callRecordingDriveFileId?: string | null;
  },
  opts: { lsaCustomerId: string; driveFolderId?: string | null }
): Promise<string | null> {
  if (!msg.callRecordingUrl) return null;
  const buf = await downloadRecording(msg.callRecordingUrl, opts.lsaCustomerId);

  // Archive the audio to Drive (best-effort, idempotent) reusing the same buffer.
  if (opts.driveFolderId && !msg.callRecordingDriveFileId) {
    try {
      const fileId = await uploadCallRecording(opts.driveFolderId, msg.id, buf, opts.lsaCustomerId);
      if (fileId) {
        await prisma.lsaMessage.update({
          where: { id: msg.id },
          data: { callRecordingDriveFileId: fileId },
        });
      }
    } catch (err) {
      console.error(
        `[lsa-callintel] archive ${msg.id} to Drive failed:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  const tmp = path.join(os.tmpdir(), `lsa-call-${msg.id}.mp3`);
  await writeFile(tmp, buf);
  let transcript = "";
  try {
    transcript = await transcribeFile(tmp);
  } finally {
    await unlink(tmp).catch(() => {});
  }
  if (!transcript.trim()) return null;
  await prisma.lsaMessage.update({ where: { id: msg.id }, data: { body: transcript } });
  return transcript;
}

/**
 * Archive ONE call recording to the client's Drive without transcribing — used
 * to backfill calls that were transcribed before Drive archiving existed. Fresh
 * download (no buffer to reuse here). Idempotent: returns the existing file id if
 * already archived. Returns the Drive file id, or null when there's no recording
 * or the upload fails.
 */
export async function archiveCallMessage(
  msg: {
    id: string;
    callRecordingUrl: string | null;
    callRecordingDriveFileId?: string | null;
  },
  driveFolderId: string,
  lsaCustomerId: string
): Promise<string | null> {
  if (msg.callRecordingDriveFileId) return msg.callRecordingDriveFileId;
  if (!msg.callRecordingUrl) return null;
  const buf = await downloadRecording(msg.callRecordingUrl, lsaCustomerId);
  const fileId = await uploadCallRecording(driveFolderId, msg.id, buf, lsaCustomerId);
  if (fileId) {
    await prisma.lsaMessage.update({
      where: { id: msg.id },
      data: { callRecordingDriveFileId: fileId },
    });
  }
  return fileId;
}

const ARCHIVE_CAP = 25; // recordings archived per reconcile (bandwidth guard)
const ARCHIVE_MAX_AGE_DAYS = 30; // don't chase likely-expired old recording URLs

/**
 * Save any not-yet-archived call recordings for one client to its Drive ("LSA
 * Recording" folder). Independent of transcription/AI — powers the Reconcile
 * button so calls are playable right after a pull. Idempotent (skips calls that
 * already have a Drive file), best-effort (a per-call failure is logged, not
 * thrown), and bounded by a per-run cap + a 30-day age window so a dead URL
 * can't be retried forever. Returns how many were newly saved.
 */
export async function archivePendingCallsForCustomer(
  lsaCustomerId: string,
  opts?: { limit?: number }
): Promise<{ saved: number }> {
  const since = new Date(Date.now() - ARCHIVE_MAX_AGE_DAYS * 86_400_000);
  const pending = await prisma.lsaMessage.findMany({
    where: {
      source: LsaMessageSource.CALL,
      callRecordingUrl: { not: null },
      callRecordingDriveFileId: null,
      sentAt: { gte: since },
      lead: { lsaCustomerId },
    },
    orderBy: { sentAt: "desc" },
    take: opts?.limit ?? ARCHIVE_CAP,
  });
  if (pending.length === 0) return { saved: 0 };

  const folderId = await resolveLsaRecordingsFolder(lsaCustomerId);
  if (!folderId) return { saved: 0 };

  let saved = 0;
  for (const msg of pending) {
    try {
      const fileId = await archiveCallMessage(msg, folderId, lsaCustomerId);
      if (fileId) saved += 1;
    } catch (err) {
      console.error(
        `[lsa-callintel] archive ${msg.id} failed:`,
        err instanceof Error ? err.message : err
      );
    }
  }
  return { saved };
}

/**
 * For one client: (1) if callTranscription is on, transcribe pending call
 * recordings (free, self-hosted Whisper); (2) if rateCallAnalysis is on,
 * summarize calls that now have a transcript (sidecar `claude -p`). The two steps are
 * INDEPENDENT — transcription works without AI analysis. Rating itself is handled
 * by the auto-rate engine (call-eligible once a transcript exists). Skips calls
 * under 10s; never throws into the loop.
 */
export async function processCallLeadsForCustomer(
  lsaCustomerId: string,
  opts?: { limit?: number }
): Promise<{ transcribed: number; summarized: number }> {
  const cfg = await prisma.lsaAutomationConfig.findUnique({ where: { lsaCustomerId } });
  if (!cfg) return { transcribed: 0, summarized: 0 };
  const limit = opts?.limit ?? CALL_CAP;

  let transcribed = 0;
  if (cfg.callTranscription) {
    const pending = await prisma.lsaMessage.findMany({
      where: {
        source: LsaMessageSource.CALL,
        body: "",
        callRecordingUrl: { not: null },
        callDurationMillis: { gte: MIN_CALL_MS },
        lead: { lsaCustomerId },
      },
      orderBy: { sentAt: "desc" },
      take: limit,
    });
    // Resolve the client's "LSA Recording" Drive folder once for the batch.
    const driveFolderId = pending.length
      ? await resolveLsaRecordingsFolder(lsaCustomerId)
      : null;
    for (const msg of pending) {
      try {
        const t = await transcribeCallMessage(msg, { lsaCustomerId, driveFolderId });
        if (t) transcribed += 1;
      } catch (err) {
        console.error(
          `[lsa-callintel] transcribe ${msg.id} failed:`,
          err instanceof Error ? err.message : err
        );
      }
    }
  }

  let summarized = 0;
  if (cfg.rateCallAnalysis) {
    const leads = await prisma.lsaLead.findMany({
      where: {
        lsaCustomerId,
        leadType: "PHONE_CALL",
        callSummary: null,
        messages: { some: { source: LsaMessageSource.CALL, NOT: { body: "" } } },
      },
      include: {
        messages: {
          where: { source: LsaMessageSource.CALL },
          orderBy: { sentAt: "asc" },
        },
      },
      take: limit,
    });
    for (const lead of leads) {
      try {
        const transcript = lead.messages
          .map((m) => m.body)
          .filter((b) => b.trim().length > 0)
          .join("\n\n");
        if (!transcript) continue;
        const summary = await summarizeCall(transcript, cfg.businessInfo);
        if (summary) {
          await prisma.lsaLead.update({
            where: { id: lead.id },
            data: { callSummary: summary.summary, callCategory: summary.category },
          });
          summarized += 1;
        }
      } catch (err) {
        console.error(
          `[lsa-callintel] summarize lead ${lead.id} failed:`,
          err instanceof Error ? err.message : err
        );
      }
    }
  }

  return { transcribed, summarized };
}
