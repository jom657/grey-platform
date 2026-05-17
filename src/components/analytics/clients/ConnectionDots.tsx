import {
  BarChart3,
  Facebook,
  MapPin,
  Megaphone,
  Phone,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

type ChipColor = "orange" | "sky" | "indigo" | "violet" | "emerald";

type Chip = {
  label: string;
  set: boolean;
  Icon: LucideIcon;
  color: ChipColor;
};

const COLOR_CLASSES: Record<
  ChipColor,
  { set: string; icon: string }
> = {
  orange: {
    set: "bg-orange-500/15 ring-orange-500/35",
    icon: "text-orange-400",
  },
  sky: {
    set: "bg-sky-500/15 ring-sky-500/35",
    icon: "text-sky-400",
  },
  indigo: {
    set: "bg-indigo-500/15 ring-indigo-500/35",
    icon: "text-indigo-300",
  },
  violet: {
    set: "bg-violet-500/15 ring-violet-500/35",
    icon: "text-violet-300",
  },
  emerald: {
    set: "bg-emerald-500/15 ring-emerald-500/35",
    icon: "text-emerald-300",
  },
};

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
  const chips: Chip[] = [
    { label: "Google Analytics", set: !!ga, Icon: BarChart3, color: "orange" },
    { label: "Google Ads", set: !!gads, Icon: Megaphone, color: "sky" },
    { label: "Facebook Ads", set: !!fb, Icon: Facebook, color: "indigo" },
    { label: "Local Service Ads", set: !!lsa, Icon: MapPin, color: "violet" },
    { label: "GoHighLevel", set: !!ghl, Icon: Phone, color: "emerald" },
  ];

  return (
    <div className="flex items-center gap-1.5">
      {chips.map(({ label, set, Icon, color }) => {
        const cls = COLOR_CLASSES[color];
        return (
          <div
            key={label}
            title={`${label} — ${set ? "configured" : "missing"}`}
            className={cn(
              "h-8 w-8 rounded-full flex items-center justify-center ring-1 ring-inset transition-colors",
              set
                ? cls.set
                : "bg-muted/15 ring-muted-foreground/15"
            )}
          >
            <Icon
              className={cn(
                "h-3.5 w-3.5 transition-opacity",
                set ? cls.icon : "text-muted-foreground/35"
              )}
            />
          </div>
        );
      })}
    </div>
  );
}
