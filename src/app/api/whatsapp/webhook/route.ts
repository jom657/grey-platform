import { NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "crypto";
import { handleWhapiEvent } from "@/lib/whatsapp/whapi-webhook-handler";

const SIG_HEADER = "x-whapi-signature";

export async function POST(req: Request): Promise<Response> {
  // Log every inbound webhook attempt up front for triage
  const allHeaders: Record<string, string> = {};
  req.headers.forEach((v, k) => {
    allHeaders[k] = v;
  });
  console.log("[whapi-webhook] HIT", {
    headers: allHeaders,
    providerEnv: process.env.WHATSAPP_PROVIDER ?? "(unset)",
    hasSecret: !!process.env.WHAPI_WEBHOOK_SECRET,
  });

  const secret = process.env.WHAPI_WEBHOOK_SECRET;
  if (!secret) {
    console.warn("[whapi-webhook] 503: WHAPI_WEBHOOK_SECRET missing");
    return NextResponse.json(
      { error: "WHAPI_WEBHOOK_SECRET is not configured on the server." },
      { status: 503 }
    );
  }

  const provider = (process.env.WHATSAPP_PROVIDER ?? "baileys").toLowerCase();
  if (provider !== "whapi") {
    console.warn(
      `[whapi-webhook] 410: WHATSAPP_PROVIDER=${provider} (need 'whapi')`
    );
    return NextResponse.json(
      {
        error:
          "Whapi webhook receiver is disabled while WHATSAPP_PROVIDER != 'whapi'.",
      },
      { status: 410 }
    );
  }

  const raw = await req.text();
  console.log("[whapi-webhook] RAW BODY:", raw.slice(0, 2000));

  // HMAC verify — try multiple known header names since Whapi's docs
  // can vary across channel versions.
  const candidateHeaders = [
    "x-whapi-signature",
    "x-hub-signature-256",
    "x-signature",
    "signature",
  ];
  let given: string | null = null;
  let usedHeader: string | null = null;
  for (const h of candidateHeaders) {
    const v = req.headers.get(h);
    if (v) {
      given = v.startsWith("sha256=") ? v.slice(7) : v;
      usedHeader = h;
      break;
    }
  }
  console.log("[whapi-webhook] signature header lookup:", { usedHeader, present: !!given });

  if (!given) {
    console.warn("[whapi-webhook] 401: no signature header found in", candidateHeaders);
    return NextResponse.json({ error: "missing signature" }, { status: 401 });
  }
  const expected = createHmac("sha256", secret).update(raw).digest("hex");
  let isValid = false;
  let encoding: "hex" | "base64" | "none" = "none";
  // Try hex first
  try {
    const a = Buffer.from(given, "hex");
    const b = Buffer.from(expected, "hex");
    isValid = a.length === b.length && timingSafeEqual(a, b);
    if (isValid) encoding = "hex";
  } catch {
    /* try base64 next */
  }
  // Try base64 if hex didn't match
  if (!isValid) {
    try {
      const expectedB64 = createHmac("sha256", secret).update(raw).digest("base64");
      const a = Buffer.from(given, "base64");
      const b = Buffer.from(expectedB64, "base64");
      isValid = a.length === b.length && timingSafeEqual(a, b);
      if (isValid) encoding = "base64";
    } catch {
      /* fall through */
    }
  }
  console.log("[whapi-webhook] signature verify:", { isValid, encoding });

  if (!isValid) {
    console.warn("[whapi-webhook] 401: signature mismatch", {
      givenHead: given.slice(0, 16),
      expectedHexHead: expected.slice(0, 16),
    });
    return NextResponse.json({ error: "invalid signature" }, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    console.warn("[whapi-webhook] 400: invalid JSON");
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  console.log("[whapi-webhook] DISPATCH event:", JSON.stringify(payload).slice(0, 2000));

  try {
    await handleWhapiEvent(payload as Parameters<typeof handleWhapiEvent>[0]);
  } catch (err) {
    // Swallow downstream errors so Whapi doesn't infinite-retry poison
    // payloads. Genuine outages surface through separate monitoring.
    console.error("[whapi-webhook] handler error:", err);
  }

  return NextResponse.json({ ok: true });
}
