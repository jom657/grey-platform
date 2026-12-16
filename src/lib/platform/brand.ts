// Who the app says it is (spec §6.3).
// - Platform team screens and anything not tied to one agency: the platform's
//   neutral identity from env (PLATFORM_NAME, ...), never Magnet.
// - Anything an agency or an agency's client sees: that agency's brand.
// - Magnet's own (HOUSE) clients keep seeing Magnet: houseBrandName().
// This file is the only place Magnet's name may appear as a string
// (enforced by __tests__/no-magnet-strings.test.ts).

export interface PlatformBrand {
  name: string;
  url: string;
  logoLightUrl: string | null;
  logoDarkUrl: string | null;
  supportEmail: string | null;
}

/** The platform's built-in logo files (public/): full logo for light and dark surfaces, and the square icon. */
export interface PlatformLockup {
  light: string;
  dark: string;
  mark: string;
}

const PLATFORM_LOCKUP: PlatformLockup = {
  light: "/platform-logo-on-light.svg",
  dark: "/platform-logo-on-dark.svg",
  mark: "/favicon.svg",
};

const NEUTRAL_NAME = "Client Portal";

function env(key: string): string | null {
  const v = process.env[key]?.trim();
  return v ? v : null;
}

export function getPlatformBrand(): PlatformBrand {
  return {
    name: env("PLATFORM_NAME") ?? NEUTRAL_NAME,
    url: env("PLATFORM_URL") ?? env("NEXT_PUBLIC_APP_URL") ?? "",
    logoLightUrl: env("PLATFORM_LOGO_LIGHT_URL"),
    logoDarkUrl: env("PLATFORM_LOGO_DARK_URL"),
    supportEmail: env("PLATFORM_SUPPORT_EMAIL"),
  };
}

/**
 * The built-in logo, for the platform's own pages only. Kept apart from PlatformBrand on purpose:
 * brandForAgency and client email fall back to PlatformBrand, and must never pick up this logo.
 * PLATFORM_LOGO_*_URL, when set, replaces it (null here).
 */
export function getPlatformLockup(): PlatformLockup | null {
  return env("PLATFORM_LOGO_LIGHT_URL") || env("PLATFORM_LOGO_DARK_URL") ? null : PLATFORM_LOCKUP;
}

export function brandForAgency(
  agency: { brandName: string; logoUrl: string | null } | null
): { name: string; logoUrl: string | null } {
  const platform = getPlatformBrand();
  if (!agency) return { name: platform.name, logoUrl: platform.logoLightUrl };
  return { name: agency.brandName?.trim() || platform.name, logoUrl: agency.logoUrl };
}

/** The HOUSE agency's name: what Magnet's own clients see, and the sender name on their email. */
export function houseBrandName(): string {
  return env("HOUSE_SENDER_NAME") ?? "Magnet Marketing";
}
