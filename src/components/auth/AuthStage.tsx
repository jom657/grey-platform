import Link from "next/link";
import { getPlatformBrand } from "@/lib/platform/brand";
import { AuthShowcase } from "./AuthShowcase";

/**
 * The black panel of the team sign-in: the platform's logo over a rotating
 * showcase of the client report (AuthShowcase). Styles in
 * src/app/(auth)/auth.css. On a phone it is a short strip with the map grid.
 */
export function AuthStage() {
  const brand = getPlatformBrand();
  const logo = brand.logoDarkUrl ?? brand.logoLightUrl;
  return (
    <aside className="auth-stage flex h-[188px] shrink-0 flex-col lg:h-auto lg:min-h-screen lg:w-[52%]">
      <div className="relative z-10 p-6 sm:px-10 lg:p-14 xl:p-16">
        <Link href="/" className="auth-logo" aria-label={`${brand.name} home`}>
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element -- configured external URL
            <img src={logo} alt="" className="auth-logo-img" />
          ) : (
            <span className="auth-logo-mark" aria-hidden>
              {brand.name.trim().charAt(0).toUpperCase()}
            </span>
          )}
          <span>{brand.name}</span>
        </Link>
      </div>
      <AuthShowcase />
    </aside>
  );
}
