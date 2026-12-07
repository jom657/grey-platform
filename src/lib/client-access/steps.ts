// Client-facing step text for each access row. Only the agency's own address appears; never a platform name.
import { formatManagerId } from "./targets";
import type { AccessItemKey, AccessTarget } from "./types";

export type AccessStepText = { title: string; steps: string[]; helpUrl: string | null; copyValue: string | null };

const TITLES: Record<AccessItemKey, string> = {
  GBP: "Google Business Profile",
  GSC: "Search Console",
  GA: "Google Analytics (GA4)",
  ADS: "Google Ads",
  WORDPRESS: "WordPress website",
};

export function accessSteps(target: AccessTarget): AccessStepText {
  const title = TITLES[target.item];
  if (target.kind === "waiting") {
    return { title, steps: ["Your agency is still setting this up. We'll show the steps here."], helpUrl: null, copyValue: null };
  }
  if (target.kind === "manager") {
    const id = formatManagerId(target.managerCustomerId);
    return {
      title,
      steps: [
        "Enter your 10-digit customer ID below, then in Google Ads open Admin → Access and security → Managers and accept the request from " +
          id +
          ".",
      ],
      helpUrl: "https://support.google.com/google-ads/answer/7459601",
      copyValue: id,
    };
  }
  const email = target.email;
  switch (target.item) {
    case "GBP":
      return {
        title,
        steps: ["Open your Business Profile and go to Business Profile settings → People and access.", `Add ${email} as a Manager.`],
        helpUrl: "https://support.google.com/business/answer/3403100",
        copyValue: email,
      };
    case "GSC":
      return {
        title,
        steps: ["Open Search Console → Settings → Users and permissions.", `Add ${email} as a Restricted user.`],
        helpUrl: "https://support.google.com/webmasters/answer/7687615",
        copyValue: email,
      };
    case "GA":
      return {
        title,
        steps: ["Open Google Analytics → Admin → Property access management.", `Add ${email} with Viewer access.`],
        helpUrl: "https://support.google.com/analytics/answer/9305788",
        copyValue: email,
      };
    case "ADS":
      return {
        title,
        steps: ["In Google Ads, open Admin → Access and security → Users.", `Invite ${email} with Read only access.`],
        helpUrl: "https://support.google.com/google-ads/answer/6372672",
        copyValue: email,
      };
    default:
      return {
        title,
        steps: [
          `In WordPress, open Users → Add New and add ${email} with the role Editor.`,
          "Then open that user's profile, create an Application Password named after your agency, and paste it below.",
        ],
        helpUrl: "https://make.wordpress.org/core/2020/11/05/application-passwords-integration-guide/",
        copyValue: email,
      };
  }
}
