import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { unlinkGroupFromProject } from "@/actions/whatsapp";

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { projectId } = await params;
  const result = await unlinkGroupFromProject(projectId);
  if (result.error) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json({ success: true });
}
