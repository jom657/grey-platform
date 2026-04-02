import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { linkGroupToProject } from "@/actions/whatsapp";

export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { waGroupId, projectId } = await request.json();
  if (!waGroupId || !projectId)
    return NextResponse.json({ error: "Missing waGroupId or projectId" }, { status: 400 });

  const result = await linkGroupToProject(waGroupId, projectId);
  if (result.error) {
    const status = result.error === "Forbidden" ? 403 : 400;
    return NextResponse.json({ error: result.error }, { status });
  }
  return NextResponse.json({ success: true });
}
