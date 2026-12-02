"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, MousePointerClick, Sparkles } from "lucide-react";
import { useClientTour } from "@/stores/use-client-tour";
import { useIsHidden } from "@/components/shared/modules-context";
import { buildClientTourSteps } from "@/lib/tour/client-tour-steps";
import { markClientTourSeen } from "@/actions/client-tour";

const PAD = 10; // px padding of the highlight ring around the target
const POP_W = 348; // popover width (matches the w-[348px] class below)
const GAP = 16; // gap between target and popover

type Rect = { top: number; left: number; width: number; height: number };

/** Resolve a `data-tour` target, waiting for it to mount (route just changed,
 *  lazy content, etc.). Resolves null on timeout so the caller can auto-skip. */
function waitForElement(
  selector: string,
  timeout = 2500,
): Promise<HTMLElement | null> {
  return new Promise((resolve) => {
    const existing = document.querySelector<HTMLElement>(selector);
    if (existing) return resolve(existing);
    let settled = false;
    const obs = new MutationObserver(() => {
      const el = document.querySelector<HTMLElement>(selector);
      if (el) {
        settled = true;
        obs.disconnect();
        resolve(el);
      }
    });
    obs.observe(document.body, { childList: true, subtree: true });
    window.setTimeout(() => {
      if (!settled) {
        obs.disconnect();
        resolve(null);
      }
    }, timeout);
  });
}

