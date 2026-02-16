import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import Link from "next/link";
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
  ChevronRight,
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
      "Assign tasks to team members, manage departments, and keep everyone aligned on priorities.",
  },
  {
    icon: LayoutTemplate,
    title: "Project Templates",
    description:
      "Create reusable templates with pre-defined tasks, subtasks, and assignments. Launch projects in seconds.",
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

const STATS = [
  { value: "10x", label: "Faster project setup" },
  { value: "100%", label: "Team visibility" },
  { value: "0", label: "Tasks falling through cracks" },
];

export default async function Home() {
  const session = await auth();

  if (session?.user) {
    redirect("/dashboard");
  }

  return (
    <div className="flex min-h-screen flex-col bg-background">
      {/* ------------------------------------------------------------------ */}
      {/* NAVBAR                                                              */}
      {/* ------------------------------------------------------------------ */}
      <header className="sticky top-0 z-50 border-b bg-background/80 backdrop-blur-lg">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-6">
          <BrandLogo variant="full" size="md" />

          <nav className="hidden items-center gap-8 md:flex">
            <a
              href="#features"
              className="text-sm text-muted-foreground transition-colors hover:text-foreground"
            >
              Features
            </a>
            <a
              href="#workflow"
              className="text-sm text-muted-foreground transition-colors hover:text-foreground"
            >
              How It Works
            </a>
          </nav>

          <div className="flex items-center gap-3">
            <Link href="/login">
              <Button variant="ghost" size="sm">
                Sign in
              </Button>
            </Link>
            <Link href="/register">
              <Button size="sm" className="bg-brand-gradient text-white hover:opacity-90">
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
          {/* Background decoration */}
          <div className="pointer-events-none absolute inset-0">
            <div className="absolute -top-40 left-1/2 h-[600px] w-[600px] -translate-x-1/2 rounded-full bg-primary/5 blur-3xl" />
            <div className="absolute top-20 -right-40 h-[400px] w-[400px] rounded-full bg-accent/5 blur-3xl" />
            <div className="absolute bottom-0 -left-40 h-[400px] w-[400px] rounded-full bg-primary/5 blur-3xl" />
            {/* Grid pattern */}
            <div
              className="absolute inset-0 opacity-[0.015] dark:opacity-[0.03]"
              style={{
                backgroundImage:
                  "linear-gradient(var(--foreground) 1px, transparent 1px), linear-gradient(90deg, var(--foreground) 1px, transparent 1px)",
                backgroundSize: "80px 80px",
              }}
            />
          </div>

          <div className="relative mx-auto max-w-7xl px-6 pb-24 pt-20 sm:pt-28 lg:pt-32">
            {/* Badge */}
            <div className="flex justify-center">
              <div className="landing-fade-in inline-flex items-center gap-2 rounded-full border bg-muted/50 px-4 py-1.5 text-sm text-muted-foreground backdrop-blur-sm">
                <Zap className="h-3.5 w-3.5 text-primary" />
                Built for teams that move fast
              </div>
            </div>

            {/* Headline */}
            <h1 className="landing-fade-in landing-delay-1 mx-auto mt-8 max-w-4xl text-center text-4xl font-bold leading-tight tracking-tight sm:text-5xl md:text-6xl lg:text-7xl">
              Manage projects with{" "}
              <span className="text-brand-gradient">clarity</span>
              <br className="hidden sm:block" />
              {" "}and{" "}
              <span className="text-brand-gradient">speed</span>
            </h1>

            {/* Subtitle */}
            <p className="landing-fade-in landing-delay-2 mx-auto mt-6 max-w-2xl text-center text-lg text-muted-foreground sm:text-xl">
              A powerful Kanban-style task tracker with templates, team
              collaboration, subtasks, and smart notifications — everything your
              team needs in one place.
            </p>

            {/* CTA buttons */}
            <div className="landing-fade-in landing-delay-3 mt-10 flex flex-col items-center justify-center gap-4 sm:flex-row">
              <Link href="/register">
                <Button
                  size="lg"
                  className="h-12 bg-brand-gradient px-8 text-base text-white shadow-lg shadow-primary/20 hover:opacity-90 hover:shadow-xl hover:shadow-primary/30 transition-all"
                >
                  Start for Free
                  <ArrowRight className="ml-2 h-4 w-4" />
                </Button>
              </Link>
              <Link href="#features">
                <Button
                  variant="outline"
                  size="lg"
                  className="h-12 px-8 text-base"
                >
                  See Features
                  <ChevronRight className="ml-1.5 h-4 w-4" />
                </Button>
              </Link>
            </div>

            {/* Stats */}
            <div className="landing-fade-in landing-delay-4 mx-auto mt-16 flex max-w-xl items-center justify-center gap-8 sm:gap-16">
              {STATS.map((stat) => (
                <div key={stat.label} className="text-center">
                  <div className="text-3xl font-bold text-brand-gradient sm:text-4xl">
                    {stat.value}
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground sm:text-sm">
                    {stat.label}
                  </div>
                </div>
              ))}
            </div>

            {/* Hero visual — Kanban board mockup */}
            <div className="landing-fade-in landing-delay-5 relative mx-auto mt-16 max-w-5xl">
              <div className="rounded-xl border bg-card/50 p-4 shadow-2xl shadow-primary/5 backdrop-blur-sm sm:p-6">
                {/* Mock toolbar */}
                <div className="mb-4 flex items-center justify-between border-b pb-3">
                  <div className="flex items-center gap-2">
                    <div className="h-3 w-3 rounded-full bg-red-400" />
                    <div className="h-3 w-3 rounded-full bg-yellow-400" />
                    <div className="h-3 w-3 rounded-full bg-green-400" />
                  </div>
                  <div className="text-xs text-muted-foreground">
                    MM Task Tracker
                  </div>
                  <div className="w-16" />
                </div>

                {/* Mock columns */}
                <div className="grid grid-cols-3 gap-3 sm:gap-4">
                  {/* To Do */}
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <div className="h-2.5 w-2.5 rounded-full bg-indigo-500" />
                      To Do
                      <span className="ml-auto text-xs text-muted-foreground">
                        3
                      </span>
                    </div>
                    {[
                      {
                        title: "Design system audit",
                        priority: "HIGH",
                        color: "bg-orange-500",
                      },
                      {
                        title: "API integration",
                        priority: "URGENT",
                        color: "bg-red-500",
                      },
                      {
                        title: "User onboarding flow",
                        priority: "MEDIUM",
                        color: "bg-blue-500",
                      },
                    ].map((task) => (
                      <div
                        key={task.title}
                        className="group rounded-lg border bg-card p-3 shadow-sm transition-all hover:shadow-md"
                      >
                        <div className="flex items-start gap-2">
                          <GripVertical className="mt-0.5 h-3.5 w-3.5 text-muted-foreground/30" />
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-medium leading-tight sm:text-sm truncate">
                              {task.title}
                            </p>
                            <div className="mt-1.5 flex items-center gap-1.5">
                              <span
                                className={`inline-block h-1.5 w-1.5 rounded-full ${task.color}`}
                              />
                              <span className="text-[10px] text-muted-foreground">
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
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <div className="h-2.5 w-2.5 rounded-full bg-amber-500" />
                      In Progress
                      <span className="ml-auto text-xs text-muted-foreground">
                        2
                      </span>
                    </div>
                    {[
                      {
                        title: "Dashboard redesign",
                        priority: "HIGH",
                        color: "bg-orange-500",
                        avatar: "JD",
                      },
                      {
                        title: "Email notifications",
                        priority: "MEDIUM",
                        color: "bg-blue-500",
                        avatar: "SK",
                      },
                    ].map((task) => (
                      <div
                        key={task.title}
                        className="group rounded-lg border bg-card p-3 shadow-sm transition-all hover:shadow-md"
                      >
                        <div className="flex items-start gap-2">
                          <GripVertical className="mt-0.5 h-3.5 w-3.5 text-muted-foreground/30" />
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-medium leading-tight sm:text-sm truncate">
                              {task.title}
                            </p>
                            <div className="mt-1.5 flex items-center justify-between">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={`inline-block h-1.5 w-1.5 rounded-full ${task.color}`}
                                />
                                <span className="text-[10px] text-muted-foreground">
                                  {task.priority}
                                </span>
                              </div>
                              <div className="flex h-5 w-5 items-center justify-center rounded-full bg-primary/10 text-[8px] font-bold text-primary">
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
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <div className="h-2.5 w-2.5 rounded-full bg-green-500" />
                      Done
                      <span className="ml-auto text-xs text-muted-foreground">
                        2
                      </span>
                    </div>
                    {[
                      { title: "Auth system", priority: "URGENT" },
                      { title: "Database schema", priority: "HIGH" },
                    ].map((task) => (
                      <div
                        key={task.title}
                        className="rounded-lg border bg-card/60 p-3 opacity-60"
                      >
                        <div className="flex items-start gap-2">
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 text-green-500" />
                          <p className="text-xs font-medium leading-tight line-through sm:text-sm truncate">
                            {task.title}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Glow effect under the card */}
              <div className="absolute -bottom-8 left-1/2 h-32 w-3/4 -translate-x-1/2 rounded-full bg-brand-gradient opacity-[0.07] blur-3xl" />
            </div>
          </div>
        </section>

        {/* ---------------------------------------------------------------- */}
        {/* FEATURES                                                          */}
        {/* ---------------------------------------------------------------- */}
        <section id="features" className="border-t bg-muted/20 py-24">
          <div className="mx-auto max-w-7xl px-6">
            <div className="text-center">
              <div className="inline-flex items-center gap-2 rounded-full border bg-background px-4 py-1.5 text-sm text-muted-foreground">
                <Star className="h-3.5 w-3.5 text-primary" />
                Everything you need
              </div>
              <h2 className="mt-4 text-3xl font-bold tracking-tight sm:text-4xl">
                Built for how teams{" "}
                <span className="text-brand-gradient">actually work</span>
              </h2>
              <p className="mx-auto mt-4 max-w-2xl text-muted-foreground">
                From kanban boards to smart notifications, every feature is
                designed to help your team ship faster with less friction.
              </p>
            </div>

            <div className="mt-16 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map((feature) => (
                <div
                  key={feature.title}
                  className="group relative rounded-xl border bg-card p-6 transition-all hover:shadow-lg hover:shadow-primary/5 hover:border-primary/20"
                >
                  <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-primary/10 transition-colors group-hover:bg-brand-gradient group-hover:text-white">
                    <feature.icon className="h-5 w-5 text-primary group-hover:text-white" />
                  </div>
                  <h3 className="mt-4 text-lg font-semibold">{feature.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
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
        <section id="workflow" className="border-t py-24">
          <div className="mx-auto max-w-7xl px-6">
            <div className="text-center">
              <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
                Up and running in{" "}
                <span className="text-brand-gradient">minutes</span>
              </h2>
              <p className="mx-auto mt-4 max-w-2xl text-muted-foreground">
                No complicated setup. Create a project, invite your team, and
                start tracking — it&apos;s that simple.
              </p>
            </div>

            <div className="mx-auto mt-16 grid max-w-4xl gap-8 sm:grid-cols-3">
              {[
                {
                  step: "01",
                  title: "Create a Project",
                  description:
                    "Set up a new project or use a template to get started instantly with pre-configured boards.",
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
                  {/* Connector line (hidden on mobile, hidden on last item) */}
                  {index < 2 && (
                    <div className="absolute right-0 top-8 hidden h-px w-full translate-x-1/2 bg-border sm:block" />
                  )}

                  <div className="relative mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-brand-gradient text-xl font-bold text-white shadow-lg shadow-primary/20">
                    {item.step}
                  </div>
                  <h3 className="mt-5 text-lg font-semibold">{item.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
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
        <section className="border-t">
          <div className="relative overflow-hidden bg-brand-gradient py-24">
            {/* Decorative elements */}
            <div className="pointer-events-none absolute inset-0">
              <div className="absolute top-10 -left-20 h-60 w-60 rounded-full bg-white/10 blur-3xl" />
              <div className="absolute bottom-10 right-10 h-80 w-80 rounded-full bg-white/5 blur-3xl" />
              <div
                className="absolute inset-0 opacity-[0.04]"
                style={{
                  backgroundImage:
                    "linear-gradient(rgba(255,255,255,.4) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.4) 1px, transparent 1px)",
                  backgroundSize: "60px 60px",
                }}
              />
            </div>

            <div className="relative mx-auto max-w-3xl px-6 text-center">
              <h2 className="text-3xl font-bold text-white sm:text-4xl lg:text-5xl">
                Ready to streamline
                <br />
                your workflow?
              </h2>
              <p className="mx-auto mt-5 max-w-xl text-lg text-white/70">
                Join teams that manage projects with clarity. Set up in minutes,
                not days.
              </p>
              <div className="mt-10 flex flex-col items-center justify-center gap-4 sm:flex-row">
                <Link href="/register">
                  <Button
                    size="lg"
                    className="h-12 bg-white px-8 text-base font-semibold text-primary shadow-lg hover:bg-white/90 transition-all"
                  >
                    Get Started Free
                    <ArrowRight className="ml-2 h-4 w-4" />
                  </Button>
                </Link>
                <Link href="/login">
                  <Button
                    variant="outline"
                    size="lg"
                    className="h-12 border-white/30 bg-transparent px-8 text-base text-white hover:bg-white/10"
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
      <footer className="border-t bg-muted/20 py-12">
        <div className="mx-auto max-w-7xl px-6">
          <div className="flex flex-col items-center justify-between gap-6 sm:flex-row">
            <BrandLogo variant="full" size="sm" />
            <p className="text-sm text-muted-foreground">
              &copy; {new Date().getFullYear()} Magnet Marketing. All rights
              reserved.
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
