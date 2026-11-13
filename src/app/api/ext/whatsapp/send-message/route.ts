import { NextResponse } from "next/server";
import { validateApiKeyDetails, unauthorizedResponse } from "@/lib/api-auth";
import {
  sendViaAgentKey,
  type AgentSendCode,
} from "@/lib/whatsapp/agent-send";

const CODE_TO_STATUS: Record<AgentSendCode, number> = {
  MISSING_TARGET: 400,
  NOT_FOUND: 400,
  NO_GROUP: 400,
  AMBIGUOUS: 400,
  BAD_BODY: 400,
  WRONG_PROVIDER: 400,
  RATE_LIMIT: 429,
  SEND_FAILED: 502,
  WHITE_LABEL_BLOCKED: 403,
  NOT_WHITE_LABEL: 400,
};

export async function POST(req: Request): Promise<Response> {
  const apiKey = await validateApiKeyDetails(req);
  if (!apiKey) return unauthorizedResponse();

  let body: {
    clientId?: unknown;
    projectId?: unknown;
    body?: unknown;
    mentions?: unknown;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON body" },
      { status: 400 }
    );
  }

  const clientId =
    typeof body.clientId === "string" ? body.clientId : undefined;
  const projectId =
    typeof body.projectId === "string" ? body.projectId : undefined;
  const text = typeof body.body === "string" ? body.body : "";
  const mentions =
    Array.isArray(body.mentions) &&
    body.mentions.every((m) => typeof m === "string")
      ? (body.mentions as string[])
      : undefined;

  const result = await sendViaAgentKey({
    apiKey,
    clientId,
    projectId,
    body: text,
    mentions,
  });

  if (result.ok) return NextResponse.json(result);
  const status = CODE_TO_STATUS[result.code] ?? 500;
  return NextResponse.json(result, { status });
}
