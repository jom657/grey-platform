"use client";

import { createContext, useContext } from "react";
import type { Catalog } from "@/lib/onboarding/catalog";

// Makes the DB-loaded onboarding Catalog available to client components (service
// pickers, the onboarding wizard, plan/forms views) without threading it through
// every parent. The dashboard layout loads it once (per-request cached) and
// provides it here; client components read it via useCatalog().
const CatalogContext = createContext<Catalog | null>(null);

export function CatalogProvider({
  catalog,
  children,
}: {
  catalog: Catalog;
  children: React.ReactNode;
}) {
  return <CatalogContext.Provider value={catalog}>{children}</CatalogContext.Provider>;
}

export function useCatalog(): Catalog {
  const catalog = useContext(CatalogContext);
  if (!catalog) {
    throw new Error("useCatalog must be used within a CatalogProvider");
  }
  return catalog;
}
