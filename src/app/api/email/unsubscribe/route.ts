import { NextResponse } from "next/server";
import { unsubscribeByToken } from "@/lib/notifications/email-queue";

/**
 * POST /api/email/unsubscribe
 * Unsubscribe a user from email notifications using their token
 */
export async function POST(request: Request) {
  try {
    const { token } = await request.json();

    if (!token) {
      return NextResponse.json(
        { error: "Token is required" },
        { status: 400 }
      );
    }

    const result = await unsubscribeByToken(token);

    if (!result.success) {
      return NextResponse.json(
        { error: result.error || "Failed to unsubscribe" },
        { status: 400 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Failed to unsubscribe:", error);
    return NextResponse.json(
      { error: "Failed to unsubscribe" },
      { status: 500 }
    );
  }
}
