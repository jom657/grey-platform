import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";

/** Agencies are managed by the whole Magnet team (the rest of Settings is admin only).
 *  Also open while one agency is chosen in the switcher: Agencies is a primary menu item and the
 *  switcher is display scope only. */
export default async function AgenciesLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session?.user) redirect("/login");

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (currentUser?.role !== "ADMIN" && currentUser?.role !== "MANAGER" && currentUser?.role !== "MEMBER") {
    redirect("/dashboard");
  }

  return <>{children}</>;
}
