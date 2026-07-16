import { NextResponse } from "next/server";
import { validateApiKeyDetails, unauthorizedResponse } from "@/lib/api-auth";
import { listClientsWithWhatsapp } from "@/lib/whatsapp/agent-send";

export async function GET(req: Request): Promise<Response> {
  const apiKey = await validateApiKeyDetails(req);
  if (!apiKey) return unauthorizedResponse();
  const clients = await listClientsWithWhatsapp();
  return NextResponse.json({ ok: true, clients });
}
