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

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });

  return (
    <>
      {/* Scoped scroll lockdown — only applies while a dashboard route is
          mounted, so landing/auth pages keep their natural body scroll. */}
      <style>{`html, body { height: 100%; overflow: hidden; }`}</style>
      <div className="dashboard-shell flex h-screen flex-col overflow-hidden">
        <NotificationInitializer />
        <Navbar />
        <div className="flex flex-1 overflow-hidden">
          <Sidebar userRole={currentUser?.role} />
          <main className="flex-1 overflow-auto">{children}</main>
        </div>
      </div>
    </>
  );
}
