import { NextResponse } from "next/server";
import { sendDailyDigests, sendWeeklyDigests } from "@/actions/email";

async function handleDigest(request: Request) {
  try {
    const cronSecret = process.env.CRON_SECRET;
    const authHeader = request.headers.get("authorization");
    const isVercelCron = request.headers.get("x-vercel-cron") === "1";

    // In production, require authentication via CRON_SECRET or Vercel cron header
    if (process.env.NODE_ENV === "production") {
      const validSecret = cronSecret && authHeader === `Bearer ${cronSecret}`;
      if (!validSecret && !isVercelCron) {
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

export async function GET(request: Request) {
  return handleDigest(request);
}

export async function POST(request: Request) {
  return handleDigest(request);
}
