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

  // HMAC verify — Whapi's webhook signing varies by tier:
  //   • Some tiers send X-Whapi-Signature with HMAC-SHA256 of the body
  //   • Other tiers (and the dashboard's "Check webhook" tool) don't sign at all
  // Strategy: if a signature header is present AND we have the secret env
  // var configured, we ENFORCE the HMAC check. Otherwise we accept the
  // webhook with a warning log. The URL itself is treated as the shared
  // secret in the no-signature case — keep it out of version control and
  // public docs.
  const secret = process.env.WHAPI_WEBHOOK_SECRET;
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
  console.log("[whapi-webhook] signature header lookup:", {
    usedHeader,
    present: !!given,
    secretConfigured: !!secret,
  });

  if (given && secret) {
    // Enforce HMAC when both signature header and secret env var are present
    const expected = createHmac("sha256", secret).update(raw).digest("hex");
    let isValid = false;
    let encoding: "hex" | "base64" | "none" = "none";
    try {
      const a = Buffer.from(given, "hex");
      const b = Buffer.from(expected, "hex");
      isValid = a.length === b.length && timingSafeEqual(a, b);
      if (isValid) encoding = "hex";
    } catch {
      /* try base64 next */
    }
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
  } else if (given && !secret) {
    console.warn(
      "[whapi-webhook] signature header sent but WHAPI_WEBHOOK_SECRET not configured — accepting unverified"
    );
  } else if (!given) {
    console.warn(
      "[whapi-webhook] no signature header — accepting unverified (Whapi tier without HMAC signing)"
    );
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
