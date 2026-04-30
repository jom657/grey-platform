"use client";

import { useEffect, useState } from "react";
import { BookOpen, Brain, Sparkles, Zap } from "lucide-react";

type Phase = "idle" | "user" | "typing" | "assistant" | "tool" | "done";

const SCRIPT: { phase: Phase; delay: number }[] = [
  { phase: "user",      delay: 600  },  // user message appears
  { phase: "typing",    delay: 1200 },  // typing dots
  { phase: "assistant", delay: 2400 },  // assistant message
  { phase: "tool",      delay: 1100 },  // tool call chip
  { phase: "done",      delay: 4500 },  // pause then loop
];

export function AnimatedChat() {
  const [phaseIdx, setPhaseIdx] = useState(-1);

  useEffect(() => {
    if (phaseIdx >= SCRIPT.length) {
      // Reset
      const t = window.setTimeout(() => setPhaseIdx(-1), 600);
      return () => window.clearTimeout(t);
    }

    const next = phaseIdx + 1;
    const item = SCRIPT[next] ?? null;
    if (!item) return;
    const t = window.setTimeout(() => setPhaseIdx(next), item.delay);
    return () => window.clearTimeout(t);
  }, [phaseIdx]);

  // Cumulative visibility — once a phase has been reached, prior phases stay visible
  const reached = (target: Phase) => {
    const order: Phase[] = ["user", "typing", "assistant", "tool", "done"];
    if (phaseIdx < 0) return false;
    return order.indexOf(target) <= phaseIdx;
  };

  // For "typing", we want it to disappear once "assistant" arrives
  const showTyping = reached("typing") && !reached("assistant");

  return (
    <div className="drift-soft relative" style={{ animationDelay: "1.5s" }}>
      {/* Glow */}
      <div
        className="pointer-events-none absolute -inset-6 rounded-[28px] opacity-60 blur-3xl breath-glow"
        style={{
          background:
            "linear-gradient(140deg, oklch(0.78 0.18 230 / 0.22) 0%, oklch(0.62 0.18 235 / 0.10) 100%)",
          animationDelay: "1s",
        }}
      />

      <div
        className="relative rounded-2xl bg-card/50 border border-border/60 backdrop-blur-xl p-4 sm:p-5 shadow-2xl space-y-3 min-h-[320px]"
        style={{ boxShadow: "0 28px 64px -16px oklch(0 0 0 / 0.55)" }}
      >
        {/* Agent header */}
        <div className="flex items-center gap-2.5 pb-3 border-b border-border/40">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/25">
            <Sparkles className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold leading-tight">Client Assistant</p>
            <p className="text-[10px] text-muted-foreground uppercase tracking-wider truncate">
              Premium Garage Door Repair
            </p>
          </div>
          <div className="ml-auto inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/12 text-emerald-500 ring-1 ring-inset ring-emerald-500/25 text-[10px] font-semibold">
            <span className="h-1 w-1 rounded-full bg-emerald-500 animate-pulse" />
            Active
          </div>
        </div>

        {/* User message */}
        {reached("user") && (
          <div key={`u-${phaseIdx}`} className="flex justify-end msg-pop">
            <div className="rounded-2xl rounded-br-[6px] bg-brand-gradient text-white px-3.5 py-2 max-w-[80%] text-[13px] shadow-md">
              Draft a follow-up for the Watson lead.
            </div>
          </div>
        )}

        {/* Typing dots */}
        {showTyping && (
          <div key={`t-${phaseIdx}`} className="flex msg-pop">
            <div className="rounded-2xl rounded-bl-[6px] bg-muted/60 border border-border/60 px-4 py-3 inline-flex items-center gap-1.5">
              <span className="typing-dot typing-dot-1 h-1.5 w-1.5 rounded-full bg-foreground/70" />
              <span className="typing-dot typing-dot-2 h-1.5 w-1.5 rounded-full bg-foreground/70" />
              <span className="typing-dot typing-dot-3 h-1.5 w-1.5 rounded-full bg-foreground/70" />
            </div>
          </div>
        )}

        {/* Assistant message */}
        {reached("assistant") && (
          <div key={`a-${phaseIdx}`} className="flex msg-pop">
            <div className="rounded-2xl rounded-bl-[6px] bg-muted/60 border border-border/60 text-foreground/85 px-3.5 py-2.5 max-w-[88%] text-[13px] space-y-2">
              <p>
                On it. Pulling from the call transcript and the last
                proposal in your KB…
              </p>
              <div className="flex items-center gap-1.5 text-[10.5px] text-muted-foreground flex-wrap">
                <BookOpen className="h-3 w-3" />
                Used <span className="font-medium text-primary">2 KB docs</span>
                <span className="text-border">·</span>
                <Brain className="h-3 w-3" />
                Memory: tone preference
              </div>
            </div>
          </div>
        )}

        {/* Tool call chip */}
        {reached("tool") && (
          <div key={`tool-${phaseIdx}`} className="flex msg-pop">
            <div className="rounded-xl bg-amber-500/8 border border-amber-500/25 px-3 py-2 text-[11px] text-amber-500 inline-flex items-center gap-2 max-w-full">
              <Zap className="h-3 w-3 shrink-0" />
              <span className="font-medium">project_create_task</span>
              <span className="text-amber-500/60 truncate">— Send proposal v2</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
