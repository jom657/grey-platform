import { ServiceCode } from "@prisma/client";

// ---------------------------------------------------------------------------
// Onboarding step catalog
//
// Pure config (no DB). Maps each purchased ServiceCode to the wizard steps a
// client must complete. The wizard resolves the client's services into an
// ordered, de-duplicated step list via `resolveSteps`.
//
// Fields here mirror the agency's external per-service onboarding forms
// (onboarding.magnetmarketingseo.com/{seo,web,fb,google,lsa}). Shared basics
// (business name, website, goals, brand) live in COMMON_STEPS so we don't ask
// twice; service steps carry only the fields unique to that form.
//
// Common front-page field keys reuse the FRONT_PAGE_FIELDS names from
// /api/ext/projects/[id]/overview so `completeOnboarding` can project them
// straight into ProjectOverview.sectionData.frontPage.
//
// v1 collects NO credentials — account/login access uses the `grant-access`
// field type (instructions + a confirmation toggle) or an access-notes
// textarea. Never a password field.
// ---------------------------------------------------------------------------

// Email the client adds as a user when granting platform access. Adjust to the
// agency's real access mailbox / MCC if different.
export const AGENCY_ACCESS_EMAIL = "access@magnetmarketingseo.com";

// Billing cadence is FIXED per service (not per client) — a recurring retainer
// (MONTHLY) or a one-off project (ONE_TIME). It lives here as the single source
// of truth and is derived everywhere; it is never stored on ProjectService.
export type BillingCadence = "MONTHLY" | "ONE_TIME";

// Human-friendly labels + blurbs + cadence for each ServiceCode. Used by the
// in-app service picker (Project Settings), the client "Your plan" card, and any
// other surface that lists services. Keep in sync with the ServiceCode enum —
// every code must have an entry.
export const SERVICE_META: Record<
  ServiceCode,
  { label: string; blurb: string; cadence: BillingCadence }
> = {
  SEO: { label: "SEO", blurb: "Organic search growth + content.", cadence: "MONTHLY" },
  LOCAL_SEO: { label: "Local SEO", blurb: "Map pack + local rankings.", cadence: "MONTHLY" },
  GBP: { label: "Google Business Profile", blurb: "Profile management + posts.", cadence: "MONTHLY" },
  PPC_GOOGLE: { label: "Google Ads", blurb: "Paid search campaigns.", cadence: "MONTHLY" },
  LSA: { label: "Local Services Ads", blurb: "Google Guaranteed lead ads.", cadence: "MONTHLY" },
  META_ADS: { label: "Social Media Management", blurb: "Facebook / Instagram content + ads.", cadence: "MONTHLY" },
  WEB_DESIGN: { label: "Website Design", blurb: "New build or redesign.", cadence: "ONE_TIME" },
  BRAND_LOGO: { label: "Brand & Logo", blurb: "Logo + brand identity design.", cadence: "ONE_TIME" },
};

// Cadence for a service code. Fixed per service — see BillingCadence above.
export function serviceCadence(code: ServiceCode): BillingCadence {
  return SERVICE_META[code].cadence;
}

export type FieldType =
  | "text"
  | "textarea"
  | "url"
  | "select"
  | "multiselect"
  | "boolean"
  | "date"
  | "file"
  | "grant-access";

export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  placeholder?: string;
  help?: string;
  required?: boolean;
  /** for select / multiselect */
  options?: string[];
  /** grant-access only — ordered instructions the client follows */
  instructions?: string[];
  /** grant-access only — the email/account to grant access to */
  grantTo?: string;
  /** Shared-concept token. Fields across different forms that ask the same
   *  thing carry the same `link` — the wizard keeps them in sync (fill one and
   *  the others auto-populate), so the client never answers a duplicate twice.
   *  The field still renders in every form, so a solo subscriber still sees it.
   *  Links only kick in when 2+ of the linked fields are actually present. */
  link?: string;
}

