import { cn } from "@/lib/utils";

type Conn = { label: string; set: boolean };

export function ConnectionDots({
  ga,
  gads,
  fb,
  lsa,
  ghl,
}: {
  ga: string | null;
  gads: string | null;
  fb: string | null;
  lsa: string | null;
  ghl: string | null;
}) {
  const conns: Conn[] = [
    { label: "GA", set: !!ga },
    { label: "GAds", set: !!gads },
    { label: "FB", set: !!fb },
    { label: "LSA", set: !!lsa },
    { label: "GHL", set: !!ghl },
  ];
  return (
    <div className="flex items-center gap-2">
      {conns.map((c) => (
        <div key={c.label} className="flex flex-col items-center gap-0.5">
          <span
            className={cn(
              "h-1.5 w-1.5 rounded-full",
              c.set
                ? "bg-emerald-400 shadow-[0_0_4px_rgba(52,211,153,0.6)]"
                : "ring-1 ring-inset ring-muted-foreground/40"
            )}
            aria-label={`${c.label} ${c.set ? "set" : "missing"}`}
          />
          <span className="text-[9px] uppercase tracking-wide text-muted-foreground/70">
            {c.label}
          </span>
        </div>
      ))}
    </div>
  );
}
