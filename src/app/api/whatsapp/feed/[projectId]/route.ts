import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { subscribeFeed, unsubscribeFeed } from "@/lib/whatsapp/broadcaster";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { projectId } = await params;

  const stream = new ReadableStream({
    start(controller) {
      subscribeFeed(projectId, controller);
      // Send a heartbeat comment to keep the connection alive
      const hb = new TextEncoder().encode(": heartbeat\n\n");
      controller.enqueue(hb);
    },
    cancel(controller) {
      unsubscribeFeed(projectId, controller);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
