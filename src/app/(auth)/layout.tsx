import Link from "next/link";
import { AuthStage } from "@/components/auth/AuthStage";
import { getPlatformBrand } from "@/lib/platform/brand";
import { isClientSurface } from "@/lib/platform/client-surface";
import "./auth.css";

export default async function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // The client sign-in (/client-login) is a client surface: no platform panel, name, logo or red.
  if (await isClientSurface()) {
    return (
      <main className="client-surface flex min-h-screen items-center justify-center bg-background px-6 py-10">
        <div className="w-full max-w-[420px]">{children}</div>
      </main>
    );
  }
  const brandName = getPlatformBrand().name;
  return (
    // Its own scroll box: globals.css locks html/body overflow, and a phone
    // with the keyboard open needs to scroll the form.
    <div className="flex h-dvh flex-col overflow-y-auto bg-background selection:bg-primary/20 lg:flex-row">
      <AuthStage />

      <main className="flex flex-1 flex-col px-6 pb-8 pt-10 sm:px-10 lg:min-h-screen lg:px-16 lg:pt-8">
        <div className="mx-auto flex w-full max-w-[400px] flex-1 flex-col justify-center">
          {children}
        </div>

        {/* Legal links: API reviewers (Google, LinkedIn…) check they're reachable from sign-in */}
        <footer className="mx-auto mt-12 flex w-full max-w-[400px] flex-wrap items-center gap-x-5 gap-y-2 text-[13px] text-muted-foreground">
          <Link href="/privacy" className="underline-offset-4 transition-colors hover:text-foreground hover:underline">
            Privacy Policy
          </Link>
          <Link href="/terms" className="underline-offset-4 transition-colors hover:text-foreground hover:underline">
            Terms of Service
          </Link>
          <span className="ml-auto">
            &copy; {new Date().getFullYear()} {brandName}
          </span>
        </footer>
      </main>
    </div>
  );
}