export interface StepDef {
  /** stable key persisted in OnboardingStepState.stepKey — never change once shipped */
  key: string;
  title: string;
  description?: string;
  fields: FieldDef[];
}

// Steps every client sees, regardless of services purchased.
export const COMMON_STEPS: StepDef[] = [
  {
    key: "business-basics",
    title: "Business basics",
    description: "The essentials so we can set up your account correctly.",
    fields: [
      { key: "companyName", label: "Business name", type: "text", required: true, placeholder: "—" },
      { key: "clientName", label: "Your name", type: "text", placeholder: "—", link: "contactName" },
      { key: "website", label: "Website", type: "url", placeholder: "—" },
      { key: "businessPhone", label: "Business phone", type: "text", placeholder: "—" },
      { key: "businessEmail", label: "Best contact email", type: "text", placeholder: "—" },
      { key: "businessAddress", label: "Business address", type: "text", placeholder: "—" },
      { key: "serviceArea", label: "Service area", type: "text", placeholder: "—", link: "serviceArea" },
      {
        key: "businessDescription",
        label: "Briefly describe your business — what do you offer?",
        type: "textarea",
        link: "offering",
      },
    ],
  },
  {
    key: "goals",
    title: "Your goals",
    description: "What does a win look like for you over the next few months?",
    fields: [
      {
        key: "primaryGoal",
        label: "Main goal from working with us",
        type: "textarea",
        placeholder: "More leads, more bookings, brand awareness…",
      },
      {
        key: "targetAudience",
        label: "Who is your ideal/target customer?",
        type: "textarea",
        placeholder: "e.g. Homeowners 35–65 in the East Valley needing roof repair or replacement",
        link: "idealCustomer",
      },
      { key: "competitors", label: "Top 2–3 competitor website URLs", type: "textarea", link: "competitors" },
    ],
  },
  {
    key: "brand",
    title: "Brand & voice",
    description: "So everything we create looks and sounds like you.",
    fields: [
      { key: "logo", label: "Logo file", type: "file", help: "PNG/SVG preferred. Paste a shareable link." },
      { key: "brandColors", label: "Brand colors (hex codes if possible)", type: "text", placeholder: "#0B5FFF, #FFB800" },
      { key: "brandFonts", label: "Brand fonts", type: "text" },
      { key: "toneOfVoice", label: "Tone of voice", type: "textarea", placeholder: "Friendly and professional, no jargon…" },
      { key: "brandNotes", label: "Anything else about your brand?", type: "textarea" },
    ],
  },
];

// Shared search access reused by every organic-search service so it appears
// once when a client buys SEO + Local SEO together.
const SEARCH_CONSOLE_ACCESS: StepDef = {
  key: "search-access",
  title: "Grant search access",
  description: "Read-only access lets us track rankings and traffic — no passwords needed.",
  fields: [
    {
      key: "gscAccess",
      label: "Google Search Console",
      type: "grant-access",
      grantTo: AGENCY_ACCESS_EMAIL,
      instructions: [
        "Open Google Search Console → Settings → Users and permissions.",
        `Add ${AGENCY_ACCESS_EMAIL} as a Full user.`,
        "Toggle below once you've added us.",
      ],
    },
    {
      key: "gaAccess",
      label: "Google Analytics (GA4)",
      type: "grant-access",
      grantTo: AGENCY_ACCESS_EMAIL,
      instructions: [
        "Open Google Analytics → Admin → Property access management.",
        `Add ${AGENCY_ACCESS_EMAIL} with Viewer access.`,
        "Toggle below once you've added us.",
      ],
    },
  ],
};

// Shared "grant Google Business Profile access" step (SEO + Local SEO + GBP).
const GBP_ACCESS_FIELD: FieldDef = {
  key: "gbpAccess",
  label: "Grant Google Business Profile manager access",
  type: "grant-access",
  grantTo: AGENCY_ACCESS_EMAIL,
  instructions: [
    "Open your Google Business Profile → Business Profile settings → People and access.",
    `Add ${AGENCY_ACCESS_EMAIL} as a Manager.`,
    "Toggle below once you've added us.",
  ],
};

