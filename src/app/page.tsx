import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import Link from "next/link";
import Image from "next/image";
import { Button } from "@/components/ui/button";
import { BrandLogo } from "@/components/shared/brand-logo";
import {
  ArrowRight,
  CheckCircle2,
  GripVertical,
  KanbanSquare,
  LayoutTemplate,
  MessageSquare,
  Bell,
  Shield,
  Users,
  Zap,
  Star,
} from "lucide-react";

const FEATURES = [
  {
    icon: KanbanSquare,
    title: "Kanban Boards",
    description:
      "Drag-and-drop cards across columns. Visualize your entire workflow at a glance with real-time updates.",
  },
  {
    icon: Users,
    title: "Team Collaboration",
    description:
      "Assign tasks to team members, manage roles, and keep everyone aligned on priorities and deliverables.",
  },
  {
    icon: LayoutTemplate,
    title: "Project Templates",
    description:
      "Create reusable templates with pre-defined tasks and assignments. Launch projects in seconds.",
  },
  {
    icon: MessageSquare,
    title: "Comments & Mentions",
    description:
      "Discuss tasks in context with threaded comments. @mention teammates to loop them in instantly.",
  },
  {
    icon: Bell,
    title: "Smart Notifications",
    description:
      "Never miss a deadline. Get notified about due dates, assignments, mentions, and project updates.",
  },
  {
    icon: Shield,
    title: "Role-Based Access",
    description:
      "Admins, managers, members, and clients — everyone sees exactly what they need, nothing more.",
  },
];

