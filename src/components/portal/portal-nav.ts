import { BarChart3, Users } from "lucide-react";

export type PortalNavItem = {
  title: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
};

export function portalNav(): PortalNavItem[] {
  return [
    { title: "Clients", href: "/portal", icon: Users },
    { title: "Analytics", href: "/portal/analytics", icon: BarChart3 },
  ];
}

/** Active by path. Client pages and Add from Google belong to Clients. */
export function isPortalNavActive(href: string, pathname: string): boolean {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (href === "/portal") {
    return path === "/portal" || path.startsWith("/portal/clients") || path.startsWith("/portal/add-clients");
  }
  return path === href || path.startsWith(`${href}/`);
}