export const SERVICE_STEPS: Record<ServiceCode, StepDef[]> = {
  // ── SEO (onboarding.magnetmarketingseo.com/seo) ──
  SEO: [
    {
      key: "seo-profile",
      title: "Business profile",
      description: "Helps us size the opportunity and prioritize.",
      fields: [
        {
          key: "seoAnnualRevenue",
          label: "Annual revenue",
          type: "select",
          options: ["< $250k", "$250k–$500k", "$500k–$1M", "$1M–$5M", "$5M+"],
        },
        { key: "seoProfitMargin", label: "Average profit margin %", type: "text", placeholder: "e.g. 30%" },
        {
          key: "seoCompanySize",
          label: "Company size",
          type: "select",
          options: ["1–5", "6–20", "21–50", "51–200", "200+"],
        },
        { key: "seoCurrentCrm", label: "Current CRM", type: "text", placeholder: "e.g. HighLevel, HubSpot, none", link: "crm" },
        { key: "seoAvgSaleValue", label: "Average sale value", type: "text", placeholder: "$" },
      ],
    },
    {
      key: "seo-marketing",
      title: "Marketing & content",
      fields: [
        { key: "seoCollectsContacts", label: "Do you currently collect customers' emails & phone numbers?", type: "boolean" },
        { key: "seoRunsOffers", label: "Do you currently run frequent special offers?", type: "boolean" },
        { key: "seoHasExtraContent", label: "Do you have additional content not already on your website?", type: "boolean" },
        { key: "seoAiReviewReplies", label: "Want us to use AI to respond to your reviews?", type: "boolean" },
        { key: "seoRepostReviews", label: "Want us to post your 5-star reviews on your social media?", type: "boolean" },
        { key: "seoRepostGbpPosts", label: "Want us to re-post your Google Business Profile posts?", type: "boolean" },
      ],
    },
    {
      key: "seo-access",
      title: "Grant access",
      description: "So we can manage your profiles. Share links/usernames only — never passwords.",
      fields: [
        GBP_ACCESS_FIELD,
        {
          key: "seoWebsiteAccess",
          label: "Website / CMS access",
          type: "grant-access",
          grantTo: AGENCY_ACCESS_EMAIL,
          instructions: [
            "Add us as an admin user on your website CMS (e.g. WordPress).",
            `Use ${AGENCY_ACCESS_EMAIL} where an email is required.`,
            "Toggle below once you've added us (or describe access in notes).",
          ],
        },
        {
          key: "seoDirectoryNotes",
          label: "Business directories (Yelp, etc.)",
          type: "textarea",
          help: "List your main directory profiles + how we can manage them. Please don't paste passwords.",
        },
        {
          key: "seoDomainHostingNotes",
          label: "Domain registrar & hosting",
          type: "textarea",
          help: "Tell us who hosts your site / registers your domain so we can request access. No passwords.",
        },
      ],
    },
    SEARCH_CONSOLE_ACCESS,
  ],

  // ── Local SEO (no dedicated form — minimal extras + shared access) ──
  LOCAL_SEO: [
    {
      key: "local-seo",
      title: "Local SEO",
      fields: [
        { key: "localServiceAreas", label: "Service areas / neighborhoods", type: "textarea", required: true },
        { key: "localCategories", label: "Business categories", type: "text", placeholder: "Primary + secondary categories" },
      ],
    },
    { key: "gbp-access", title: "Grant Business Profile access", fields: [GBP_ACCESS_FIELD] },
    SEARCH_CONSOLE_ACCESS,
  ],

  // ── Google Business Profile ──
  GBP: [
    {
      key: "gbp",
      title: "Google Business Profile",
      fields: [
        { key: "gmbUrl", label: "Google Business Profile URL", type: "url", link: "gbpUrl" },
        GBP_ACCESS_FIELD,
      ],
    },
  ],

  // ── Google Ads (onboarding.magnetmarketingseo.com/google) ──
  PPC_GOOGLE: [
    {
      key: "ppc-account",
      title: "Google Ads account",
      fields: [
        { key: "ppcHasAccount", label: "Do you have a Google Ads account?", type: "boolean" },
        {
          key: "ppcAccountId",
          label: "Google Ads Account ID (if you have one)",
          type: "text",
          help: "Top-right corner under your email once you log in to the Ads dashboard.",
        },
        { key: "ppcLandingPage", label: "Landing page (if you have one)", type: "url" },
      ],
    },
    {
      key: "ppc-campaign",
      title: "Campaign details",
      fields: [
        { key: "ppcMonthlyBudget", label: "Monthly budget for Google Ads", type: "text", placeholder: "$1,500" },
        {
          key: "ppcLeadPreference",
          label: "Do you prefer phone calls or form submissions?",
          type: "select",
          options: ["Phone calls", "Form submissions", "Both"],
        },
        { key: "ppcTargetAreas", label: "Target areas you want to run ads for", type: "textarea" },
        { key: "ppcQualifyQuestions", label: "What should we ask to qualify leads?", type: "textarea" },
        { key: "ppcLeadPhone", label: "Phone number we can send calls to", type: "text", link: "leadPhone" },
        { key: "ppcLeadEmails", label: "Email(s) to forward lead form submissions to", type: "text" },
        { key: "ppcAdSchedule", label: "What days/times (and timezone) should we run ads?", type: "textarea" },
        { key: "ppcPromote", label: "Services/products to promote with your ads", type: "textarea" },
        { key: "ppcOffers", label: "Offers we can put on the ads", type: "textarea" },
        { key: "ppcAvoid", label: "Services/products (or keywords) to avoid", type: "textarea" },
        { key: "ppcCrm", label: "What CRM are you using?", type: "text", link: "crm" },
        { key: "ppcCrmIntegration", label: "CRM integration notes (if needed)", type: "textarea" },
      ],
    },
    {
      key: "ppc-access",
      title: "Grant Google Ads access",
      fields: [
        {
          key: "googleAdsAccess",
          label: "Google Ads access",
          type: "grant-access",
          grantTo: AGENCY_ACCESS_EMAIL,
          instructions: [
            "Open Google Ads → Admin → Access and security.",
            `Invite ${AGENCY_ACCESS_EMAIL} (or accept our manager-account link request).`,
            "Toggle below once access is granted.",
          ],
        },
        {
          key: "ppcHostingNotes",
          label: "Hosting / landing-page access",
          type: "textarea",
          help: "Tell us who hosts your site (e.g. Namecheap, GoDaddy) so we can request access. No passwords.",
        },
      ],
    },
  ],

  // ── Local Services Ads (onboarding.magnetmarketingseo.com/lsa) ──
  LSA: [
    {
      key: "lsa",
      title: "Local Services Ads",
      fields: [
        { key: "lsaOwnerName", label: "Business owner name", type: "text", required: true, link: "contactName" },
        { key: "lsaGmbLink", label: "Google Business Profile link", type: "url", required: true, link: "gbpUrl" },
        { key: "lsaYearStarted", label: "What year did your company start?", type: "text" },
        { key: "lsaFieldWorkers", label: "How many field workers do you have?", type: "text" },
        { key: "lsaServices", label: "What services do you want leads for?", type: "text", required: true },
        { key: "lsaDriveRadius", label: "How far are you willing to drive for leads?", type: "text" },
        { key: "lsaLeadPhone", label: "What phone number should we send leads to?", type: "text", required: true, link: "leadPhone" },
        { key: "lsaLicenseNumber", label: "License number", type: "text", required: true },
        { key: "lsaLicenseExpiration", label: "License expiration date", type: "date" },
        { key: "lsaInsurance", label: "Proof of insurance", type: "file", help: "Paste a shareable link to a copy of your insurance." },
      ],
    },
    {
      key: "lsa-access",
      title: "Grant LSA access",
      fields: [
        {
          key: "lsaAccess",
          label: "Local Services Ads access",
          type: "grant-access",
          grantTo: AGENCY_ACCESS_EMAIL,
          instructions: [
            "Open your Local Services Ads account → Settings → Account access.",
            `Add ${AGENCY_ACCESS_EMAIL} as a manager.`,
            "Toggle below once you've added us.",
          ],
        },
      ],
    },
  ],

  // ── Social media management (onboarding.magnetmarketingseo.com/fb) ──
  META_ADS: [
    {
      key: "social-basics",
      title: "Social media basics",
      fields: [
        {
          key: "socialPlatforms",
          label: "Which platforms do you want us to manage?",
          type: "multiselect",
          required: true,
          options: ["Facebook", "Instagram", "YouTube", "TikTok", "LinkedIn", "X (Twitter)"],
        },
        { key: "socialIndustry", label: "What industry are you in?", type: "text" },
      ],
    },
    {
      key: "social-vision",
      title: "Vision & goals",
      fields: [
        { key: "socialWhy", label: "What's your company's “why”?", type: "textarea", link: "mission" },
        { key: "socialBrandPromise", label: "What's your brand promise?", type: "textarea" },
        { key: "socialCoreValues", label: "Top 3 core values", type: "textarea" },
        { key: "socialVipProgram", label: "Do you have a VIP / membership program?", type: "boolean" },
        { key: "socialVipPerks", label: "VIP perks & pricing rules", type: "textarea" },
        { key: "socialPriorityJobs", label: "High-priority jobs/services to push", type: "textarea" },
        { key: "socialFinancing", label: "Financing options?", type: "textarea" },
        { key: "socialGuarantees", label: "Standard guarantees & warranties", type: "textarea", link: "guarantees" },
      ],
    },
    {
      key: "social-voice",
      title: "Brand voice",
      fields: [
        { key: "socialCustomersLove", label: "What do customers already love about you?", type: "textarea" },
        { key: "socialDifferentiator", label: "What makes you genuinely different?", type: "textarea", link: "whyDifferent" },
        {
          key: "socialVoiceVibes",
          label: "Pick the vibes for your voice",
          type: "multiselect",
          options: ["Friendly", "Professional", "Bold", "Playful", "Authoritative", "Inspirational", "Down-to-earth"],
        },
        { key: "socialLocalCompetitors", label: "Top 1–2 local competitors", type: "textarea", link: "competitors" },
        { key: "socialCertifications", label: "Certifications, licenses, awards", type: "textarea", link: "awards" },
        {
          key: "socialContentTypes",
          label: "What kind of content do you want?",
          type: "multiselect",
          options: ["Educational tips", "Promotional", "Behind-the-scenes", "Customer testimonials", "Reels / short video", "Company culture"],
        },
        { key: "socialOnCamera", label: "Open to being on camera for Reels?", type: "boolean" },
      ],
    },
    {
      key: "social-visuals",
      title: "Visuals",
      fields: [
        { key: "socialBrandDeck", label: "Brand deck (if you have one)", type: "file", help: "Paste a shareable link." },
        { key: "socialAiEmployees", label: "Want realistic AI-generated employee images?", type: "boolean" },
        { key: "socialUniformRefs", label: "Uniform & vehicle reference photos", type: "file", help: "Paste a shareable link." },
      ],
    },
    {
      key: "social-ops",
      title: "Collaboration & ops",
      fields: [
        { key: "socialMarketingContact", label: "Primary marketing contact", type: "text", link: "contactName" },
        {
          key: "socialUploadFrequency",
          label: "How often will your team upload raw content?",
          type: "select",
          options: ["Daily", "A few times a week", "Weekly", "Monthly", "As available"],
        },
        {
          key: "socialPrimaryCta",
          label: "Preferred primary CTA",
          type: "select",
          options: ["Call", "Message us", "Book / schedule", "Visit website", "Buy online"],
        },
        { key: "socialInboundHandling", label: "How should inbound messages be handled?", type: "textarea" },
        {
          key: "socialNegativeComments",
          label: "How should we handle negative comments?",
          type: "select",
          options: ["Delete them", "Escalate to me first"],
        },
      ],
    },
  ],

  // ── Website build (onboarding.magnetmarketingseo.com/web) ──
  WEB_DESIGN: [
    {
      key: "web-story",
      title: "Your brand story",
      fields: [
        { key: "webBrandStory", label: "How and why did you start this business?", type: "textarea" },
        { key: "webMission", label: "What's your mission or core purpose?", type: "textarea", link: "mission" },
        { key: "webTagline", label: "Tagline, slogan, or motto (if any)", type: "text" },
        { key: "webBrandWords", label: "3–5 words you'd use to describe your brand", type: "text" },
      ],
    },
    {
      key: "web-services",
      title: "Services & audience",
      fields: [
        { key: "webServices", label: "What services do you offer?", type: "textarea", link: "offering" },
        { key: "webIdealCustomer", label: "Who is your ideal customer?", type: "text", link: "idealCustomer" },
        { key: "webCustomerProblem", label: "The #1 problem your customer faces that you solve", type: "text" },
        { key: "webServiceAreas", label: "What areas do you serve?", type: "text", link: "serviceArea" },
        {
          key: "webPrimaryCta",
          label: "The #1 action you want visitors to take",
          type: "select",
          options: ["Call", "Fill out a form", "Book / schedule online", "Buy online", "Other"],
        },
        { key: "webGuarantees", label: "Guarantees, warranties, or unique policies", type: "textarea", link: "guarantees" },
        { key: "webPromos", label: "Special offers, discounts, or seasonal promos", type: "textarea" },
      ],
    },
    {
      key: "web-content",
      title: "Content & credibility",
      fields: [
        { key: "webFounded", label: "When was it founded?", type: "date" },
        { key: "webProducts", label: "Specific products/brands you use", type: "textarea" },
        { key: "webPartnerships", label: "Official partnerships with manufacturers/suppliers", type: "textarea" },
        { key: "webTrustBadges", label: "Trust badges we can include (link)", type: "text" },
        { key: "webWhyChoose", label: "Why should someone choose you over competitors?", type: "textarea", link: "whyDifferent" },
        { key: "webProjectPhotos", label: "Photos of completed projects (link)", type: "file", help: "Paste a shareable link." },
        { key: "webOwnerPhotos", label: "Owner/partner photos for the About Us section (link)", type: "file", help: "Paste a shareable link." },
        { key: "webMethods", label: "Specialized methods or techniques you use", type: "textarea" },
        { key: "webTools", label: "Advanced tools or technology you use", type: "textarea" },
        { key: "webQuality", label: "How do you ensure high quality on each project?", type: "textarea" },
        { key: "webEcoFriendly", label: "Eco-friendly or sustainable practices", type: "textarea" },
        { key: "webAssociations", label: "Professional industry associations", type: "textarea" },
        { key: "webApprovedVendor", label: "Approved contractor or vendor?", type: "textarea" },
      ],
    },
    {
      key: "web-look",
      title: "Look & feel",
      fields: [
        { key: "webLikes", label: "Websites or designs you like", type: "textarea" },
        { key: "webFeel", label: "How would you like your website to feel?", type: "text" },
      ],
    },
    {
      key: "web-social-seo",
      title: "Social & SEO",
      fields: [
        { key: "webFacebookUrl", label: "Facebook URL", type: "url" },
        { key: "webInstagramUrl", label: "Instagram URL", type: "url" },
        { key: "webTwitterUrl", label: "Twitter / X URL", type: "url" },
        { key: "webYoutubeUrl", label: "YouTube URL", type: "url" },
        { key: "webLinkedinUrl", label: "LinkedIn URL", type: "url" },
        { key: "webKeywords", label: "Specific keywords you'd like to rank for", type: "textarea" },
      ],
    },
    {
      key: "web-trust",
      title: "Trust & notes",
      fields: [
        { key: "webLicensedInsured", label: "Are you licensed, bonded, and insured?", type: "boolean" },
        { key: "webAwards", label: "Awards, recognitions, or community honors", type: "textarea", link: "awards" },
        { key: "webNotes", label: "Notes and comments", type: "textarea" },
        {
          key: "webSiteAccess",
          label: "Website / hosting access",
          type: "grant-access",
          grantTo: AGENCY_ACCESS_EMAIL,
          instructions: [
            "Add us as an admin user on your CMS and/or hosting once it exists.",
            `Use ${AGENCY_ACCESS_EMAIL} where an email is required.`,
            "Toggle below once shared (or describe access in notes).",
          ],
        },
      ],
    },
  ],

  // ── Brand & logo (no dedicated form) ──
  BRAND_LOGO: [
    {
      key: "brand-logo",
      title: "Brand & logo design",
      fields: [
        { key: "logoRequirements", label: "What do you need designed?", type: "textarea", placeholder: "New logo, refresh, brand kit…" },
        { key: "existingAssets", label: "Existing assets (link)", type: "file", help: "Paste a shareable link." },
        { key: "styleReferences", label: "Styles / brands you like", type: "textarea" },
      ],
    },
  ],
};

