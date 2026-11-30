"use client";

import { createContext, useContext } from "react";

/** The platform identity for client components. Filled from the server
 *  (`getPlatformBrand()` in src/lib/platform/brand.ts) by the root layout. */
export interface ClientBrand {
  name: string;
  logoLightUrl: string | null;
  logoDarkUrl: string | null;
  /** The HOUSE agency's name (houseBrandName()): only for screens Magnet's own clients see. */
  houseName: string;
}

const BrandContext = createContext<ClientBrand>({ name: "Client Portal", logoLightUrl: null, logoDarkUrl: null, houseName: "" });

export function BrandProvider({ brand, children }: { brand: ClientBrand; children: React.ReactNode }) {
  return <BrandContext.Provider value={brand}>{children}</BrandContext.Provider>;
}

export function usePlatformBrand(): ClientBrand {
  return useContext(BrandContext);
}
