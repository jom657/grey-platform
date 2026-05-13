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
      <div className="dashboard-shell flex h-screen overflow-hidden">
        <NotificationInitializer />
        {/* Sidebar runs full viewport height — its own header (brand +
            collapse button) sits flush with the top of the screen, matching
            the SEO Command Dashboard reference. */}
        <Sidebar userRole={currentUser?.role} />
        <div className="flex flex-1 flex-col overflow-hidden">
          <Navbar />
          {/* The `app-canvas` class is the app's dark-mode theme — paints
              the SEO Command Dashboard atmosphere (radial glows + grid
              texture, fixed to viewport) and redefines design tokens so
              every Tailwind utility (bg-card, border-border, etc.) inherits
              the lifted-glass palette. Light mode is unaffected. See
              docs/ui-patterns.md "App canvas theme" for the full reference. */}
          <main className="app-canvas flex-1 overflow-auto">{children}</main>
        </div>
      </div>
    </>
  );
}
