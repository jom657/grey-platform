// The Clients page's line when one of the agency's own logins stopped working: one row per login,
// each linking to that row on Settings → Connected accounts (?focus=<service>).
import Link from "next/link";
import { CircleAlert } from "lucide-react";
import { settingsTabHref } from "@/lib/portal/settings-tabs";

export const LOGIN_NAMES: Record<string, string> = {
  GOOGLE_GBP: "Google Business Profile",
  GOOGLE_ADS: "Google Ads",
  GOOGLE_GMAIL: "Gmail",
  GOOGLE_DRIVE: "Google Drive",
  WHATSAPP: "WhatsApp",
  CALLRAIL: "CallRail",
  LSA_PORTAL: "LSA portal",
  META: "Facebook",
};

export function reconnectLines(services: string[]): { service: string; text: string; href: string }[] {
  return services.map((service) => ({
    service,
    text: `Your ${LOGIN_NAMES[service] ?? service} login needs reconnecting`,
    href: settingsTabHref("accounts", service),
  }));
}

export function ReconnectLoginsNotice({ services }: { services: string[] }) {
  const lines = reconnectLines(services);
  if (!lines.length) return null;
  return (
    <div className="space-y-2">
      {lines.map((l) => (
        <Link
          key={l.service}
          href={l.href}
          className="flex items-center gap-2 rounded-xl bg-rose-500/10 px-4 py-3 text-sm font-medium text-rose-700 ring-1 ring-inset ring-rose-500/25 transition-colors hover:bg-rose-500/15 dark:text-rose-300"
        >
          <CircleAlert className="h-4 w-4 shrink-0" />
          {l.text}
        </Link>
      ))}
    </div>
  );
}
