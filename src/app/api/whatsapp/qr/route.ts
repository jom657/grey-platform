import { auth } from "@/lib/auth";
import { subscribeQR, unsubscribeQR } from "@/lib/whatsapp/broadcaster";
import { connect } from "@/lib/whatsapp/connection";
import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (user?.role !== "ADMIN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  // Trigger connect (generates QR if not already connected)
  connect().catch((err) => console.error("[WhatsApp] connect() error in QR route:", err));

  const stream = new ReadableStream({
    start(controller) {
      subscribeQR(controller);
    },
    cancel(controller) {
      unsubscribeQR(controller);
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
