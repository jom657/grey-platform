import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getAvailableGroups } from "@/actions/whatsapp";

export async function GET() {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const result = await getAvailableGroups();
  if ("error" in result) {
    const status = result.error === "Forbidden" ? 403 : 400;
    return NextResponse.json({ error: result.error }, { status });
  }
  return NextResponse.json(result);
}
