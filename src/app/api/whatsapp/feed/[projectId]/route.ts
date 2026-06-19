import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { subscribeFeed, unsubscribeFeed } from "@/lib/whatsapp/broadcaster";
import prisma from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { projectId } = await params;

  // Verify user is a project member or admin
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: {
      role: true,
      projects: { where: { id: projectId }, select: { id: true } },
    },
  });
  // CLIENT users must never receive the WhatsApp feed, even if linked to the project.
  if (user?.role === "CLIENT") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const isMember = (user?.projects?.length ?? 0) > 0 || user?.role === "ADMIN";
  if (!isMember) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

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
      "X-Accel-Buffering": "no",
    },
  });
}
