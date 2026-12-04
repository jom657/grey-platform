import Link from "next/link";
import { BrandLogo } from "@/components/shared/brand-logo";
import { Sparkles, Zap, Brain, BookOpen, Layers, Bell } from "lucide-react";
import { getPlatformBrand } from "@/lib/platform/brand";
import { isClientSurface } from "@/lib/platform/client-surface";

const FEATURES = [
  { icon: Layers,    label: "Kanban boards" },
  { icon: Brain,     label: "AI Agents per client" },
  { icon: BookOpen,  label: "Knowledge base & RAG" },
  { icon: Sparkles,  label: "Auto-extracted memory" },
  { icon: Zap,       label: "Real-time WhatsApp sync" },
  { icon: Bell,      label: "Smart notifications" },
];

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
    <div className="relative flex min-h-screen overflow-hidden bg-background">
      {/* ───────────────────────────────────────────────────────────────── */}
      {/* LEFT PANEL — luminous navy hero                                   */}
      {/* ───────────────────────────────────────────────────────────────── */}
      <aside className="relative hidden lg:flex lg:w-[55%] xl:w-[52%] dark">
        {/* Deep navy canvas — bg-sidebar reads as the navy panel */}
        <div className="absolute inset-0 bg-sidebar" />

        {/* Luminous glow at top-left, anchored to the logo position */}
        <div
          className="pointer-events-none absolute -top-32 -left-24 h-[560px] w-[560px] rounded-full blur-3xl"
          style={{
            background:
              "radial-gradient(circle, oklch(0.78 0.18 230 / 0.32) 0%, oklch(0.62 0.18 235 / 0.10) 45%, transparent 75%)",
          }}
        />
        {/* Secondary glow, deep right — gives diagonal energy */}
        <div
          className="pointer-events-none absolute bottom-[-180px] right-[-120px] h-[520px] w-[520px] rounded-full blur-3xl opacity-70"
          style={{
            background:
              "radial-gradient(circle, oklch(0.74 0.16 240 / 0.20) 0%, transparent 70%)",
          }}
        />

        {/* Dot grid */}
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.22]"
          style={{
            backgroundImage:
              "radial-gradient(oklch(0.95 0.012 230 / 0.28) 1px, transparent 1px)",
            backgroundSize: "32px 32px",
            maskImage:
              "radial-gradient(ellipse 90% 70% at 50% 50%, #000 35%, transparent 80%)",
          }}
        />

        {/* Hairline edge between panels */}
        <div className="pointer-events-none absolute inset-y-0 right-0 w-px bg-gradient-to-b from-transparent via-border/40 to-transparent" />

        {/* Content */}
        <div className="relative z-10 flex w-full flex-col justify-between p-12 xl:p-16">
          {/* Top — logo */}
          <div className="flex items-center gap-3">
            <BrandLogo variant="full" size="lg" onDark />
          </div>

          {/* Center — hero */}
          <div className="space-y-10">
            {/* Eyebrow */}
            <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 backdrop-blur-sm">
              <Sparkles className="h-3 w-3 text-primary" />
              <span className="text-[11px] font-medium uppercase tracking-[0.16em] text-foreground/70">
                AI-native operating system
              </span>
            </div>

            {/* Headline */}
            <h1 className="text-[44px] xl:text-[52px] font-semibold leading-[1.05] tracking-tight text-foreground">
              Run every client like
              <br />
              <span
                className="text-brand-gradient"
                style={{
                  fontFamily: "var(--font-serif)",
                  fontStyle: "italic",
                  fontWeight: 400,
                  letterSpacing: "-0.02em",
                }}
              >
                it&apos;s your only one.
              </span>
            </h1>

            <p className="max-w-md text-[15px] leading-[1.65] text-foreground/55">
              {brandName} unifies project management, client knowledge, AI agents,
              and team chat — so nothing slips between the cracks.
            </p>

            {/* Feature chips — luminous pills */}
            <div className="grid grid-cols-2 gap-2.5 max-w-md">
              {FEATURES.map(({ icon: Icon, label }) => (
                <div
                  key={label}
                  className="group flex items-center gap-2.5 rounded-xl border border-white/[0.06] bg-white/[0.025] px-3 py-2.5 transition-all hover:border-primary/30 hover:bg-primary/[0.06]"
                >
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/12 ring-1 ring-inset ring-primary/20">
                    <Icon className="h-3.5 w-3.5 text-primary" strokeWidth={2} />
                  </div>
                  <span className="text-[12.5px] font-medium text-foreground/80 truncate">
                    {label}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Bottom — quote / footer */}
          <div className="space-y-3">
            <div className="h-px bg-gradient-to-r from-border/40 via-border/20 to-transparent" />
            <p
              className="text-[15px] leading-[1.5] text-foreground/65 max-w-md"
              style={{ fontFamily: "var(--font-serif)", fontStyle: "italic", fontWeight: 400 }}
            >
              &ldquo;The OS we always wanted.&rdquo;
            </p>
            <p className="text-[11px] uppercase tracking-[0.14em] text-foreground/40">
              &copy; {new Date().getFullYear()} {brandName}
            </p>
          </div>
        </div>
      </aside>

      {/* ───────────────────────────────────────────────────────────────── */}
      {/* RIGHT PANEL — form                                                */}
      {/* ───────────────────────────────────────────────────────────────── */}
      <main className="relative flex flex-1 flex-col items-center justify-center px-6 py-10 sm:px-10">
        {/* Soft center glow for the form */}
        <div
          className="pointer-events-none absolute left-1/2 top-1/2 h-[560px] w-[560px] -translate-x-1/2 -translate-y-1/2 rounded-full blur-3xl opacity-60"
          style={{
            background:
              "radial-gradient(circle, oklch(from var(--primary) l c h / 0.10) 0%, transparent 70%)",
          }}
        />

        {/* Mobile logo */}
        <div className="mb-10 lg:hidden">
          <BrandLogo variant="full" size="lg" />
        </div>

        {/* Form container */}
        <div className="relative w-full max-w-[420px]">{children}</div>

        {/* Legal links: API reviewers (Google, LinkedIn…) check they're reachable from sign-in */}
        <nav className="relative mt-8 flex gap-4 text-[11px] text-muted-foreground">
          <Link href="/privacy" className="hover:text-foreground transition-colors">Privacy Policy</Link>
          <span aria-hidden>·</span>
          <Link href="/terms" className="hover:text-foreground transition-colors">Terms of Service</Link>
        </nav>

        {/* Mobile footer */}
        <p className="mt-10 text-[11px] uppercase tracking-[0.14em] text-muted-foreground lg:hidden">
          &copy; {new Date().getFullYear()} {brandName}
        </p>
      </main>
    </div>
  );
}
