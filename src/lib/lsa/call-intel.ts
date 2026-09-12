import Anthropic from "@anthropic-ai/sdk";
import os from "os";
import path from "path";
import { writeFile, unlink } from "fs/promises";
import prisma from "@/lib/prisma";
import { LsaMessageSource } from "@prisma/client";
import { downloadRecording } from "./ads-api";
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
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey || !transcript.trim()) return null;
  try {
    const client = new Anthropic({ apiKey });
    const res = await client.messages.create({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 400,
      messages: [
        { role: "user", content: buildCallSummaryPrompt(transcript, businessInfo) },
      ],
    });
    const text = res.content.find((b) => b.type === "text")?.text ?? "";
    return parseCallSummary(text);
  } catch {
    return null;
  }
}

/**
 * Download + transcribe ONE call recording (Whisper) and store the transcript on
 * the CALL message. Reusable by the hourly sweep and the manual per-call button.
 * Returns the transcript, or null (no recording / empty audio). Throws only on
 * download/transcribe errors — callers decide how to handle.
 */
export async function transcribeCallMessage(msg: {
  id: string;
  callRecordingUrl: string | null;
}): Promise<string | null> {
  if (!msg.callRecordingUrl) return null;
  const buf = await downloadRecording(msg.callRecordingUrl);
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
 * For one client: (1) if callTranscription is on, transcribe pending call
 * recordings (free, self-hosted Whisper); (2) if rateCallAnalysis is on,
 * summarize calls that now have a transcript (Haiku). The two steps are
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
    for (const msg of pending) {
      try {
        const t = await transcribeCallMessage(msg);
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
