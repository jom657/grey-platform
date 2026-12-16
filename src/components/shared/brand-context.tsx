"use client";

import { createContext, useContext } from "react";

/** The platform identity for client components. Filled from the server
 *  (`getPlatformBrand()` in src/lib/platform/brand.ts) by the root layout. */
export interface ClientBrand {
  name: string;
  logoLightUrl: string | null;
  logoDarkUrl: string | null;
  /** The platform's own full logo (`getPlatformLockup()`). Only platform pages set it, never an agency or client one. */
  lockup?: { light: string; dark: string; mark: string } | null;
  /** The name a screen signs with: the client's agency in the client portal, the platform name for the team. */
  houseName: string;
}

const BrandContext = createContext<ClientBrand>({ name: "Client Portal", logoLightUrl: null, logoDarkUrl: null, houseName: "" });

export function BrandProvider({ brand, children }: { brand: ClientBrand; children: React.ReactNode }) {
  return <BrandContext.Provider value={brand}>{children}</BrandContext.Provider>;
}

export function usePlatformBrand(): ClientBrand {
  return useContext(BrandContext);
}
