import { NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "crypto";
import { handleWhapiEvent } from "@/lib/whatsapp/whapi-webhook-handler";

const SIG_HEADER = "x-whapi-signature";

export async function POST(req: Request): Promise<Response> {
  const secret = process.env.WHAPI_WEBHOOK_SECRET;
  if (!secret) {
    return NextResponse.json(
      { error: "WHAPI_WEBHOOK_SECRET is not configured on the server." },
      { status: 503 }
    );
  }

  const provider = (process.env.WHATSAPP_PROVIDER ?? "baileys").toLowerCase();
  if (provider !== "whapi") {
    return NextResponse.json(
      {
        error:
          "Whapi webhook receiver is disabled while WHATSAPP_PROVIDER != 'whapi'.",
      },
      { status: 410 }
    );
  }

  const raw = await req.text();

  // HMAC verify
  const given =
    req.headers.get(SIG_HEADER) ?? req.headers.get(SIG_HEADER.toUpperCase());
  if (!given) {
    return NextResponse.json({ error: "missing signature" }, { status: 401 });
  }
  const expected = createHmac("sha256", secret).update(raw).digest("hex");
  let isValid = false;
  try {
    const a = Buffer.from(given, "hex");
    const b = Buffer.from(expected, "hex");
    isValid = a.length === b.length && timingSafeEqual(a, b);
  } catch {
    isValid = false;
  }
  if (!isValid) {
    return NextResponse.json({ error: "invalid signature" }, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  try {
    await handleWhapiEvent(payload as Parameters<typeof handleWhapiEvent>[0]);
  } catch (err) {
    // Swallow downstream errors so Whapi doesn't infinite-retry poison
    // payloads. Genuine outages surface through separate monitoring.
    console.error("[whapi-webhook] handler error:", err);
  }

  return NextResponse.json({ ok: true });
}
