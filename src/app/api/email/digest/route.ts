import { NextResponse } from "next/server";
import { cronAllowed } from "@/lib/platform/cron-auth";
import { sendDailyDigests, sendWeeklyDigests } from "@/lib/notifications/email-queue";

async function handleDigest(request: Request) {
  try {
    if (!cronAllowed(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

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