// Stable order in which services contribute their steps. Also the single source
// of truth for display order on every surface that lists services (team picker,
// client "Your plan" card, add-a-service dialog).
export const SERVICE_ORDER: ServiceCode[] = [
  ServiceCode.SEO,
  ServiceCode.LOCAL_SEO,
  ServiceCode.GBP,
  ServiceCode.PPC_GOOGLE,
  ServiceCode.LSA,
  ServiceCode.META_ADS,
  ServiceCode.WEB_DESIGN,
  ServiceCode.BRAND_LOGO,
];

/**
 * Resolve a client's purchased services into the ordered, de-duplicated list
 * of onboarding steps. Common steps always lead; shared steps (e.g. search
 * access, Business Profile access) appear once even when multiple services
 * include them.
 */
export function resolveSteps(codes: ServiceCode[]): StepDef[] {
  const seen = new Set<string>();
  const out: StepDef[] = [];
  const push = (step: StepDef) => {
    if (seen.has(step.key)) return;
    seen.add(step.key);
    out.push(step);
  };

  COMMON_STEPS.forEach(push);
  for (const code of SERVICE_ORDER) {
    if (!codes.includes(code)) continue;
    (SERVICE_STEPS[code] ?? []).forEach(push);
  }
  return out;
}

// A resolved section of steps, tagged with where it came from — the shared
// "General" basics or a specific purchased service. Lets the Forms tab show
// which service each form belongs to (SEO / Website Design / Google Ads / …).
export interface StepGroup {
  /** "common" for shared basics, otherwise the ServiceCode. */
  key: string;
  /** Display label — "General" or the service's SERVICE_META label. */
  label: string;
  steps: StepDef[];
}

// Same dedup + ordering as resolveSteps, but grouped by origin. A step shared
// across services is attributed to the first group that introduces it (General
// wins over any service; earlier services win over later ones).
export function resolveStepGroups(codes: ServiceCode[]): StepGroup[] {
  const seen = new Set<string>();
  const groups: StepGroup[] = [];

  const take = (steps: StepDef[]): StepDef[] => {
    const picked: StepDef[] = [];
    for (const s of steps) {
      if (seen.has(s.key)) continue;
      seen.add(s.key);
      picked.push(s);
    }
    return picked;
  };

  const common = take(COMMON_STEPS);
  if (common.length) groups.push({ key: "common", label: "General", steps: common });

  for (const code of SERVICE_ORDER) {
    if (!codes.includes(code)) continue;
    const steps = take(SERVICE_STEPS[code] ?? []);
    if (steps.length) groups.push({ key: code, label: SERVICE_META[code].label, steps });
  }
  return groups;
}
