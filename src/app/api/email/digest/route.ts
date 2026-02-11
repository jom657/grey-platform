import { NextResponse } from "next/server";
import { sendDailyDigests, sendWeeklyDigests } from "@/actions/email";

/**
 * POST /api/email/digest
 * Send digest emails (daily or weekly)
 * This endpoint should be called by a cron job
 *
 * Query params:
 * - type: "daily" | "weekly" (default: "daily")
 */
export async function POST(request: Request) {
  try {
    // Verify Vercel cron or custom secret
    const cronSecret = process.env.CRON_SECRET;
    const authHeader = request.headers.get("authorization");

    // In production, require authentication
    if (process.env.NODE_ENV === "production") {
      if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      }
    }

    const { searchParams } = new URL(request.url);
    const type = searchParams.get("type") || "daily";

    let result;
    if (type === "weekly") {
      result = await sendWeeklyDigests();
    } else {
      result = await sendDailyDigests();
    }

    return NextResponse.json({
      success: true,
      type,
      ...result,
    });
  } catch (error) {
    console.error("Failed to send digest emails:", error);
    return NextResponse.json(
      { error: "Failed to send digest emails" },
      { status: 500 }
    );
  }
}

// Also support GET for easier testing
export async function GET(request: Request) {
  return POST(request);
}
