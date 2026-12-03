// The intake form's access step (parity spec §4): how the client gives the
// platform's neutral access address (PLATFORM_ACCESS_EMAIL) access to Google
// Business Profile, Google Ads, Analytics and Search Console. No address set →
// no steps (the form never shows a house agency's address or a placeholder).
import { platformAccessEmail } from "@/lib/platform/access-email";

export type AccessStep = { key: "gbp" | "ads" | "ga" | "gsc"; title: string; steps: string[] };

export function intakeAccessSteps(email: string | null = platformAccessEmail()): AccessStep[] {
  if (!email) return [];
  return [
    {
      key: "gbp",
      title: "Google Business Profile",
      steps: [
        "Open your Business Profile and go to Business Profile settings → People and access.",
        `Add ${email} as a Manager.`,
      ],
    },
    {
      key: "ga",
      title: "Google Analytics (GA4)",
      steps: ["Open Google Analytics → Admin → Property access management.", `Add ${email} with Viewer access.`],
    },
    {
      key: "gsc",
      title: "Google Search Console",
      steps: ["Open Search Console → Settings → Users and permissions.", `Add ${email} as a Restricted user.`],
    },
    {
      key: "ads",
      title: "Google Ads and Local Services Ads",
      steps: [
        "Send us your 10-digit Google Ads customer id; we'll send a link request from our manager account.",
        "In Google Ads, open Admin → Access and security → Managers and accept the request.",
      ],
    },
  ];
}
