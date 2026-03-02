import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { Navbar } from "@/components/shared/navbar";
import { Sidebar } from "@/components/shared/sidebar";
import { NotificationInitializer } from "@/components/notifications/notification-initializer";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();

  if (!session?.user) {
    redirect("/login");
  }

  const userId = session.user.id;

  const [currentUser, rawProjects] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { role: true },
    }),
    prisma.project.findMany({
      where: {
        OR: [
          { ownerId: userId },
          { members: { some: { id: userId } } },
        ],
      },
      select: {
        id: true,
        name: true,
      },
      orderBy: {
        updatedAt: "desc",
      },
      take: 5,
    }),
  ]);

  // Fetch per-project unread chat counts for the sidebar
  const cursors = await prisma.projectMessageReadCursor.findMany({
    where: { userId },
  });
  const cursorMap = new Map(cursors.map((c) => [c.projectId, c.lastReadAt]));

  const projects = await Promise.all(
    rawProjects.map(async (p) => {
      const lastRead = cursorMap.get(p.id);
      const chatUnread = await prisma.projectMessage.count({
        where: {
          projectId: p.id,
          authorId: { not: userId },
          createdAt: lastRead ? { gt: lastRead } : undefined,
        },
      });
      return { ...p, chatUnread };
    })
  );

  return (
    <div className="flex h-screen flex-col overflow-hidden">
      <NotificationInitializer />
      <Navbar />
      <div className="flex flex-1 overflow-hidden">
        <Sidebar projects={projects} userRole={currentUser?.role} />
        <main className="flex-1 overflow-auto">{children}</main>
      </div>
    </div>
  );
}