export function ClientTour() {
  const running = useClientTour((s) => s.running);
  const stepIndex = useClientTour((s) => s.stepIndex);
  const primaryProjectId = useClientTour((s) => s.primaryProjectId);
  const history = useClientTour((s) => s.history);
  const stop = useClientTour((s) => s.stop);
  const setStep = useClientTour((s) => s.setStep);
  const goTo = useClientTour((s) => s.goTo);
  const back = useClientTour((s) => s.back);

  const router = useRouter();
  const pathname = usePathname();
  const [rect, setRect] = useState<Rect | null>(null);
  const targetRef = useRef<HTMLElement | null>(null);

  // Latest pathname kept in a ref so the hub-anchor effect can read it without
  // depending on it (it must only re-run when the step changes).
  const pathRef = useRef(pathname);
  useEffect(() => {
    pathRef.current = pathname;
  });

  // Stable per primary project — recomputing this every render is what made the
  // driver effect's deps churn and the spotlight "blink".
  const isHidden = useIsHidden();
  const steps = useMemo(
    () => buildClientTourSteps(primaryProjectId, isHidden),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- isHidden is rebuilt every render; its input is the stable context value
    [primaryProjectId],
  );
  const step = steps[stepIndex];
  const total = steps.length;
  const interactive = !!step?.interactive;

  const finish = useCallback(() => {
    stop();
    void markClientTourSeen();
  }, [stop]);

  const goNext = useCallback(() => {
    if (stepIndex >= total - 1) finish();
    else goTo(stepIndex + 1);
  }, [stepIndex, total, goTo, finish]);

  // Open a hub's section from the in-card CTA: advance to its first child; that
  // child's route differs from the current page, so the driver navigates there.
  const enterSection = useCallback(() => {
    if (stepIndex < total - 1) goTo(stepIndex + 1);
  }, [stepIndex, total, goTo]);

  // Jump from a hub to the next hub (or the closing step) — i.e. "skip this
  // section" without visiting its child steps.
  const skipSection = useCallback(() => {
    let j = stepIndex + 1;
    while (j < total && !steps[j].interactive) j++;
    goTo(j < total ? j : total - 1);
  }, [stepIndex, total, steps, goTo]);

  // Anchor the current hub to the pathname it appeared on, so we can tell when
  // the user clicks the highlighted nav item and navigates. Set only when the
  // step index changes (not on pathname change) to avoid clobbering the anchor.
  const anchorRef = useRef<{ index: number; path: string } | null>(null);
  useEffect(() => {
    anchorRef.current = step?.interactive
      ? { index: stepIndex, path: pathRef.current }
      : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepIndex]);

  // User clicked the highlighted nav item → navigated → continue inside the
  // section (advance to the hub's first child).
  useEffect(() => {
    if (!running || !interactive) return;
    const a = anchorRef.current;
    if (a && a.index === stepIndex && pathname !== a.path) {
      goTo(stepIndex + 1);
    }
  }, [running, interactive, pathname, stepIndex, goTo]);

  // Drive the active step: navigate (non-interactive only) if needed, then
  // locate the target (or auto-advance when it never appears). Deps are stable
  // except stepIndex/pathname/running, so this runs once per step.
  useEffect(() => {
    if (!running || !step) return;
    let cancelled = false;
    targetRef.current = null;
    setRect(null);

    // The tour itself only drives navigation for non-interactive steps. Hub
    // steps wait for the user to click the highlighted nav item.
    if (!interactive && step.route && step.route !== pathname) {
      router.push(step.route);
      return; // pathname change re-runs this effect
    }

    // No-target step → centered card, no DOM lookup.
    if (!step.target) return;

    const targetSel = step.target;
    void (async () => {
      const el = await waitForElement(`[data-tour="${targetSel}"]`);
      if (cancelled) return;
      if (!el) {
        // Target absent (role-gated/conditional). Programmatic skip — no
        // history entry. For a hub, jump to the next hub; otherwise step on.
        if (interactive) {
          let j = stepIndex + 1;
          while (j < total && !steps[j].interactive) j++;
          setStep(j < total ? j : total - 1);
        } else if (stepIndex >= total - 1) {
          finish();
        } else {
          setStep(stepIndex + 1);
        }
        return;
      }
      targetRef.current = el;
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      window.setTimeout(() => {
        if (cancelled || !targetRef.current) return;
        const r = targetRef.current.getBoundingClientRect();
        setRect({ top: r.top, left: r.left, width: r.width, height: r.height });
      }, 240);
    })();

    return () => {
      cancelled = true;
    };
  }, [
    running,
    stepIndex,
    total,
    steps,
    step,
    interactive,
    pathname,
    router,
    setStep,
    finish,
  ]);

  // Keep the highlight aligned with the target on scroll/resize.
  useEffect(() => {
    if (!running || !rect) return;
    const update = () => {
      const el = targetRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      setRect({ top: r.top, left: r.left, width: r.width, height: r.height });
    };
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [running, rect]);

  // Esc closes the tour.
  useEffect(() => {
    if (!running) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") finish();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [running, finish]);

  if (!running || !step || typeof document === "undefined") return null;

  // ── Popover placement ──
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let popTop: number;
  let popLeft: number;
  // Which side of the target the card sits on — drives the connecting caret.
  let placement: "center" | "right" | "below" | "above" = "center";
  if (!step.target || !rect) {
    popTop = vh / 2 - 120;
    popLeft = vw / 2 - POP_W / 2;
  } else {
    // Prefer placing to the right of the target (sidebar items sit on the
    // left); fall back to below, then above.
    const rightOf = rect.left + rect.width + GAP;
    if (vw - rightOf > POP_W + GAP) {
      placement = "right";
      popLeft = rightOf;
      popTop = Math.min(Math.max(GAP, rect.top), vh - 230);
    } else {
      const below = rect.top + rect.height + GAP;
      const fitsBelow = vh - below > 230;
      placement = fitsBelow ? "below" : "above";
      popTop = fitsBelow ? below : Math.max(GAP, rect.top - 250);
      popLeft = Math.min(Math.max(GAP, rect.left), vw - POP_W - GAP);
    }
  }

  // Caret that visually connects the card to the exact element it describes.
  const caretCenterY = rect ? rect.top + rect.height / 2 : 0;
  const caretCenterX = rect ? rect.left + rect.width / 2 : 0;
  let caretCls = "";
  let caretStyle: React.CSSProperties = {};
  if (placement === "right") {
    caretCls = "border-l border-b";
    caretStyle = {
      left: -6,
      top: `clamp(16px, ${caretCenterY - popTop}px, calc(100% - 16px))`,
    };
  } else if (placement === "below") {
    caretCls = "border-l border-t";
    caretStyle = {
      top: -6,
      left: `clamp(16px, ${caretCenterX - popLeft}px, calc(100% - 16px))`,
    };
  } else if (placement === "above") {
    caretCls = "border-r border-b";
    caretStyle = {
      bottom: -6,
      left: `clamp(16px, ${caretCenterX - popLeft}px, calc(100% - 16px))`,
    };
  }

  const isLast = stepIndex >= total - 1;
  const canGoBack = history.length > 0;
  const pct = Math.round(((stepIndex + 1) / total) * 100);
  const pad2 = (n: number) => String(n).padStart(2, "0");

  // Dim + glow ring shadow (paints the spotlight "hole" visually).
  const ringShadow = [
    "0 0 0 9999px rgba(3, 7, 14, 0.82)",
    "0 0 0 1.5px oklch(from var(--primary) l c h / 0.9)",
    "0 0 28px 4px oklch(from var(--primary) l c h / 0.45)",
    "inset 0 0 0 1px oklch(from var(--primary) l c h / 0.35)",
  ].join(", ");

  const holeTop = rect ? rect.top - PAD : 0;
  const holeLeft = rect ? rect.left - PAD : 0;
  const holeW = rect ? rect.width + PAD * 2 : 0;
  const holeH = rect ? rect.height + PAD * 2 : 0;

  return createPortal(
    // Root is click-through (pointer-events-none) so the spotlight "hole" lets
    // clicks reach the real nav item underneath; each layer below opts back in.
    <div className="pointer-events-none fixed inset-0 z-[200]" aria-live="polite">
      {/* Dim + interaction layer */}
      {!rect ? (
        // Centered / measuring — full dim, click closes only on no-target steps.
        <div
          className="pointer-events-auto absolute inset-0"
          style={{ background: "rgba(3, 7, 14, 0.82)" }}
          onClick={(!canGoBack || isLast) && !step.target ? finish : undefined}
        />
      ) : (
        <>
          {/* Visual: spotlight hole + glow (never intercepts clicks). */}
          <div
            className="pointer-events-none fixed rounded-2xl transition-all duration-300 ease-out"
            style={{
              top: holeTop,
              left: holeLeft,
              width: holeW,
              height: holeH,
              boxShadow: ringShadow,
            }}
          />
          {interactive ? (
            // Hub: 4 capture panes AROUND the target leave the target itself
            // clickable so the user can click the real nav item.
            <>
              <div
                className="pointer-events-auto fixed left-0 right-0 top-0"
                style={{ height: Math.max(0, holeTop) }}
              />
              <div
                className="pointer-events-auto fixed bottom-0 left-0 right-0"
                style={{ top: holeTop + holeH }}
              />
              <div
                className="pointer-events-auto fixed left-0"
                style={{ top: holeTop, height: holeH, width: Math.max(0, holeLeft) }}
              />
              <div
                className="pointer-events-auto fixed right-0"
                style={{ top: holeTop, height: holeH, left: holeLeft + holeW }}
              />
            </>
          ) : (
            // Normal step: capture everything so the app underneath is inert.
            <div className="pointer-events-auto fixed inset-0" />
          )}
        </>
      )}

      {/* Coachmark card */}
      <div
        key={step.key}
        role="dialog"
        aria-label={step.title}
        className="pointer-events-auto fixed w-[348px] duration-200 animate-in fade-in slide-in-from-bottom-2"
        style={{ top: popTop, left: popLeft }}
      >
        <div className="relative">
          {/* Connecting caret — points at the exact highlighted element. */}
          {rect && placement !== "center" && (
            <span
              aria-hidden
              className={`absolute h-3 w-3 rotate-45 border-foreground/15 ${caretCls}`}
              style={{ ...caretStyle, background: "var(--card)" }}
            />
          )}

          {/* Solid, elevated "control panel" surface — deliberately a different
              material from the page's teal glass + the teal spotlight ring, so
              the coachmark reads as a distinct floating object. Teal is kept as
              a sharp accent only (rail / eyebrow chip / live step / CTA). */}
          <div
            className="relative overflow-hidden rounded-[18px] border border-foreground/[0.14] ring-1 ring-inset ring-foreground/[0.04]"
            style={{
              boxShadow:
                "inset 0 1px 0 0 oklch(from var(--foreground) l c h / 0.09), 0 2px 8px -2px rgba(0,0,0,0.55), 0 40px 80px -28px rgba(0,0,0,0.92)",
            }}
          >
            {/* Solid opaque base (the card renders in a portal outside the
                themed app-canvas, so we paint our own fill) + a refined navy
                gradient lit from above for depth. Stops page text from bleeding
                through and keeps the surface premium, not flat-black. */}
            <div aria-hidden className="absolute inset-0 bg-background" />
            <div
              aria-hidden
              className="absolute inset-0"
              style={{
                background:
                  "linear-gradient(158deg, oklch(from var(--card) calc(l + 0.055) c h) 0%, var(--card) 50%, oklch(from var(--card) calc(l - 0.03) c h) 100%)",
              }}
            />
            {/* faint top-left key light (neutral — keeps the panel distinct
                from the teal spotlight) */}
            <div
              aria-hidden
              className="pointer-events-none absolute -left-10 -top-12 h-32 w-44 rounded-full opacity-70 blur-2xl"
              style={{
                background: "oklch(from var(--foreground) l c h / 0.07)",
              }}
            />

            {/* top-edge progress rail (functional + premium) */}
            <div className="absolute inset-x-0 top-0 z-10 h-[3px] bg-foreground/10">
              <div
                className="h-full bg-brand-gradient shadow-[0_0_10px_0_oklch(from_var(--primary)_l_c_h_/_0.7)] transition-all duration-300 ease-out"
                style={{ width: `${pct}%` }}
              />
            </div>
            {/* neutral top sheen for depth */}
            <span
              aria-hidden
              className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-foreground/[0.05] to-transparent"
            />

            <div className="relative p-5 pt-[18px]">
              {/* header */}
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-2">
                  <span className="flex h-5 w-5 items-center justify-center rounded-md bg-primary/15 text-primary ring-1 ring-inset ring-primary/30">
                    <Sparkles className="h-3 w-3" />
                  </span>
                  <span className="text-[10px] font-semibold uppercase tracking-[0.2em] text-foreground/70">
                    Guided tour
                  </span>
                </span>
                <span className="font-mono text-[11px] tabular-nums">
                  <span className="font-semibold text-primary">
                    {pad2(stepIndex + 1)}
                  </span>
                  <span className="text-muted-foreground/40">
                    {" "}
                    / {pad2(total)}
                  </span>
                </span>
              </div>

              {/* divider */}
              <div className="mt-3 h-px bg-gradient-to-r from-foreground/15 via-foreground/[0.07] to-transparent" />

              <h3 className="mt-3.5 text-[16.5px] font-bold leading-tight tracking-tight">
                {step.title}
              </h3>
              <p className="mt-1.5 text-[13px] leading-relaxed text-foreground/80">
                {step.body}
              </p>

          {interactive ? (
            // Hub: a prominent CTA opens the section (no need to hit the live
            // nav item), with quieter Skip controls beneath.
            <div className="mt-4 space-y-2.5">
              <button
                onClick={enterSection}
                className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-brand-gradient text-[13px] font-semibold text-white shadow-sm transition hover:opacity-95"
              >
                <MousePointerClick className="h-4 w-4" />
                {step.cta ?? "Open"}
              </button>
              <div className="flex items-center justify-between">
                <button
                  onClick={finish}
                  className="text-[12px] font-medium text-muted-foreground/80 transition hover:text-foreground"
                >
                  Skip tour
                </button>
                <div className="flex items-center gap-2">
                  {canGoBack && (
                    <button
                      onClick={back}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-border/70 px-2.5 text-[12.5px] font-medium text-muted-foreground transition hover:bg-muted/60 hover:text-foreground"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      Back
                    </button>
                  )}
                  <button
                    onClick={skipSection}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border/70 px-3 text-[12.5px] font-medium text-muted-foreground transition hover:bg-muted/60 hover:text-foreground"
                  >
                    Skip section
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-4 flex items-center justify-between">
              <button
                onClick={finish}
                className="text-[12px] font-medium text-muted-foreground/80 transition hover:text-foreground"
              >
                Skip tour
              </button>
              <div className="flex items-center gap-2">
                {canGoBack && (
                  <button
                    onClick={back}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-border/70 px-2.5 text-[12.5px] font-medium text-muted-foreground transition hover:bg-muted/60 hover:text-foreground"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    Back
                  </button>
                )}
                <button
                  onClick={goNext}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-brand-gradient px-3.5 text-[12.5px] font-semibold text-white shadow-sm transition hover:opacity-95"
                >
                  {isLast ? "Finish" : "Next"}
                  {!isLast && <ArrowRight className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>
          )}
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
