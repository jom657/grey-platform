// Who may use Websites: our own team, and only while the module is on. Every
// page, action and route asks here, on the server.
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { isModuleEnabled } from "@/lib/platform/modules";

export type WebsiteUser = { userId: string; name: string; role: "ADMIN" | "MANAGER" | "MEMBER" };

/** The one answer for anyone who may not enter, so it gives nothing away. */
export const NOT_FOUND = "Not found.";

/** The signed-in team member, or null. The User row decides, never the session's role. */
export async function websiteUser(): Promise<WebsiteUser | null> {
  // The proxy only 404s paths, so actions have to refuse here while it is off.
  if (!isModuleEnabled("websites")) return null;
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return null;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { name: true, email: true, role: true, isActive: true },
  });
  if (!user?.isActive) return null;
  const { role } = user;
  if (role !== "ADMIN" && role !== "MANAGER" && role !== "MEMBER") return null;
  return { userId, name: user.name || user.email, role };
}
