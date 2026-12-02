import { NextResponse } from "next/server";

// The house-number webhook is gone (Task B0). Every WhatsApp number, Magnet's
// included, is an agency connection whose events arrive at
// /api/whatsapp/webhook/agency/<connectionId>?t=<token> (shown on the agency's
// page). 410 tells Whapi this URL is retired; nothing is read from the body.
export async function POST(): Promise<Response> {
  return NextResponse.json(
    { error: "Retired: use the agency webhook URL shown under Settings → Agencies" },
    { status: 410 },
  );
}
