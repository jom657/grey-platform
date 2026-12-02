import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

// The house number's QR pairing (Baileys) is gone (Task B0): every WhatsApp
// number is an agency's own Whapi connection, connected on its agency page.
export async function GET() {
  return NextResponse.json(
    { error: "WhatsApp numbers are connected per agency under Settings → Agencies" },
    { status: 410 },
  );
}
