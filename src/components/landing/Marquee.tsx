"use client";

import { Bot, Brain, Cpu, Database, MessageSquare, Sparkles, Workflow, Zap } from "lucide-react";

const ITEMS = [
  { icon: Bot,           label: "Anthropic Claude" },
  { icon: Sparkles,      label: "OpenAI" },
  { icon: Brain,         label: "OpenRouter" },
  { icon: Database,      label: "pgvector" },
  { icon: Workflow,      label: "Next.js 16" },
  { icon: Cpu,           label: "Prisma 7" },
  { icon: MessageSquare, label: "WhatsApp Cloud" },
  { icon: Zap,           label: "BullMQ + Redis" },
];

/**
 * Auto-scrolling tech-stack strip. Doubles the items so the loop
 * is seamless. Pauses on hover. Edge-masked for soft fade-in/out.
 */
export function Marquee() {
  // Render twice for seamless loop
  const items = [...ITEMS, ...ITEMS];

  return (
    <div
      className="relative overflow-hidden py-2"
      style={{
        maskImage:
          "linear-gradient(90deg, transparent 0%, #000 12%, #000 88%, transparent 100%)",
        WebkitMaskImage:
          "linear-gradient(90deg, transparent 0%, #000 12%, #000 88%, transparent 100%)",
      }}
    >
      <div className="flex gap-3 sm:gap-4 animate-marquee w-max">
        {items.map(({ icon: Icon, label }, i) => (
          <div
            key={`${label}-${i}`}
            className="group flex shrink-0 items-center gap-2 rounded-full border border-border/60 bg-card/40 backdrop-blur-md px-4 py-1.5 transition-colors hover:border-primary/40 hover:bg-card/70"
          >
            <Icon className="h-3.5 w-3.5 text-primary/80 transition-colors group-hover:text-primary" />
            <span className="text-[12px] font-medium text-foreground/65 whitespace-nowrap transition-colors group-hover:text-foreground/90">
              {label}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
