import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";

// Rejects when the current session user has role=CLIENT. CLIENT users can read
// boards and add comments but never mutate tasks/subtasks/attachments.
// Returns the resolved role on success so callers can branch further.
export async function rejectIfClient(): Promise<
  { ok: true; role: string; userId: string } | { ok: false; error: string }
> {
  const session = await auth();
  if (!session?.user?.id) return { ok: false, error: "Unauthorized" };
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (!user) return { ok: false, error: "Unauthorized" };
  if (user.role === "CLIENT") return { ok: false, error: "Forbidden" };
  return { ok: true, role: user.role, userId: session.user.id };
}
