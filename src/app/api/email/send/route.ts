import { NextResponse } from "next/server";
import { cronAllowed } from "@/lib/platform/cron-auth";
import { processEmailQueue } from "@/lib/notifications/email-queue";

/**
 * POST /api/email/send
 * Process pending emails in the queue
 * This endpoint should be called by a cron job
 */
export async function POST(request: Request) {
  try {
    if (!cronAllowed(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const result = await processEmailQueue();

    return NextResponse.json({
      ok: true,
      processed: result.processed,
      successCount: result.success,
      failedCount: result.failed,
    });
  } catch (error) {
    console.error("Failed to process email queue:", error);
    return NextResponse.json(
      { error: "Failed to process email queue" },
      { status: 500 }
    );
  }
}

// Also support GET for easier testing
export async function GET(request: Request) {
  return POST(request);
}