export default async function Home() {
  const session = await auth();

  if (session?.user) {
    redirect("/dashboard");
  }

  return (
    <div
      className="flex min-h-screen flex-col"
      style={{ background: "#060c1a", color: "#ffffff" }}
    >
      {/* ------------------------------------------------------------------ */}
      {/* NAVBAR                                                              */}
      {/* ------------------------------------------------------------------ */}
      <header
        className="sticky top-0 z-50 backdrop-blur-xl"
        style={{
          background: "rgba(6,12,26,0.82)",
          borderBottom: "1px solid rgba(255,255,255,0.07)",
        }}
      >
        <div className="mx-auto flex h-[72px] max-w-7xl items-center justify-between px-6">
          <BrandLogo variant="full" size="md" onDark />

          <nav className="hidden items-center gap-8 md:flex">
            <a
              href="#features"
              className="text-sm transition-colors hover:text-white"
              style={{ color: "rgba(255,255,255,0.5)" }}
            >
              Features
            </a>
            <a
              href="#workflow"
              className="text-sm transition-colors hover:text-white"
              style={{ color: "rgba(255,255,255,0.5)" }}
            >
              How It Works
            </a>
          </nav>

          <div className="flex items-center gap-3">
            <Link href="/login">
              <Button
                variant="ghost"
                size="sm"
                className="hover:bg-white/10 hover:text-white"
                style={{ color: "rgba(255,255,255,0.65)" }}
              >
                Sign in
              </Button>
            </Link>
            <Link href="/register">
              <Button
                size="sm"
                className="bg-brand-gradient text-white hover:opacity-90 transition-opacity"
                style={{ boxShadow: "0 0 24px rgba(100,90,230,0.45)" }}
              >
                Get Started
                <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
              </Button>
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* ---------------------------------------------------------------- */}
        {/* HERO                                                              */}
        {/* ---------------------------------------------------------------- */}
        <section className="relative overflow-hidden">
          {/* Background atmosphere */}
          <div className="pointer-events-none absolute inset-0">
            {/* Center radial glow */}
            <div
              className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
              style={{
                width: 900,
                height: 900,
                background:
                  "radial-gradient(circle, rgba(79,70,229,0.13) 0%, transparent 65%)",
              }}
            />
            {/* Top-right accent */}
            <div
              className="absolute -right-40 -top-20"
              style={{
                width: 500,
                height: 500,
                background:
                  "radial-gradient(circle, rgba(59,130,246,0.08) 0%, transparent 70%)",
              }}
            />
            {/* Dot grid */}
            <div
              className="absolute inset-0 opacity-[0.28]"
              style={{
                backgroundImage:
                  "radial-gradient(rgba(255,255,255,0.18) 1px, transparent 1px)",
                backgroundSize: "28px 28px",
              }}
            />
          </div>

          <div className="relative mx-auto max-w-7xl px-6 pb-28 pt-20 sm:pt-28 lg:pt-36">
            {/* Badge */}
            <div className="flex justify-center landing-fade-in">
              <div
                className="inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-sm"
                style={{
                  background: "rgba(255,255,255,0.06)",
                  border: "1px solid rgba(255,255,255,0.12)",
                  color: "rgba(255,255,255,0.65)",
                }}
              >
                <Zap className="h-3.5 w-3.5 text-primary" />
                Built for teams that move fast
              </div>
            </div>

            {/* Headline */}
            <h1
              className="landing-fade-in landing-delay-1 mx-auto mt-8 max-w-4xl text-center"
              style={{
                fontFamily: "var(--font-serif, Georgia, serif)",
                fontSize: "clamp(2.8rem, 7.5vw, 5.25rem)",
                fontStyle: "italic",
                lineHeight: 1.08,
                letterSpacing: "-0.025em",
              }}
            >
              Manage projects with{" "}
              <span className="text-brand-gradient">clarity</span>
              <br />
              and <span className="text-brand-gradient">speed</span>
            </h1>

            {/* Subtitle */}
            <p
              className="landing-fade-in landing-delay-2 mx-auto mt-6 max-w-2xl text-center text-lg sm:text-xl"
              style={{ color: "rgba(255,255,255,0.52)", lineHeight: 1.7 }}
            >
              A powerful Kanban-style task tracker with templates, team
              collaboration, subtasks, and smart notifications — everything your
              team needs in one place.
            </p>

            {/* CTA buttons */}
            <div className="landing-fade-in landing-delay-3 mt-10 flex flex-col items-center justify-center gap-4 sm:flex-row">
              <Link href="/register">
                <Button
                  size="lg"
                  className="h-12 bg-brand-gradient px-8 text-base text-white hover:opacity-90 transition-all"
                  style={{
                    boxShadow:
                      "0 0 48px rgba(100,90,230,0.5), 0 8px 24px rgba(0,0,0,0.35)",
                  }}
                >
                  Start for Free
                  <ArrowRight className="ml-2 h-4 w-4" />
                </Button>
              </Link>
              <Link href="#features">
                <Button
                  size="lg"
                  className="h-12 px-8 text-base transition-all hover:bg-white/10"
                  style={{
                    background: "rgba(255,255,255,0.05)",
                    border: "1px solid rgba(255,255,255,0.14)",
                    color: "rgba(255,255,255,0.75)",
                  }}
                >
                  See Features
                </Button>
              </Link>
            </div>

            {/* Stats */}
            <div
              className="landing-fade-in landing-delay-4 mx-auto mt-16 flex max-w-xl items-center justify-center gap-8 sm:gap-16"
            >
              {[
                { value: "10x", label: "Faster project setup" },
                { value: "100%", label: "Team visibility" },
                { value: "0", label: "Tasks falling through cracks" },
              ].map((stat) => (
                <div key={stat.label} className="text-center">
                  <div className="text-3xl font-bold text-brand-gradient sm:text-4xl">
                    {stat.value}
                  </div>
                  <div
                    className="mt-1 text-xs sm:text-sm"
                    style={{ color: "rgba(255,255,255,0.38)" }}
                  >
                    {stat.label}
                  </div>
                </div>
              ))}
            </div>

            {/* Hero visual — Kanban mockup */}
            <div className="landing-fade-in landing-delay-5 relative mx-auto mt-16 max-w-5xl landing-float">
              {/* Glow behind card */}
              <div
                className="absolute -inset-6 rounded-3xl opacity-50 blur-3xl"
                style={{
                  background:
                    "linear-gradient(135deg, rgba(79,70,229,0.25) 0%, rgba(59,130,246,0.18) 100%)",
                }}
              />

              <div
                className="relative rounded-2xl p-4 sm:p-6"
                style={{
                  background: "rgba(255,255,255,0.04)",
                  backdropFilter: "blur(20px)",
                  border: "1px solid rgba(255,255,255,0.10)",
                  boxShadow:
                    "0 32px 80px rgba(0,0,0,0.65), inset 0 1px 0 rgba(255,255,255,0.09)",
                }}
              >
                {/* Mock window chrome */}
                <div
                  className="mb-4 flex items-center justify-between pb-3"
                  style={{ borderBottom: "1px solid rgba(255,255,255,0.07)" }}
                >
                  <div className="flex items-center gap-2">
                    <div className="h-3 w-3 rounded-full bg-red-500/80" />
                    <div className="h-3 w-3 rounded-full bg-yellow-500/80" />
                    <div className="h-3 w-3 rounded-full bg-green-500/80" />
                  </div>
                  <div
                    className="flex items-center gap-2 text-xs"
                    style={{ color: "rgba(255,255,255,0.3)" }}
                  >
                    <div
                      className="relative overflow-hidden rounded"
                      style={{ width: 14, height: 14 }}
                    >
                      <Image
                        src="/logo_final.png"
                        alt=""
                        fill
                        sizes="14px"
                        className="object-cover"
                      />
                    </div>
                    MagnetOS
                  </div>
                  <div className="w-16" />
                </div>

                {/* Mock columns */}
                <div className="grid grid-cols-3 gap-3 sm:gap-4">
                  {/* To Do */}
                  <div className="space-y-2.5">
                    <div
                      className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider"
                      style={{ color: "rgba(255,255,255,0.45)" }}
                    >
                      <div className="h-2 w-2 rounded-full bg-indigo-400" />
                      To Do
                      <span
                        className="ml-auto"
                        style={{ color: "rgba(255,255,255,0.25)" }}
                      >
                        3
                      </span>
                    </div>
                    {[
                      {
                        title: "Design system audit",
                        priority: "HIGH",
                        dot: "bg-orange-500",
                      },
                      {
                        title: "API integration",
                        priority: "URGENT",
                        dot: "bg-red-500",
                      },
                      {
                        title: "User onboarding flow",
                        priority: "MEDIUM",
                        dot: "bg-blue-400",
                      },
                    ].map((task) => (
                      <div
                        key={task.title}
                        className="rounded-xl p-3 transition-transform hover:scale-[1.02]"
                        style={{
                          background: "rgba(255,255,255,0.055)",
                          border: "1px solid rgba(255,255,255,0.08)",
                        }}
                      >
                        <div className="flex items-start gap-2">
                          <GripVertical
                            className="mt-0.5 h-3.5 w-3.5 shrink-0"
                            style={{ color: "rgba(255,255,255,0.2)" }}
                          />
                          <div className="min-w-0 flex-1">
                            <p
                              className="truncate text-xs font-medium sm:text-sm"
                              style={{ color: "rgba(255,255,255,0.85)" }}
                            >
                              {task.title}
                            </p>
                            <div className="mt-1.5 flex items-center gap-1.5">
                              <span
                                className={`inline-block h-1.5 w-1.5 rounded-full ${task.dot}`}
                              />
                              <span
                                className="text-[10px]"
                                style={{ color: "rgba(255,255,255,0.32)" }}
                              >
                                {task.priority}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* In Progress */}
                  <div className="space-y-2.5">
                    <div
                      className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider"
                      style={{ color: "rgba(255,255,255,0.45)" }}
                    >
                      <div className="h-2 w-2 rounded-full bg-amber-400" />
                      In Progress
                      <span
                        className="ml-auto"
                        style={{ color: "rgba(255,255,255,0.25)" }}
                      >
                        2
                      </span>
                    </div>
                    {[
                      {
                        title: "Dashboard redesign",
                        priority: "HIGH",
                        dot: "bg-orange-500",
                        avatar: "JD",
                      },
                      {
                        title: "Email notifications",
                        priority: "MEDIUM",
                        dot: "bg-blue-400",
                        avatar: "SK",
                      },
                    ].map((task) => (
                      <div
                        key={task.title}
                        className="rounded-xl p-3 transition-transform hover:scale-[1.02]"
                        style={{
                          background: "rgba(255,255,255,0.055)",
                          border: "1px solid rgba(255,255,255,0.08)",
                        }}
                      >
                        <div className="flex items-start gap-2">
                          <GripVertical
                            className="mt-0.5 h-3.5 w-3.5 shrink-0"
                            style={{ color: "rgba(255,255,255,0.2)" }}
                          />
                          <div className="min-w-0 flex-1">
                            <p
                              className="truncate text-xs font-medium sm:text-sm"
                              style={{ color: "rgba(255,255,255,0.85)" }}
                            >
                              {task.title}
                            </p>
                            <div className="mt-1.5 flex items-center justify-between">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={`inline-block h-1.5 w-1.5 rounded-full ${task.dot}`}
                                />
                                <span
                                  className="text-[10px]"
                                  style={{ color: "rgba(255,255,255,0.32)" }}
                                >
                                  {task.priority}
                                </span>
                              </div>
                              <div
                                className="flex h-5 w-5 items-center justify-center rounded-full text-[8px] font-bold"
                                style={{
                                  background: "rgba(99,90,220,0.3)",
                                  color: "rgba(255,255,255,0.8)",
                                }}
                              >
                                {task.avatar}
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Done */}
                  <div className="space-y-2.5">
                    <div
                      className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider"
                      style={{ color: "rgba(255,255,255,0.45)" }}
                    >
                      <div className="h-2 w-2 rounded-full bg-emerald-400" />
                      Done
                      <span
                        className="ml-auto"
                        style={{ color: "rgba(255,255,255,0.25)" }}
                      >
                        2
                      </span>
                    </div>
                    {[
                      { title: "Auth system", priority: "URGENT" },
                      { title: "Database schema", priority: "HIGH" },
                    ].map((task) => (
                      <div
                        key={task.title}
                        className="rounded-xl p-3"
                        style={{
                          background: "rgba(255,255,255,0.02)",
                          border: "1px solid rgba(255,255,255,0.05)",
                          opacity: 0.55,
                        }}
                      >
                        <div className="flex items-start gap-2">
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                          <p
                            className="truncate text-xs font-medium line-through sm:text-sm"
                            style={{ color: "rgba(255,255,255,0.5)" }}
                          >
                            {task.title}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ---------------------------------------------------------------- */}
        {/* FEATURES                                                          */}
        {/* ---------------------------------------------------------------- */}
        <section
          id="features"
          className="py-24"
          style={{ borderTop: "1px solid rgba(255,255,255,0.06)" }}
        >
          <div className="mx-auto max-w-7xl px-6">
            <div className="text-center">
              <div
                className="inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-sm"
                style={{
                  background: "rgba(255,255,255,0.05)",
                  border: "1px solid rgba(255,255,255,0.1)",
                  color: "rgba(255,255,255,0.55)",
                }}
              >
                <Star className="h-3.5 w-3.5 text-primary" />
                Everything you need
              </div>
              <h2
                className="mt-5 text-4xl tracking-tight sm:text-5xl"
                style={{ fontFamily: "var(--font-serif, Georgia, serif)" }}
              >
                Built for how teams{" "}
                <span className="text-brand-gradient italic">actually work</span>
              </h2>
              <p
                className="mx-auto mt-4 max-w-2xl"
                style={{ color: "rgba(255,255,255,0.48)", lineHeight: 1.7 }}
              >
                From kanban boards to smart notifications, every feature is
                designed to help your team ship faster with less friction.
              </p>
            </div>

            <div className="mt-16 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map((feature) => (
                <div
                  key={feature.title}
                  className="group relative rounded-2xl p-6 transition-all duration-300 feature-card-dark"
                >
                  <div
                    className="flex h-11 w-11 items-center justify-center rounded-xl transition-all duration-300 group-hover:scale-110"
                    style={{
                      background: "rgba(99,90,220,0.14)",
                      border: "1px solid rgba(99,90,220,0.28)",
                    }}
                  >
                    <feature.icon className="h-5 w-5 text-primary" />
                  </div>
                  <h3 className="mt-4 text-lg font-semibold text-white">
                    {feature.title}
                  </h3>
                  <p
                    className="mt-2 text-sm leading-relaxed"
                    style={{ color: "rgba(255,255,255,0.48)" }}
                  >
                    {feature.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ---------------------------------------------------------------- */}
        {/* HOW IT WORKS                                                      */}
        {/* ---------------------------------------------------------------- */}
        <section
          id="workflow"
          className="py-24"
          style={{ borderTop: "1px solid rgba(255,255,255,0.06)" }}
        >
          <div className="mx-auto max-w-7xl px-6">
            <div className="text-center">
              <h2
                className="text-4xl tracking-tight sm:text-5xl"
                style={{ fontFamily: "var(--font-serif, Georgia, serif)" }}
              >
                Up and running in{" "}
                <span className="text-brand-gradient italic">minutes</span>
              </h2>
              <p
                className="mx-auto mt-4 max-w-2xl"
                style={{ color: "rgba(255,255,255,0.48)", lineHeight: 1.7 }}
              >
                No complicated setup. Create a project, invite your team, and
                start tracking — it&apos;s that simple.
              </p>
            </div>

            <div className="mx-auto mt-16 grid max-w-4xl gap-10 sm:grid-cols-3">
              {[
                {
                  step: "01",
                  title: "Create a Project",
                  description:
                    "Set up a project or use a template to get started instantly with pre-configured boards and tasks.",
                },
                {
                  step: "02",
                  title: "Add Your Team",
                  description:
                    "Invite team members, assign roles, and organize people into departments for easy management.",
                },
                {
                  step: "03",
                  title: "Track & Ship",
                  description:
                    "Drag tasks across your board, set priorities and due dates, and watch your team deliver.",
                },
              ].map((item, index) => (
                <div key={item.step} className="relative text-center">
                  {index < 2 && (
                    <div
                      className="absolute right-0 top-8 hidden h-px w-full translate-x-1/2 sm:block"
                      style={{
                        background:
                          "linear-gradient(90deg, rgba(255,255,255,0.08), transparent)",
                      }}
                    />
                  )}
                  <div
                    className="relative mx-auto flex h-16 w-16 items-center justify-center rounded-2xl text-xl font-bold text-white bg-brand-gradient"
                    style={{
                      boxShadow: "0 8px 32px rgba(99,90,220,0.4)",
                    }}
                  >
                    {item.step}
                  </div>
                  <h3 className="mt-5 text-lg font-semibold text-white">
                    {item.title}
                  </h3>
                  <p
                    className="mt-2 text-sm leading-relaxed"
                    style={{ color: "rgba(255,255,255,0.48)" }}
                  >
                    {item.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ---------------------------------------------------------------- */}
        {/* CTA                                                               */}
        {/* ---------------------------------------------------------------- */}
        <section style={{ borderTop: "1px solid rgba(255,255,255,0.06)" }}>
          <div
            className="relative overflow-hidden py-28"
            style={{
              background:
                "linear-gradient(135deg, rgba(79,70,229,0.18) 0%, rgba(37,99,235,0.12) 100%)",
            }}
          >
            {/* Decorative glows */}
            <div className="pointer-events-none absolute inset-0">
              <div
                className="absolute -left-24 top-8 h-64 w-64 rounded-full blur-3xl"
                style={{ background: "rgba(79,70,229,0.22)" }}
              />
              <div
                className="absolute bottom-8 right-8 h-80 w-80 rounded-full blur-3xl"
                style={{ background: "rgba(37,99,235,0.16)" }}
              />
              <div
                className="absolute inset-0"
                style={{
                  backgroundImage:
                    "linear-gradient(rgba(255,255,255,0.035) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.035) 1px, transparent 1px)",
                  backgroundSize: "56px 56px",
                }}
              />
            </div>

            <div className="relative mx-auto max-w-3xl px-6 text-center">
              <h2
                className="text-4xl text-white sm:text-5xl"
                style={{ fontFamily: "var(--font-serif, Georgia, serif)" }}
              >
                Ready to streamline
                <br />
                <span className="italic">your workflow?</span>
              </h2>
              <p
                className="mx-auto mt-5 max-w-xl text-lg"
                style={{ color: "rgba(255,255,255,0.58)" }}
              >
                Join teams that manage projects with clarity. Set up in minutes,
                not days.
              </p>
              <div className="mt-10 flex flex-col items-center justify-center gap-4 sm:flex-row">
                <Link href="/register">
                  <Button
                    size="lg"
                    className="h-12 px-8 text-base font-semibold transition-all hover:opacity-95"
                    style={{
                      background: "#ffffff",
                      color: "oklch(0.55 0.20 290)",
                      boxShadow: "0 8px 32px rgba(0,0,0,0.3)",
                    }}
                  >
                    Get Started Free
                    <ArrowRight className="ml-2 h-4 w-4" />
                  </Button>
                </Link>
                <Link href="/login">
                  <Button
                    size="lg"
                    className="h-12 px-8 text-base transition-all hover:bg-white/10"
                    style={{
                      background: "rgba(255,255,255,0.07)",
                      border: "1px solid rgba(255,255,255,0.2)",
                      color: "rgba(255,255,255,0.8)",
                    }}
                  >
                    Sign In
                  </Button>
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* ------------------------------------------------------------------ */}
      {/* FOOTER                                                              */}
      {/* ------------------------------------------------------------------ */}
      <footer
        className="py-10"
        style={{
          borderTop: "1px solid rgba(255,255,255,0.06)",
          background: "rgba(0,0,0,0.25)",
        }}
      >
        <div className="mx-auto max-w-7xl px-6">
          <div className="flex flex-col items-center justify-between gap-5 sm:flex-row">
            <BrandLogo variant="full" size="sm" onDark />
            <p className="text-sm" style={{ color: "rgba(255,255,255,0.3)" }}>
              &copy; {new Date().getFullYear()} Magnet Marketing. All rights
              reserved.
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
