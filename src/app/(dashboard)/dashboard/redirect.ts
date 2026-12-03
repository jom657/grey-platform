import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";

/** The team's landing page is Platform health. CLIENT users stay on the dashboard. */
export async function teamHomeRedirect(): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) return;
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } });
  if (user?.role === "ADMIN" || user?.role === "MANAGER" || user?.role === "MEMBER") redirect("/health");
}
