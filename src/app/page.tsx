import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { BrandLogo } from "@/components/shared/brand-logo";
import { Reveal } from "@/components/landing/Reveal";
import { HeroBackdrop } from "@/components/landing/HeroBackdrop";
import { StatCounter } from "@/components/landing/StatCounter";
import { AnimatedKanban } from "@/components/landing/AnimatedKanban";
import { AnimatedChat } from "@/components/landing/AnimatedChat";
import { Marquee } from "@/components/landing/Marquee";
import {
  ArrowRight,
  CheckCircle2,
  KanbanSquare,
  LayoutTemplate,
  MessageSquare,
  Bell,
  Shield,
  Users,
  Sparkles,
  Bot,
  Brain,
  BookOpen,
  Star,
} from "lucide-react";

const FEATURES = [
  {
    icon: Bot,
    title: "AI Agents per Client",
    description:
      "Custom GPT-4-class agents that know your client. Auto-extracted memory, RAG knowledge base, and tool use — all out of the box.",
    accent: "primary",
  },
  {
    icon: KanbanSquare,
    title: "Kanban Boards",
    description:
      "Drag-and-drop cards across columns. Visualize your entire workflow at a glance with real-time updates.",
    accent: "accent",
  },
  {
    icon: BookOpen,
    title: "Knowledge Base & RAG",
    description:
      "Drop in PDFs, docs, transcripts, or URLs. Agents ground their answers in your client's actual documents.",
    accent: "emerald",
  },
  {
    icon: Users,
    title: "Team Collaboration",
    description:
      "Assign tasks to team members, manage roles, and keep everyone aligned on priorities and deliverables.",
    accent: "amber",
  },
  {
    icon: MessageSquare,
    title: "WhatsApp + Comments",
    description:
      "Surface client GC messages inside the app. Create tasks from WhatsApp with /task or 📌 / 📍 — AI fills in the details.",
    accent: "rose",
  },
  {
    icon: LayoutTemplate,
    title: "Project Templates",
    description:
      "Create reusable templates with pre-defined tasks and assignments. Launch new projects in seconds, not hours.",
    accent: "primary",
  },
  {
    icon: Bell,
    title: "Smart Notifications",
    description:
      "Never miss a deadline. Instant emails or daily/weekly digests — overdue tasks proactively bubbled to the top.",
    accent: "accent",
  },
  {
    icon: Shield,
    title: "Role-Based Access",
    description:
      "Admins, managers, members, clients — everyone sees exactly what they need, nothing more, nothing less.",
    accent: "emerald",
  },
] as const;

const ACCENT: Record<string, { chip: string; glow: string }> = {
  primary: { chip: "bg-primary/12 text-primary ring-primary/25", glow: "bg-primary/15" },
  accent:  { chip: "bg-accent/12 text-accent ring-accent/25",   glow: "bg-accent/15"  },
  emerald: { chip: "bg-emerald-500/12 text-emerald-500 ring-emerald-500/25", glow: "bg-emerald-500/15" },
  amber:   { chip: "bg-amber-500/12 text-amber-500 ring-amber-500/25",        glow: "bg-amber-500/15"   },
  rose:    { chip: "bg-rose-500/12 text-rose-500 ring-rose-500/25",            glow: "bg-rose-500/15"    },
};

