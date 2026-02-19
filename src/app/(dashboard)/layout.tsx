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

  const [currentUser, projects] = await Promise.all([
    prisma.user.findUnique({
      where: { id: session.user.id },
      select: { role: true },
    }),
    prisma.project.findMany({
      where: {
        OR: [
          { ownerId: session.user.id },
          { members: { some: { id: session.user.id } } },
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
