import {
  BarChart3,
  Compass,
  Facebook,
  FolderOpen,
  Grid3x3,
  LayoutDashboard,
  MapPin,
  Megaphone,
  Phone,
  Sheet,
  Star,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

type ChipColor =
  | "orange"
  | "sky"
  | "indigo"
  | "violet"
  | "emerald"
  | "amber"
  | "cyan"
  | "blue"
  | "green"
  | "yellow"
  | "fuchsia";

type Chip = {
  label: string;
  value: string | null | undefined;
  Icon: LucideIcon;
  color: ChipColor;
};

const COLOR_CLASSES: Record<ChipColor, { bg: string; icon: string }> = {
  orange: { bg: "bg-orange-500/15 ring-orange-500/35", icon: "text-orange-400" },
  sky: { bg: "bg-sky-500/15 ring-sky-500/35", icon: "text-sky-400" },
  indigo: { bg: "bg-indigo-500/15 ring-indigo-500/35", icon: "text-indigo-300" },
  violet: { bg: "bg-violet-500/15 ring-violet-500/35", icon: "text-violet-300" },
  emerald: { bg: "bg-emerald-500/15 ring-emerald-500/35", icon: "text-emerald-300" },
  amber: { bg: "bg-amber-500/15 ring-amber-500/35", icon: "text-amber-300" },
  cyan: { bg: "bg-cyan-500/15 ring-cyan-500/35", icon: "text-cyan-300" },
  blue: { bg: "bg-blue-500/15 ring-blue-500/35", icon: "text-blue-300" },
  green: { bg: "bg-green-500/15 ring-green-500/35", icon: "text-green-300" },
  yellow: { bg: "bg-yellow-500/15 ring-yellow-500/35", icon: "text-yellow-300" },
  fuchsia: { bg: "bg-fuchsia-500/15 ring-fuchsia-500/35", icon: "text-fuchsia-300" },
};

export function ConnectionDots({
  ga,
  gads,
  fb,
  lsa,
  ghl,
  geogrids,
  geogridLinks,
  swydo,
  drive,
  sheet,
  review,
  adviceLocal,
}: {
  ga: string | null;
  gads: string | null;
  fb: string | null;
  lsa: string | null;
  ghl: string | null;
  geogrids?: string | null;
  geogridLinks?: string | null;
  swydo?: string | null;
  drive?: string | null;
  sheet?: string | null;
  review?: string | null;
  adviceLocal?: string | null;
}) {
  const all: Chip[] = [
    { label: "Google Analytics", value: ga, Icon: BarChart3, color: "orange" },
    { label: "Google Ads", value: gads, Icon: Megaphone, color: "sky" },
    { label: "Facebook Ads", value: fb, Icon: Facebook, color: "indigo" },
    { label: "Local Service Ads", value: lsa, Icon: MapPin, color: "violet" },
    { label: "GoHighLevel", value: ghl, Icon: Phone, color: "emerald" },
    // Either geogrids ID or geogrid_links present counts as "geogrid set".
    {
      label: "Geogrids",
      value: geogrids || geogridLinks,
      Icon: Grid3x3,
      color: "amber",
    },
    { label: "Swydo dashboard", value: swydo, Icon: LayoutDashboard, color: "cyan" },
    { label: "Client Drive", value: drive, Icon: FolderOpen, color: "blue" },
    { label: "Client Sheet", value: sheet, Icon: Sheet, color: "green" },
    { label: "Reviews", value: review, Icon: Star, color: "yellow" },
    { label: "AdviceLocal", value: adviceLocal, Icon: Compass, color: "fuchsia" },
  ];

  const active = all.filter((c) => !!c.value?.toString().trim());

  if (active.length === 0) {
    return (
      <span className="text-[11px] italic text-muted-foreground/50">
        No integrations
      </span>
    );
  }

  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      {active.map(({ label, Icon, color }) => {
        const cls = COLOR_CLASSES[color];
        return (
          <div
            key={label}
            title={label}
            className={cn(
              "h-8 w-8 rounded-full flex items-center justify-center ring-1 ring-inset",
              cls.bg
            )}
          >
            <Icon className={cn("h-3.5 w-3.5", cls.icon)} />
          </div>
        );
      })}
    </div>
  );
}