export default async function Home() {
  const session = await auth();

  if (session?.user) {
    redirect("/dashboard");
  }

  return (
    /* Wrap in `dark` — landing committed to the deep-navy editorial aesthetic */
    <div className="dark">
      <div className="relative flex min-h-screen flex-col bg-background text-foreground" style={{ scrollBehavior: "smooth" }}>
        {/* Page-level atmosphere — luminous radial that lights the canvas */}
        <div
          className="pointer-events-none fixed inset-x-0 top-0 z-0 h-[800px]"
          style={{
            background:
              "radial-gradient(ellipse 70% 55% at 50% -10%, oklch(0.78 0.18 230 / 0.20) 0%, oklch(0.62 0.18 235 / 0.06) 35%, transparent 70%)",
          }}
        />

        {/* ──────────────────────────────────────────────────────────── */}
        {/* NAVBAR                                                       */}
        {/* ──────────────────────────────────────────────────────────── */}
        <header className="relative z-50 sticky top-0 backdrop-blur-xl border-b border-border/40 bg-background/70">
          <div className="mx-auto flex h-[72px] max-w-7xl items-center justify-between px-4 sm:px-6">
            <BrandLogo variant="full" size="md" onDark />

            <nav className="hidden items-center gap-8 md:flex">
              <a href="#features" className="text-sm text-muted-foreground hover:text-foreground transition-colors">
                Features
              </a>
              <a href="#agents" className="text-sm text-muted-foreground hover:text-foreground transition-colors">
                AI Agents
              </a>
              <a href="#workflow" className="text-sm text-muted-foreground hover:text-foreground transition-colors">
                How It Works
              </a>
            </nav>

            <div className="flex items-center gap-1.5 sm:gap-2">
              <Link href="/login" className="hidden sm:inline-block">
                <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-foreground hover:bg-card/60 rounded-lg">
                  Sign in
                </Button>
              </Link>
              <Link href="/register">
                <Button
                  size="sm"
                  className="rounded-lg bg-brand-gradient text-white shadow-[0_4px_16px_-4px_oklch(from_var(--primary)_l_c_h_/_0.5)] hover:opacity-90 hover:shadow-[0_6px_20px_-4px_oklch(from_var(--primary)_l_c_h_/_0.65)] transition-all gap-1.5"
                >
                  Get Started
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </Link>
            </div>
          </div>
        </header>

        <main className="relative z-10 flex-1">
          {/* ────────────────────────────────────────────────────────── */}
          {/* HERO                                                       */}
          {/* ────────────────────────────────────────────────────────── */}
          <section className="relative overflow-hidden">
            <HeroBackdrop />

            <div className="relative mx-auto max-w-7xl px-4 sm:px-6 pb-20 pt-14 sm:pt-20 lg:pt-28">
              {/* Badge */}
              <Reveal immediate>
                <div className="flex justify-center">
                  <div className="inline-flex items-center gap-2 rounded-full border border-border/60 bg-card/40 backdrop-blur-md px-3.5 py-1.5">
                    <Sparkles className="h-3.5 w-3.5 text-primary" />
                    <span className="text-[11.5px] sm:text-[12px] font-medium text-foreground/75">
                      AI-native operating system for marketing teams
                    </span>
                  </div>
                </div>
              </Reveal>

              {/* Headline */}
              <Reveal delay={120}>
                <h1
                  className="mx-auto mt-7 max-w-5xl text-center font-semibold tracking-tight"
                  style={{
                    fontSize: "clamp(2.4rem, 7vw, 5rem)",
                    lineHeight: 1.04,
                    letterSpacing: "-0.025em",
                  }}
                >
                  Run every client like
                  <br />
                  <span
                    className="text-brand-gradient-anim"
                    style={{
                      fontFamily: "var(--font-serif)",
                      fontStyle: "italic",
                      fontWeight: 400,
                      letterSpacing: "-0.025em",
                    }}
                  >
                    it&apos;s your only one.
                  </span>
                </h1>
              </Reveal>

              {/* Subtitle */}
              <Reveal delay={220}>
                <p
                  className="mx-auto mt-6 max-w-2xl text-center text-foreground/55 px-4"
                  style={{ fontSize: "1.0625rem", lineHeight: 1.7 }}
                >
                  MagnetOS unifies project management, client knowledge, AI
                  agents, and team chat — so your work moves at the speed of
                  your ideas.
                </p>
              </Reveal>

              {/* CTAs */}
              <Reveal delay={340}>
                <div className="mt-10 flex flex-col items-center justify-center gap-3 sm:flex-row">
                  <Link href="/register" className="w-full sm:w-auto">
                    <Button
                      size="lg"
                      className="group h-12 w-full sm:w-auto px-7 rounded-xl bg-brand-gradient text-white text-sm font-semibold shadow-[0_12px_36px_-8px_oklch(from_var(--primary)_l_c_h_/_0.6)] hover:opacity-95 hover:shadow-[0_18px_44px_-8px_oklch(from_var(--primary)_l_c_h_/_0.75)] hover:-translate-y-0.5 transition-all"
                    >
                      Start for Free
                      <ArrowRight className="ml-1.5 h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                    </Button>
                  </Link>
                  <Link href="#features" className="w-full sm:w-auto">
                    <Button
                      size="lg"
                      variant="outline"
                      className="h-12 w-full sm:w-auto px-7 rounded-xl text-sm bg-card/30 border-border/60 text-foreground/80 hover:bg-card/60 hover:text-foreground hover:border-border transition-all backdrop-blur-sm"
                    >
                      See Features
                    </Button>
                  </Link>
                </div>
              </Reveal>

              {/* Stats strip */}
              <Reveal delay={500}>
                <div className="mx-auto mt-14 flex max-w-2xl items-center justify-center gap-8 sm:gap-20">
                  {[
                    { value: 10, suffix: "×", label: "Faster project setup" },
                    { value: 100, suffix: "%", label: "Team visibility" },
                    { value: 0, suffix: "", label: "Tasks falling through cracks", forceZero: true },
                  ].map((stat) => (
                    <div key={stat.label} className="text-center">
                      <div className="text-[34px] sm:text-[44px] font-bold tabular-nums leading-none text-brand-gradient">
                        <StatCounter value={stat.value} suffix={stat.suffix} forceZero={stat.forceZero} />
                      </div>
                      <div className="mt-2 text-[11px] sm:text-xs text-foreground/45 max-w-[140px] mx-auto">
                        {stat.label}
                      </div>
                    </div>
                  ))}
                </div>
              </Reveal>

              {/* Hero card — animated kanban */}
              <Reveal delay={700} className="mt-14">
                <div className="mx-auto max-w-5xl">
                  <AnimatedKanban />
                </div>
              </Reveal>
            </div>
          </section>

          {/* ────────────────────────────────────────────────────────── */}
          {/* TECH MARQUEE — credibility strip                            */}
          {/* ────────────────────────────────────────────────────────── */}
          <section className="relative border-y border-border/40 bg-background/40 backdrop-blur-sm">
            <div className="mx-auto max-w-7xl px-4 sm:px-6 py-8">
              <Reveal>
                <p className="text-center text-[10px] sm:text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground mb-4">
                  Built on the best — Powered by industry-leading stack
                </p>
              </Reveal>
              <Reveal delay={150}>
                <Marquee />
              </Reveal>
            </div>
          </section>

          {/* ────────────────────────────────────────────────────────── */}
          {/* AI AGENTS SPOTLIGHT (animated chat)                         */}
          {/* ────────────────────────────────────────────────────────── */}
          <section id="agents" className="relative border-t border-border/40 py-20 sm:py-28">
            <div className="mx-auto max-w-6xl px-4 sm:px-6 grid gap-12 lg:grid-cols-[1fr_1fr] items-center">
              {/* Copy */}
              <Reveal>
                <div className="space-y-5 sm:space-y-6 lg:pr-6">
                  <div className="inline-flex items-center gap-2 rounded-full border border-border/60 bg-card/40 backdrop-blur-md px-3 py-1">
                    <Brain className="h-3 w-3 text-primary" />
                    <span className="text-[10.5px] sm:text-[11px] font-semibold uppercase tracking-[0.16em] text-foreground/70">
                      AI Agents
                    </span>
                  </div>
                  <h2 className="text-[34px] sm:text-[44px] font-semibold leading-[1.08] tracking-tight">
                    Agents that{" "}
                    <span
                      className="text-brand-gradient-anim"
                      style={{
                        fontFamily: "var(--font-serif)",
                        fontStyle: "italic",
                        fontWeight: 400,
                        letterSpacing: "-0.025em",
                      }}
                    >
                      actually
                    </span>{" "}
                    know your client.
                  </h2>
                  <p className="text-foreground/55 max-w-md" style={{ fontSize: "1.0625rem", lineHeight: 1.7 }}>
                    Every client gets a dedicated workspace with a built-in
                    assistant, custom agents, knowledge base, and auto-extracted
                    memory — so the more you work, the smarter it gets.
                  </p>
                  <ul className="space-y-2.5 max-w-md">
                    {[
                      "Multi-provider — Anthropic, OpenAI, OpenRouter",
                      "RAG over PDFs, docs, transcripts, URLs",
                      "Memory that survives every conversation",
                      "Tool use across your project + tasks",
                    ].map((item, i) => (
                      <Reveal key={item} delay={150 + i * 80} className="!opacity-100">
                        <li className="flex items-center gap-2.5 text-sm text-foreground/75">
                          <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-primary/12 ring-1 ring-inset ring-primary/20">
                            <CheckCircle2 className="h-3 w-3 text-primary" />
                          </div>
                          {item}
                        </li>
                      </Reveal>
                    ))}
                  </ul>
                </div>
              </Reveal>

              {/* Animated chat */}
              <Reveal delay={250}>
                <AnimatedChat />
              </Reveal>
            </div>
          </section>

          {/* ────────────────────────────────────────────────────────── */}
          {/* FEATURES                                                   */}
          {/* ────────────────────────────────────────────────────────── */}
          <section id="features" className="relative border-t border-border/40 py-20 sm:py-28">
            <div className="mx-auto max-w-7xl px-4 sm:px-6">
              <Reveal>
                <div className="text-center">
                  <div className="inline-flex items-center gap-2 rounded-full border border-border/60 bg-card/40 backdrop-blur-md px-4 py-1.5">
                    <Star className="h-3.5 w-3.5 text-primary" />
                    <span className="text-[12px] font-medium text-foreground/75">
                      Everything you need
                    </span>
                  </div>
                  <h2 className="mt-6 text-[34px] sm:text-[48px] font-semibold tracking-tight leading-[1.08]">
                    Built for how teams{" "}
                    <span
                      className="text-brand-gradient-anim"
                      style={{
                        fontFamily: "var(--font-serif)",
                        fontStyle: "italic",
                        fontWeight: 400,
                        letterSpacing: "-0.025em",
                      }}
                    >
                      actually work
                    </span>
                  </h2>
                  <p className="mx-auto mt-4 max-w-2xl text-foreground/55 px-2" style={{ lineHeight: 1.7 }}>
                    From kanban boards to AI agents to WhatsApp integration —
                    every feature is designed to help your team ship faster
                    with less friction.
                  </p>
                </div>
              </Reveal>

              <div className="mt-12 sm:mt-14 grid gap-3 sm:gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {FEATURES.map((feature, i) => {
                  const tone = ACCENT[feature.accent];
                  const Icon = feature.icon;
                  return (
                    <Reveal key={feature.title} delay={i * 70}>
                      <div className="group relative overflow-hidden rounded-2xl bg-card/40 border border-border/60 backdrop-blur-md p-5 h-full transition-all duration-300 hover:-translate-y-1 hover:border-border hover:bg-card/60 hover:shadow-[0_18px_40px_-12px_oklch(0_0_0_/_0.5)]">
                        <div className={`pointer-events-none absolute -top-12 -right-12 h-32 w-32 rounded-full blur-3xl opacity-50 transition-all duration-500 group-hover:opacity-100 group-hover:scale-110 ${tone.glow}`} />
                        <div className={`relative flex h-10 w-10 items-center justify-center rounded-xl ring-1 ring-inset transition-transform duration-300 group-hover:scale-110 group-hover:rotate-[-4deg] ${tone.chip}`}>
                          <Icon className="h-[18px] w-[18px]" strokeWidth={2} />
                        </div>
                        <h3 className="relative mt-4 text-[15px] font-semibold leading-tight text-foreground">
                          {feature.title}
                        </h3>
                        <p className="relative mt-1.5 text-[13px] leading-[1.55] text-foreground/55">
                          {feature.description}
                        </p>
                      </div>
                    </Reveal>
                  );
                })}
              </div>
            </div>
          </section>

          {/* ────────────────────────────────────────────────────────── */}
          {/* HOW IT WORKS                                               */}
          {/* ────────────────────────────────────────────────────────── */}
          <section id="workflow" className="relative border-t border-border/40 py-20 sm:py-28">
            <div className="mx-auto max-w-7xl px-4 sm:px-6">
              <Reveal>
                <div className="text-center">
                  <h2 className="text-[34px] sm:text-[48px] font-semibold tracking-tight leading-[1.08]">
                    Up and running in{" "}
                    <span
                      className="text-brand-gradient-anim"
                      style={{
                        fontFamily: "var(--font-serif)",
                        fontStyle: "italic",
                        fontWeight: 400,
                        letterSpacing: "-0.025em",
                      }}
                    >
                      minutes
                    </span>
                  </h2>
                  <p className="mx-auto mt-4 max-w-2xl text-foreground/55 px-2" style={{ lineHeight: 1.7 }}>
                    No complicated setup. Create a project, invite your team,
                    and start tracking — it&apos;s that simple.
                  </p>
                </div>
              </Reveal>

              <div className="mx-auto mt-14 grid max-w-4xl gap-10 sm:grid-cols-3">
                {[
                  { step: "01", title: "Create a Project", description: "Set up a project or use a template to get started instantly with pre-configured boards and tasks." },
                  { step: "02", title: "Add Your Team",    description: "Invite team members, assign roles, and organize people into departments for easy management." },
                  { step: "03", title: "Track & Ship",      description: "Drag tasks across your board, set priorities and due dates, and watch your team deliver." },
                ].map((item, index) => (
                  <Reveal key={item.step} delay={index * 150}>
                    <div className="relative text-center">
                      {index < 2 && (
                        <div className="absolute right-0 top-8 hidden h-px w-full translate-x-1/2 bg-gradient-to-r from-border/60 to-transparent sm:block" />
                      )}
                      <div className="group relative mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-brand-gradient text-xl font-bold text-white shadow-[0_12px_36px_-8px_oklch(from_var(--primary)_l_c_h_/_0.55)] transition-all hover:scale-110 hover:shadow-[0_18px_48px_-8px_oklch(from_var(--primary)_l_c_h_/_0.75)]">
                        <div className="absolute inset-0 rounded-2xl bg-brand-gradient blur-xl opacity-50 group-hover:opacity-80 transition-opacity -z-10" />
                        {item.step}
                      </div>
                      <h3 className="mt-5 text-lg font-semibold">{item.title}</h3>
                      <p className="mt-2 text-sm leading-relaxed text-foreground/55 px-4 sm:px-0">
                        {item.description}
                      </p>
                    </div>
                  </Reveal>
                ))}
              </div>
            </div>
          </section>

          {/* ────────────────────────────────────────────────────────── */}
          {/* CTA                                                        */}
          {/* ────────────────────────────────────────────────────────── */}
          <section className="relative border-t border-border/40">
            <div className="relative overflow-hidden py-24 sm:py-28">
              {/* Layered atmosphere */}
              <div className="pointer-events-none absolute inset-0">
                <div
                  className="absolute inset-0"
                  style={{
                    background:
                      "linear-gradient(135deg, oklch(0.74 0.16 240 / 0.08) 0%, oklch(0.82 0.15 220 / 0.04) 100%)",
                  }}
                />
                <div
                  className="breath-glow absolute -left-20 top-12 h-72 w-72 rounded-full blur-3xl"
                  style={{ background: "oklch(0.74 0.16 240 / 0.18)" }}
                />
                <div
                  className="breath-glow absolute bottom-12 right-12 h-80 w-80 rounded-full blur-3xl"
                  style={{ background: "oklch(0.62 0.18 235 / 0.16)", animationDelay: "3s" }}
                />
                <div
                  className="absolute inset-0 opacity-[0.05]"
                  style={{
                    backgroundImage:
                      "linear-gradient(oklch(from var(--foreground) l c h / 0.7) 1px, transparent 1px), linear-gradient(90deg, oklch(from var(--foreground) l c h / 0.7) 1px, transparent 1px)",
                    backgroundSize: "60px 60px",
                  }}
                />
              </div>

              <div className="relative mx-auto max-w-3xl px-4 sm:px-6 text-center">
                <Reveal>
                  <h2 className="text-[34px] sm:text-[52px] font-semibold tracking-tight leading-[1.05]">
                    Ready to streamline
                    <br />
                    <span
                      className="text-brand-gradient-anim"
                      style={{
                        fontFamily: "var(--font-serif)",
                        fontStyle: "italic",
                        fontWeight: 400,
                        letterSpacing: "-0.025em",
                      }}
                    >
                      your workflow?
                    </span>
                  </h2>
                </Reveal>
                <Reveal delay={150}>
                  <p className="mx-auto mt-5 max-w-xl text-base sm:text-lg text-foreground/60" style={{ lineHeight: 1.7 }}>
                    Join teams that manage projects with clarity. Set up in
                    minutes, not days.
                  </p>
                </Reveal>
                <Reveal delay={300}>
                  <div className="mt-10 flex flex-col items-center justify-center gap-3 sm:flex-row">
                    <Link href="/register" className="w-full sm:w-auto">
                      <Button
                        size="lg"
                        className="group h-12 w-full sm:w-auto px-8 rounded-xl bg-brand-gradient text-white text-sm font-semibold shadow-[0_12px_36px_-8px_oklch(from_var(--primary)_l_c_h_/_0.6)] hover:opacity-95 hover:shadow-[0_18px_44px_-8px_oklch(from_var(--primary)_l_c_h_/_0.75)] hover:-translate-y-0.5 transition-all"
                      >
                        Get Started Free
                        <ArrowRight className="ml-1.5 h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                      </Button>
                    </Link>
                    <Link href="/login" className="w-full sm:w-auto">
                      <Button
                        size="lg"
                        variant="outline"
                        className="h-12 w-full sm:w-auto px-8 rounded-xl text-sm bg-card/30 border-border/60 text-foreground/80 hover:bg-card/60 hover:text-foreground hover:border-border transition-all backdrop-blur-sm"
                      >
                        Sign In
                      </Button>
                    </Link>
                  </div>
                </Reveal>
              </div>
            </div>
          </section>
        </main>

        {/* ──────────────────────────────────────────────────────────── */}
        {/* FOOTER                                                       */}
        {/* ──────────────────────────────────────────────────────────── */}
        <footer className="relative z-10 border-t border-border/40 bg-background/60 backdrop-blur-md py-10">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <div className="flex flex-col items-center justify-between gap-5 sm:flex-row">
              <BrandLogo variant="full" size="sm" onDark />
              <p className="text-[11px] sm:text-xs text-foreground/40 text-center">
                &copy; {new Date().getFullYear()} Magnet Marketing. All rights reserved.
              </p>
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
}
