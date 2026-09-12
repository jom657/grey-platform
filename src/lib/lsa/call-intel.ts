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
 * For one client, download + transcribe pending call recordings (Whisper), store
 * the transcript on the CALL message, and summarize the lead. Gated by
 * rateCallAnalysis; skips calls under 10s. Never throws into the loop.
 * Rating is handled separately by the auto-rate engine (call-eligible when a
 * transcript exists).
 */
export async function processCallLeadsForCustomer(
  lsaCustomerId: string,
  opts?: { limit?: number }
): Promise<{ transcribed: number }> {
  const cfg = await prisma.lsaAutomationConfig.findUnique({ where: { lsaCustomerId } });
  if (!cfg || !cfg.rateCallAnalysis) return { transcribed: 0 };

  const pending = await prisma.lsaMessage.findMany({
    where: {
      source: LsaMessageSource.CALL,
      body: "",
      callRecordingUrl: { not: null },
      callDurationMillis: { gte: MIN_CALL_MS },
      lead: { lsaCustomerId },
    },
    orderBy: { sentAt: "desc" },
    take: opts?.limit ?? CALL_CAP,
  });

  let transcribed = 0;
  for (const msg of pending) {
    try {
      if (!msg.callRecordingUrl) continue;
      const buf = await downloadRecording(msg.callRecordingUrl);
      const tmp = path.join(os.tmpdir(), `lsa-call-${msg.id}.mp3`);
      await writeFile(tmp, buf);
      let transcript = "";
      try {
        transcript = await transcribeFile(tmp);
      } finally {
        await unlink(tmp).catch(() => {});
      }
      if (!transcript.trim()) continue;

      await prisma.lsaMessage.update({
        where: { id: msg.id },
        data: { body: transcript },
      });
      transcribed += 1;

      const summary = await summarizeCall(transcript, cfg.businessInfo);
      if (summary) {
        await prisma.lsaLead.update({
          where: { id: msg.leadId },
          data: { callSummary: summary.summary, callCategory: summary.category },
        });
      }
    } catch (err) {
      console.error(
        `[lsa-callintel] message ${msg.id} failed:`,
        err instanceof Error ? err.message : err
      );
    }
  }
  return { transcribed };
}
