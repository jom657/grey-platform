import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { Sidebar } from "@/components/shared/sidebar";
import { MobileNavTrigger } from "@/components/shared/mobile-nav-trigger";
import { NotificationInitializer } from "@/components/notifications/notification-initializer";
import { TaskSelectionBar } from "@/components/board/task-selection-bar";
import { ClientTourProvider } from "@/components/tour/ClientTourProvider";
import { CatalogProvider } from "@/components/onboarding/catalog-context";
import { scopeIsWhiteLabel, scopedFeatures } from "@/lib/agencies/features";
import { getAgencyScope } from "@/lib/agencies/scope";
import { loadSwitcherAgencies } from "@/lib/agencies/switcher-list";
import { loadCatalog } from "@/lib/onboarding/load-catalog";
import { BrandProvider } from "@/components/shared/brand-context";
import { getPlatformBrand, getPlatformLockup } from "@/lib/platform/brand";
import { AgencyWorkspaceBanner } from "@/components/shared/AgencyWorkspaceBanner";
import { ModulesProvider } from "@/components/shared/modules-context";
import { enabledModuleKeys } from "@/lib/platform/modules";
import { clientPortalBrand } from "@/lib/platform/agency-brand";

function pickBrand(b: { name: string; logoLightUrl: string | null; logoDarkUrl: string | null }) {
  return { name: b.name, logoLightUrl: b.logoLightUrl, logoDarkUrl: b.logoDarkUrl };
}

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

  // CLIENT users: load their linked projects so the sidebar can list them
  // directly as nav items (replacing the generic /projects entry).
  const clientProjects =
    currentUser?.role === "CLIENT"
      ? await prisma.project.findMany({
          where: { clientUsers: { some: { id: session.user.id } } },
          select: { id: true, name: true },
          orderBy: { name: "asc" },
        })
      : [];

  // The agency switcher, for the team only.
  const isTeam = !!currentUser && currentUser.role !== "CLIENT";
  const [agencies, agencyScope] = isTeam
    ? await Promise.all([
        loadSwitcherAgencies(),
        getAgencyScope(),
      ])
    : [[], null];
  const [enabledFeatures, whiteLabelView] = await Promise.all([
    scopedFeatures(agencyScope),
    scopeIsWhiteLabel(agencyScope),
  ]);

  // The client portal (CLIENT role) shows its agency's brand, sidebar included
  // (E2): the agency of the client's oldest portal project. The team keeps the
  // platform brand.
  // A CLIENT with no project yet gets the neutral platform name, never the
  // house name (E2 review). The team sees the platform name too: no team
  // screen says "Magnet" (operator console final review I4, the Templates
  // email preview and the project Muse card read houseName).
  const isClientUser = currentUser?.role === "CLIENT";
  const agencyBrand = isClientUser ? await clientPortalBrand(session.user.id) : null;
  const platform = pickBrand(getPlatformBrand());
  const brand = agencyBrand
    ? { name: agencyBrand.name, logoLightUrl: agencyBrand.logoUrl, logoDarkUrl: agencyBrand.logoUrl, houseName: agencyBrand.name }
    : { ...platform, lockup: isClientUser ? null : getPlatformLockup(), houseName: platform.name };

  // Loaded once (per-request cached) so every client component under the
  // dashboard can read the DB onboarding catalog via useCatalog().
  const catalog = await loadCatalog();

  return (
    <BrandProvider brand={brand}>
      <ModulesProvider enabled={enabledModuleKeys()}>
      {/* Scoped scroll lockdown — only applies while a dashboard route is
          mounted, so landing/auth pages keep their natural body scroll. */}
      <style>{`html, body { height: 100%; overflow: hidden; }`}</style>
      <div className="dashboard-shell flex h-screen overflow-hidden">
        <NotificationInitializer />
        {currentUser?.role === "CLIENT" && <ClientTourProvider />}
        {/* Sidebar runs full viewport height — its own header (brand +
            collapse button) sits flush with the top of the screen, matching
            the SEO Command Dashboard reference. */}
        <Sidebar
          userRole={currentUser?.role}
          clientProjects={clientProjects}
          agencies={agencies}
          agencyScope={agencyScope}
          enabledFeatures={enabledFeatures}
          whiteLabelView={whiteLabelView}
        />
        <div className="flex flex-1 flex-col overflow-hidden">
          {/* The top navbar has been retired — its utility cluster + user
              menu now live at the bottom of the sidebar (see SidebarFooter).
              That reclaims ~56px of vertical space across every page.
              Mobile users still need a way to open the sidebar drawer;
              MobileNavTrigger is a floating hamburger that appears only
              below the md breakpoint. */}
          <MobileNavTrigger />
          {/* The `app-canvas` class is the app's dark-mode theme — paints
              the SEO Command Dashboard atmosphere (radial glows + grid
              texture, fixed to viewport) and redefines design tokens so
              every Tailwind utility (bg-card, border-border, etc.) inherits
              the lifted-glass palette. Light mode is unaffected. See
              docs/ui-patterns.md "App canvas theme" for the full reference. */}
          <main className="app-canvas flex-1 overflow-auto">
            {/* Team only, while one agency is chosen in the switcher. */}
            {isTeam && agencyScope && (
              <AgencyWorkspaceBanner agency={agencies.find((a) => a.id === agencyScope) ?? null} />
            )}
            {/* Team: the platform brand (house name only here, never in the root
                layout). Client portal: its agency's brand. */}
            <CatalogProvider catalog={catalog}>{children}</CatalogProvider>
          </main>
        </div>
        {/* Bulk task action bar — appears bottom-center when 1+ tasks
            are selected on any board. Gated to admin/manager because
            the only bulk action it surfaces (move to project) is
            already admin/manager-only on the server side. */}
        {(currentUser?.role === "ADMIN" || currentUser?.role === "MANAGER") && (
          <TaskSelectionBar />
        )}
      </div>
      </ModulesProvider>
    </BrandProvider>
  );
}
