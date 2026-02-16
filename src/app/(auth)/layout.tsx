import { BrandLogo } from "@/components/shared/brand-logo";
import { CheckCircle2 } from "lucide-react";

const FEATURES = [
  "Kanban boards with drag & drop",
  "Team collaboration & assignments",
  "Subtasks, comments & file attachments",
  "Priority tracking & due dates",
  "Department-based workflows",
  "Real-time notifications",
];

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-screen">
      {/* Left panel — branding & features */}
      <div className="hidden lg:flex lg:w-1/2 relative overflow-hidden bg-brand-gradient">
        {/* Decorative elements */}
        <div className="absolute inset-0 opacity-10">
          <div className="absolute top-20 -left-20 h-72 w-72 rounded-full bg-white/20 blur-3xl" />
          <div className="absolute bottom-20 right-10 h-96 w-96 rounded-full bg-white/10 blur-3xl" />
          <div className="absolute top-1/2 left-1/3 h-48 w-48 rounded-full bg-white/15 blur-2xl" />
        </div>

        {/* Grid pattern overlay */}
        <div
          className="absolute inset-0 opacity-[0.03]"
          style={{
            backgroundImage:
              "linear-gradient(rgba(255,255,255,.3) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.3) 1px, transparent 1px)",
            backgroundSize: "60px 60px",
          }}
        />

        <div className="relative z-10 flex flex-col justify-between w-full p-12">
          {/* Top — Logo */}
          <div>
            <div className="flex items-center gap-3">
              <div className="text-4xl font-bold text-white tracking-tight">MM</div>
              <div className="flex flex-col leading-none">
                <span className="text-base font-semibold text-white">Task Tracker</span>
                <span className="text-sm text-white/70">Magnet Marketing</span>
              </div>
            </div>
          </div>

          {/* Center — Hero text & features */}
          <div className="space-y-8">
            <div className="space-y-4">
              <h1 className="text-4xl font-bold text-white leading-tight">
                Manage your projects
                <br />
                <span className="text-white/80">with clarity & speed</span>
              </h1>
              <p className="text-lg text-white/60 max-w-md">
                A powerful task management platform designed for teams that move fast.
              </p>
            </div>

            <div className="space-y-3">
              {FEATURES.map((feature) => (
                <div key={feature} className="flex items-center gap-3">
                  <div className="flex h-5 w-5 items-center justify-center rounded-full bg-white/20">
                    <CheckCircle2 className="h-3.5 w-3.5 text-white" />
                  </div>
                  <span className="text-sm text-white/80">{feature}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Bottom — Footer */}
          <p className="text-xs text-white/40">
            &copy; {new Date().getFullYear()} Magnet Marketing. All rights reserved.
          </p>
        </div>
      </div>

      {/* Right panel — form */}
      <div className="flex flex-1 flex-col items-center justify-center bg-background px-6 py-12">
        {/* Mobile logo — shown only on small screens */}
        <div className="mb-8 lg:hidden">
          <BrandLogo variant="full" size="lg" />
        </div>

        <div className="w-full max-w-[420px]">{children}</div>

        <p className="mt-8 text-xs text-muted-foreground lg:hidden">
          &copy; {new Date().getFullYear()} Magnet Marketing
        </p>
      </div>
    </div>
  );
}
