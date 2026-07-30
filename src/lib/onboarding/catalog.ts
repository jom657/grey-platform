import { ServiceCode } from "@prisma/client";

// ---------------------------------------------------------------------------
// Onboarding step + service catalog
//
// Pure config (no DB). Two layers:
//   1. ServiceCode (SEO / WEB / ADS) — the broad service. Drives the broad
//      onboarding form via SERVICE_STEPS.
//   2. Packages (SERVICE_PACKAGES) — priced tiers within a service. A package
//      carries a label + price and, for ADS, its own onboarding steps (PPC vs
//      LSA ask different things). SEO and WEB packages share their service's
//      one form — the package there is purely commercial (scope + price).
//
// The wizard resolves a client's purchased SELECTIONS ({ code, packageKey })
// into an ordered, de-duplicated step list via `resolveSteps`.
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

// Human-friendly labels + blurbs + cadence for each ServiceCode. Labels follow
// the public website's menu wording (SEO Services / Brand Services / Paid Ads).
// Used by the in-app service picker, the client "Your plan" card, and any other
// surface that lists services. Keep in sync with the ServiceCode enum — every
// code must have an entry.
export const SERVICE_META: Record<
  ServiceCode,
  {
    label: string;
    blurb: string;
    cadence: BillingCadence;
    /** Internal-only service — hidden from every client-facing surface (the
     *  self-serve "Add a service" picker + the client add server action). The
     *  team can still assign it on Project Settings. Clients never self-select
     *  it, but if the team assigns it the client still fills its onboarding
     *  form (identical to Web Design). */
    internalOnly?: boolean;
  }
> = {
  SEO: { label: "SEO Services", blurb: "Organic search growth + local rankings.", cadence: "MONTHLY" },
  WEB: { label: "Brand Services", blurb: "Website design + brand identity.", cadence: "ONE_TIME" },
  ADS: { label: "Paid Ads", blurb: "Google Ads + Local Services Ads.", cadence: "MONTHLY" },
  WEB_OWEN: {
    label: "Web Service - Whitelabel",
    blurb: "Website design + brand identity.",
    cadence: "ONE_TIME",
    internalOnly: true,
  },
};

// Cadence for a service code. Fixed per service — see BillingCadence above.
export function serviceCadence(code: ServiceCode): BillingCadence {
  return SERVICE_META[code].cadence;
}

// True for services that must never be offered to clients directly (self-serve
// picker + client add action). Team-only assignment surfaces ignore this.
export function isInternalService(code: ServiceCode): boolean {
  return SERVICE_META[code].internalOnly === true;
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

// Shared "grant Google Business Profile access" step.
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

// Local presence (map pack / GBP) folded into SEO — the old LOCAL_SEO + GBP
// services collapsed into SEO Services, so their unique fields live here.
const LOCAL_PRESENCE_STEP: StepDef = {
  key: "local-presence",
  title: "Local presence",
  fields: [
    {
      key: "localMoneyServices",
      label: "Which 3–5 services do you most want to rank for?",
      type: "textarea",
      help: "Your money services — the jobs you want the phone ringing for.",
    },
    {
      key: "localServiceAreas",
      label: "Which cities/areas do you want to rank in — in priority order?",
      type: "textarea",
      link: "serviceArea",
    },
    { key: "localCategories", label: "Business categories", type: "text", placeholder: "Primary + secondary categories" },
    { key: "gmbUrl", label: "Google Business Profile URL", type: "url", link: "gbpUrl" },
    {
      key: "localGbpVerified",
      label: "Do you already have a Google Business Profile? Is it verified?",
      type: "select",
      options: ["Yes, verified", "Yes, not verified yet", "No profile yet", "Not sure"],
      help: "We'll request manager access separately — never send passwords.",
    },
  ],
};

// ── SEO Services (organic + local) onboarding ──
const SEO_STEPS: StepDef[] = [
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
      {
        key: "seoPastWork",
        label: "Any past SEO work or agencies we should know about?",
        type: "textarea",
        help: "Old backlinks, penalties, prior optimization — good or bad.",
      },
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
  LOCAL_PRESENCE_STEP,
];

// ── Paid Ads: Pay-Per-Click (Google Ads) package steps ──
const ADS_PPC_STEPS: StepDef[] = [
  {
    key: "ppc-account",
    title: "Google Ads account",
    fields: [
      {
        key: "ppcHasAccount",
        label: "Do you already have a Google Ads account?",
        type: "boolean",
        help: "If so, share the 10-digit Customer ID below — we'll request access, not the password. If not, we'll create one.",
      },
      {
        key: "ppcAccountId",
        label: "Google Ads Account ID (if you have one)",
        type: "text",
        help: "The 10-digit Customer ID, top-right under your email once you log in to the Ads dashboard.",
      },
      {
        key: "ppcCallTracking",
        label: "We use call tracking numbers on ads — any objection?",
        type: "select",
        options: ["Fine", "Let's discuss"],
      },
      { key: "ppcLandingPage", label: "Do you have a landing page for ads, or should we build one?", type: "text" },
    ],
  },
  {
    key: "ppc-campaign",
    title: "Campaign details",
    fields: [
      { key: "ppcMonthlyBudget", label: "Monthly ad budget (spend, separate from management)", type: "text", placeholder: "$1,500" },
      {
        key: "ppcLeadPreference",
        label: "How do you want leads to reach you?",
        type: "select",
        options: ["Phone calls", "Form submissions", "Both"],
      },
      { key: "ppcTargetAreas", label: "What geographic areas should ads target?", type: "textarea", help: "May be tighter than your full service area — where do you most want jobs?" },
      { key: "ppcQualifyQuestions", label: "What should we ask to qualify a lead?", type: "textarea", help: "The questions on your form — e.g. type of service, property type, timeframe, ZIP." },
      { key: "ppcLeadPhone", label: "Phone number we should route tracked calls to", type: "text", link: "leadPhone" },
      { key: "ppcLeadEmails", label: "Email(s) — and/or CRM — where form leads should go", type: "text" },
      { key: "ppcAdSchedule", label: "When should ads run? (Days, times, and your timezone — or “all the time”.)", type: "textarea" },
      { key: "ppcPromote", label: "What services/products do you most want to promote?", type: "textarea" },
      { key: "ppcOffers", label: "What offer or hook should we feature?", type: "textarea", help: "Free inspection, seasonal special, financing, $X off — your best-converting angle." },
      { key: "ppcAvoid", label: "What services/products — or keywords — should we AVOID?", type: "textarea", help: "Jobs you don't want, or searches that waste spend." },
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
];

// ── Paid Ads: Local Service Ads package steps ──
const ADS_LSA_STEPS: StepDef[] = [
  {
    key: "lsa",
    title: "Local Services Ads",
    fields: [
      { key: "lsaOwnerName", label: "Business owner's legal name (for the background check)", type: "text", required: true, link: "contactName" },
      { key: "lsaGmbLink", label: "Google Business Profile link (LSA connects to it)", type: "url", required: true, link: "gbpUrl" },
      { key: "lsaYearStarted", label: "What year did your company start?", type: "text" },
      { key: "lsaFieldWorkers", label: "How many field workers do you have?", type: "text" },
      { key: "lsaServices", label: "Which job types/categories do you want LSA leads for?", type: "text", required: true },
      { key: "lsaBudget", label: "Weekly or monthly budget", type: "text", placeholder: "e.g. $1,000/mo" },
      { key: "lsaDriveRadius", label: "How far are you willing to drive for leads?", type: "text" },
      { key: "lsaLeadPhone", label: "What phone number should we send leads to?", type: "text", required: true, link: "leadPhone" },
      {
        key: "lsaResponseHours",
        label: "What hours can you respond to new leads?",
        type: "text",
        help: "Fast response directly affects your LSA ranking.",
      },
      { key: "lsaLicenseNumber", label: "License number", type: "text", required: true },
      { key: "lsaLicenseExpiration", label: "License expiration date", type: "date" },
      {
        key: "lsaInsurance",
        label: "Proof of insurance",
        type: "file",
        help: "Google requires this to award the Google Guaranteed badge. Paste a shareable link (PDF, JPG, PNG). Google also runs a background check on the business/owner — their requirement, not ours.",
      },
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
];

// ── Brand Services (website + brand identity) onboarding ──
// Individual steps are named consts so WEB packages can compose their own
// subsets (Web Design = full build; Brand Story / Brand Foundation / Logo =
// lean). WEB_STEPS below is the full set — used by the internal WEB_OWEN
// whitelabel service, which always collects everything.
const WEB_STORY_STEP: StepDef = {
  key: "web-story",
  title: "Your brand story",
  description: "The origin and heart of the business — great fuel for copy, About pages, and video.",
  fields: [
    { key: "webBrandStory", label: "How and why did you start this business?", type: "textarea", help: "The origin — the moment or reason." },
    { key: "webMission", label: "What's your mission or core purpose?", type: "textarea", link: "mission" },
    { key: "webMilestones", label: "Key milestones or turning points along the way", type: "textarea" },
    { key: "webProudest", label: "The moment you're most proud of", type: "textarea" },
    { key: "webVillain", label: "What frustration or problem are you fighting against for your customers?", type: "textarea", help: "The “villain” in your story." },
    { key: "webCustomersFeel", label: "What do you want customers to FEEL about you?", type: "textarea" },
    { key: "webStoryComfort", label: "How much of your personal/owner story are you comfortable sharing publicly?", type: "textarea" },
    { key: "webStoryHome", label: "Where will this story live?", type: "text", placeholder: "About page, video, social, sales conversations…" },
    { key: "webTagline", label: "Tagline, slogan, or motto (if any)", type: "text" },
    { key: "webBrandWords", label: "3–5 words you'd use to describe your brand", type: "text" },
  ],
};

const WEB_SERVICES_STEP: StepDef = {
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
      help: "This drives the whole design — we build everything around it.",
    },
    { key: "webGuarantees", label: "Guarantees, warranties, or unique policies", type: "textarea", link: "guarantees" },
    { key: "webPromos", label: "Special offers, discounts, or seasonal promos", type: "textarea" },
  ],
};

// New — the concrete "build" decisions for a website project (doc: Web Design).
const WEB_DESIGN_STEP: StepDef = {
  key: "web-design-build",
  title: "Website build",
  fields: [
    { key: "webSiteFeedback", label: "Current website (if any) — what do you like and dislike about it?", type: "textarea" },
    {
      key: "webMustHavePages",
      label: "Which pages are must-haves?",
      type: "multiselect",
      options: ["Home", "About", "Services", "Service Area", "Reviews", "Financing", "Contact", "Blog", "Individual service pages"],
    },
    {
      key: "webFunctionality",
      label: "What functionality do you need?",
      type: "multiselect",
      options: ["Online booking", "Quote / lead forms", "Live chat", "Financing application", "Photo gallery", "Blog", "Other"],
    },
    {
      key: "webCopyStatus",
      label: "Do you have copy written, or should we write it?",
      type: "select",
      options: ["I have copy ready", "Please write it for me", "A mix — some ready, some to write"],
    },
    { key: "webPageCount", label: "How many service pages or locations should we build?", type: "text" },
  ],
};

const WEB_CONTENT_STEP: StepDef = {
  key: "web-content",
  title: "Content & credibility",
  fields: [
    { key: "webFounded", label: "When was it founded?", type: "date" },
    { key: "webProducts", label: "Specific products/brands you use", type: "textarea" },
    { key: "webPartnerships", label: "Official partnerships with manufacturers/suppliers", type: "textarea" },
    { key: "webTrustBadges", label: "Trust badges we can include (link)", type: "text" },
    { key: "webWhyChoose", label: "Why should someone choose you over competitors?", type: "textarea", link: "whyDifferent" },
    { key: "webProjectPhotos", label: "Photos of completed projects (link)", type: "file", help: "Paste a shareable link." },
    { key: "webOwnerPhotos", label: "Owner/partner photos for the About Us section (link)", type: "file", help: "People trust faces — optional but recommended. Paste a shareable link." },
    { key: "webMethods", label: "Specialized methods or techniques you use", type: "textarea" },
    { key: "webTools", label: "Advanced tools or technology you use", type: "textarea" },
    { key: "webQuality", label: "How do you ensure high quality on each project?", type: "textarea" },
    { key: "webEcoFriendly", label: "Eco-friendly or sustainable practices", type: "textarea" },
    { key: "webAssociations", label: "Professional industry associations", type: "textarea" },
    { key: "webApprovedVendor", label: "Approved contractor or vendor?", type: "textarea" },
  ],
};

const WEB_LOOK_STEP: StepDef = {
  key: "web-look",
  title: "Look & feel",
  fields: [
    { key: "webLikes", label: "Show us 2–3 websites you like the look of (any industry) — and what draws you to them", type: "textarea" },
    { key: "webFeel", label: "How would you like your website to feel?", type: "text" },
  ],
};

const WEB_SOCIAL_STEP: StepDef = {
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
};

const WEB_TRUST_STEP: StepDef = {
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
};

const BRAND_LOGO_STEP: StepDef = {
  key: "brand-logo",
  title: "Logo design",
  fields: [
    { key: "logoRequirements", label: "What do you need designed?", type: "textarea", placeholder: "New logo, refresh, brand kit…" },
    {
      key: "logoStyle",
      label: "Which style are you drawn to?",
      type: "select",
      options: ["Modern / minimal", "Bold / rugged", "Classic / traditional", "Playful", "Premium / high-end", "Other"],
    },
    { key: "logoColors", label: "Colors you love / colors to avoid", type: "text" },
    { key: "styleReferences", label: "Show us 2–3 logos you like (any brand) — and what you like about each", type: "textarea" },
    { key: "logoUsage", label: "Where will the logo be used?", type: "textarea", help: "Truck wraps, yard signs, shirts, website, invoices — this affects the formats we deliver." },
    { key: "logoSymbols", label: "Any symbols or imagery you want — or definitely don't want?", type: "textarea", help: "House, roof, tools, mascot, initials, etc." },
    { key: "existingAssets", label: "Existing assets (link)", type: "file", help: "Redesigning an existing logo? Paste a shareable link to the files." },
  ],
};

// New — the doc's "Brand Foundation" module (mission/vision/values/personality).
const BRAND_FOUNDATION_STEP: StepDef = {
  key: "brand-foundation",
  title: "Brand foundation",
  description: "The strategy under the visuals — who you are and who you're for.",
  fields: [
    { key: "bfMission", label: "Mission — why does your business exist beyond making money?", type: "textarea", link: "mission" },
    { key: "bfVision", label: "Vision — where do you want it to be in 5 years?", type: "textarea" },
    { key: "bfValues", label: "Core values (3–5 words or short phrases)", type: "text" },
    { key: "bfPersonality", label: "If your brand were a person, how would you describe their personality?", type: "textarea" },
    { key: "bfAdmire", label: "Brands you admire (any industry) — and why", type: "textarea" },
    { key: "bfNotFor", label: "Who is your brand NOT for?", type: "textarea" },
    { key: "bfWords", label: "Words you want people to associate with you / words or vibes to avoid", type: "textarea" },
    { key: "bfAssets", label: "Any existing brand assets? (Logo, colors, fonts)", type: "textarea" },
  ],
};

// Doc: Hosting & Maintenance — folded into the website build.
const HOSTING_STEP: StepDef = {
  key: "web-hosting",
  title: "Hosting & maintenance",
  fields: [
    { key: "hostProvider", label: "Who currently hosts your website?", type: "text", placeholder: "Or “not sure.”" },
    { key: "hostRegistrar", label: "Where is your domain registered?", type: "text", placeholder: "GoDaddy, Namecheap, etc. — or “not sure.”" },
    { key: "hostPlatform", label: "What platform is the site?", type: "text", placeholder: "WordPress, etc." },
    {
      key: "hostKeepOrMove",
      label: "Do you want to keep your current host or move to us?",
      type: "select",
      options: ["Keep current host", "Move to you", "Not sure — advise me"],
    },
    { key: "hostTechContact", label: "Who's the technical/emergency contact on your side?", type: "text" },
    { key: "hostMustKeep", label: "Any forms, plugins, or integrations that must keep working?", type: "textarea" },
  ],
};

// Full Brand Services set — used by the internal WEB_OWEN whitelabel service.
const WEB_STEPS: StepDef[] = [
  WEB_STORY_STEP,
  WEB_SERVICES_STEP,
  WEB_DESIGN_STEP,
  WEB_CONTENT_STEP,
  WEB_LOOK_STEP,
  WEB_SOCIAL_STEP,
  WEB_TRUST_STEP,
  HOSTING_STEP,
  BRAND_LOGO_STEP,
];

// ── SEO package modules (gated by tier, per the service catalog doc) ──
// These attach to specific SEO packages via SERVICE_PACKAGES so a Foundation
// client isn't asked Omni-Presence questions. Business name / phone / website /
// address already live in COMMON — these steps only ask what's unique.

// Doc: GBP Verification. Foundation + Maps Domination.
const GBP_VERIFICATION_STEP: StepDef = {
  key: "gbp-verification",
  title: "Google Business Profile verification",
  description: "Quick setup facts Google needs to verify and publish your profile.",
  fields: [
    { key: "gbpvExactName", label: "Exact business name (spelled/capitalized exactly as it should appear)", type: "text" },
    {
      key: "gbpvLocationType",
      label: "Do you have a physical address customers visit, or do you go to them?",
      type: "select",
      options: ["Storefront/office customers visit", "We travel to customers (service-area business)"],
    },
    { key: "gbpvPrimaryCategory", label: "Primary business category", type: "text", placeholder: "e.g. Roofing contractor" },
    { key: "gbpvSecondaryCategories", label: "Any secondary categories?", type: "text" },
    {
      key: "gbpvProfileState",
      label: "Is this a brand-new profile, or an existing unverified one?",
      type: "select",
      options: ["Brand-new profile", "Existing, unverified", "Not sure"],
    },
    {
      key: "gbpvVideoVerify",
      label: "If Google requires video verification, can someone be on-site to record?",
      type: "select",
      options: ["Yes", "Need help"],
      help: "A walkthrough showing signage, tools, vehicles, and paperwork.",
    },
    {
      key: "gbpvProof",
      label: "What proof do you have available?",
      type: "textarea",
      help: "Business license, insurance, utility bill, branded vehicle/signage photos, lease.",
    },
  ],
};

// Doc: Reputation Management. Maps Domination.
const REPUTATION_MANAGEMENT_STEP: StepDef = {
  key: "reputation-management",
  title: "Reputation management",
  fields: [
    { key: "repPlatforms", label: "Where do you most want reviews?", type: "text", placeholder: "Google first, then Facebook, BBB, Yelp, industry sites?" },
    { key: "repPastCustomers", label: "Can you share a list of past happy customers to request reviews from?", type: "textarea", help: "Name + phone or email — a simple export is perfect." },
    { key: "repCollectMethod", label: "How do you collect customer contact info today?", type: "textarea", help: "So we can automate future requests." },
    {
      key: "repResponder",
      label: "Who responds to reviews — us or you?",
      type: "select",
      options: ["You handle it", "We draft for your approval", "We respond for you"],
    },
    {
      key: "repAiDrafts",
      label: "Want us to use AI to draft review responses?",
      type: "select",
      options: ["Yes, drafts for my approval", "Yes, post automatically", "No, keep it manual"],
    },
    { key: "repFeatureReviews", label: "Feature your 5-star reviews on your social profiles?", type: "boolean" },
    { key: "repNegativeTone", label: "Preferred tone when responding to an unhappy review?", type: "text" },
  ],
};

// Doc: Website SEO. Omni Presence.
const WEBSITE_SEO_STEP: StepDef = {
  key: "website-seo",
  title: "Website SEO",
  fields: [
    {
      key: "wseoPlatform",
      label: "What platform is your site built on?",
      type: "select",
      options: ["WordPress", "GoHighLevel", "Wix", "Squarespace", "Other", "Not sure"],
    },
    { key: "wseoPriorityPages", label: "Which pages or keywords matter most to you?", type: "textarea" },
    { key: "wseoFrustrations", label: "What's frustrating you about the site right now?", type: "textarea", help: "Slow, not mobile-friendly, not showing up, not converting, outdated." },
    { key: "wseoNoTouch", label: "Any pages we should NOT touch or change?", type: "textarea" },
  ],
};

// Doc: AI SEO / AEO. Omni Presence.
const AI_SEO_STEP: StepDef = {
  key: "ai-seo",
  title: "AI SEO / AEO",
  description: "Helps you get recommended by AI tools like ChatGPT and Google AI.",
  fields: [
    { key: "aiseoCommonQuestions", label: "What questions do customers ask you most often?", type: "textarea", help: "The real ones — great fuel for AI answers and FAQs." },
    { key: "aiseoFacts", label: "What facts about your business should AI always get right?", type: "textarea", help: "Founded year, service area, specialties, what makes you different." },
    { key: "aiseoComparisons", label: "Any “X vs Y” or “is X worth it” questions in your trade you want to own?", type: "textarea", help: "e.g. “repair vs replace,” “is a tune-up worth it.”" },
    { key: "aiseoPricing", label: "What ballpark pricing are you willing to publish?", type: "textarea", help: "AI engines favor businesses that show pricing." },
    { key: "aiseoCitations", label: "Any sources, associations, or credentials you'd want AI to cite you alongside?", type: "textarea" },
  ],
};

// Doc: Social Media Management. Omni Presence.
const SOCIAL_MEDIA_STEP: StepDef = {
  key: "social-media",
  title: "Social media management",
  fields: [
    {
      key: "smPlatforms",
      label: "Which platforms should we manage?",
      type: "multiselect",
      options: ["Facebook", "Instagram", "Google", "LinkedIn", "TikTok", "YouTube", "Pinterest"],
    },
    { key: "smFrequency", label: "How often do you want to post?", type: "text" },
    { key: "smContent", label: "What content do you want to see?", type: "textarea", help: "Job photos, quick tips, promos, team/culture, reviews, behind-the-scenes." },
    { key: "smPhotoSupply", label: "Can you or your crew send job-site photos/videos regularly? How would you send them?", type: "textarea", help: "This is the #1 thing that makes social work. Text, shared album, app?" },
    { key: "smAvoid", label: "Topics or things to avoid?", type: "textarea", help: "Competitors, politics, exact pricing, certain jobs." },
    {
      key: "smApproval",
      label: "Do you want to approve posts first, or can we post freely within brand guidelines?",
      type: "select",
      options: ["Approve first", "Post freely within brand guidelines"],
    },
    { key: "smRepostGbp", label: "Auto-repost your Google Business Profile posts to your other platforms?", type: "boolean" },
  ],
};

// ── Paid Ads: extra platform packages (Bing, Facebook) ──
// A client picks one ADS package, so this shared-setup step naturally appears
// once. LSA + PPC keep their own existing fields; these platforms are new so
// they carry the shared setup themselves.
const ADS_SHARED_STEP: StepDef = {
  key: "ads-shared-setup",
  title: "Ad campaign setup",
  description: "The basics that apply to any paid campaign.",
  fields: [
    {
      key: "adsLeadPreference",
      label: "How do you want leads to reach you?",
      type: "select",
      options: ["Phone calls", "Form submissions", "Both"],
    },
    { key: "adsLeadPhone", label: "Phone number we should route tracked calls to", type: "text", link: "leadPhone" },
    { key: "adsLeadDestination", label: "Email(s) — and/or CRM — where form leads should go", type: "text" },
    { key: "adsQualify", label: "What should we ask to qualify a lead?", type: "textarea", help: "The questions on your form — e.g. type of service, property type, timeframe, ZIP." },
    { key: "adsTargetAreas", label: "What geographic areas should ads target?", type: "textarea", help: "May be tighter than your full service area — where do you most want jobs?" },
    { key: "adsSchedule", label: "When should ads run? (Days, times, and your timezone — or “all the time”.)", type: "textarea" },
    { key: "adsOffer", label: "What offer or hook should we feature?", type: "textarea", help: "Free inspection, seasonal special, financing, $X off — your best-converting angle." },
    { key: "adsPromote", label: "What services/products do you most want to promote?", type: "textarea" },
    { key: "adsAvoid", label: "What services/products — or keywords — should we AVOID?", type: "textarea" },
    { key: "adsLandingPage", label: "Do you have a landing page for ads, or should we build one?", type: "text" },
  ],
};

const BING_ADS_STEP: StepDef = {
  key: "bing-ads",
  title: "Bing Ads (Microsoft Advertising)",
  fields: [
    {
      key: "bingMirror",
      label: "Mirror your Google Ads campaigns, or build fresh?",
      type: "select",
      options: ["Mirror them", "Build fresh"],
    },
    { key: "bingBudget", label: "Monthly ad budget for Bing (spend, separate from management)", type: "text" },
    { key: "bingHasAccount", label: "Do you already have a Microsoft Advertising account? (Share the account ID — not the password. If not, we'll create one.)", type: "text" },
    { key: "bingAudienceNote", label: "Bing's audience skews older, more desktop, and often higher-income — any adjustment to messaging or targeting for that crowd?", type: "textarea" },
  ],
};

const FACEBOOK_ADS_STEP: StepDef = {
  key: "facebook-ads",
  title: "Facebook Ads",
  fields: [
    { key: "fbBudget", label: "Monthly ad budget (spend, separate from management)", type: "text" },
    { key: "fbAudience", label: "Who's the target audience?", type: "textarea", help: "Beyond location — age range, homeowners, income, interests. Facebook targets people, not searches." },
    {
      key: "fbCreative",
      label: "Do you have real job photos/videos, team shots, or before/afters we can use?",
      type: "select",
      options: ["Yes, I'll share", "Need help"],
      help: "Creative is everything on Facebook.",
    },
    { key: "fbAccess", label: "Do you have a Facebook Page, Instagram, Meta Business Manager, and Pixel set up?", type: "textarea", help: "We'll request partner access — no passwords." },
    { key: "fbAvoid", label: "Anything we should NOT show or claim?", type: "textarea" },
  ],
};

// Code-level steps. ADS is empty — its onboarding is package-specific (PPC vs
// LSA vs Bing vs Facebook ask different things), carried on the packages in
// SERVICE_PACKAGES. WEB is also empty now — its steps are gated by package
// (Web Design gets the full build; Brand Foundation / Brand Story / Logo get
// lean sets). WEB_OWEN (internal whitelabel) keeps the full WEB_STEPS.
export const SERVICE_STEPS: Record<ServiceCode, StepDef[]> = {
  SEO: SEO_STEPS,
  WEB: [],
  ADS: [],
  WEB_OWEN: WEB_STEPS,
};

// ---------------------------------------------------------------------------
// Packages (priced tiers)
// ---------------------------------------------------------------------------

export interface PackageDef {
  /** stable key persisted in ProjectService.packageKey — never change once shipped */
  key: string;
  label: string;
  /** Price in cents. Null when the price is non-numeric (use priceLabel). */
  priceCents: number | null;
  /** Display string shown when priceCents is null (e.g. "Included"). */
  priceLabel?: string;
  /** Optional package-specific onboarding steps, appended after the code's steps. */
  steps?: StepDef[];
}

export const SERVICE_PACKAGES: Record<ServiceCode, PackageDef[]> = {
  SEO: [
    // Doc package→module map: Foundation = Local SEO + GBP Verification;
    // Maps Domination = + Reputation Management; Omni Presence = + Website SEO
    // + AI SEO/AEO + Social Media. (Local SEO lives in the code-level SEO_STEPS.)
    { key: "foundation", label: "Foundation Package", priceCents: 39700, steps: [GBP_VERIFICATION_STEP] },
    {
      key: "maps-domination",
      label: "Maps Domination",
      priceCents: 109700,
      steps: [GBP_VERIFICATION_STEP, REPUTATION_MANAGEMENT_STEP],
    },
    {
      key: "omni-presence",
      label: "Omni Presence",
      priceCents: 199700,
      steps: [WEBSITE_SEO_STEP, AI_SEO_STEP, SOCIAL_MEDIA_STEP],
    },
  ],
  WEB: [
    // Steps are gated by package: Web Design gets the full build; the lighter
    // brand packages ask only what they need.
    { key: "web-design", label: "Web Design", priceCents: 249700, steps: WEB_STEPS },
    { key: "brand-story", label: "Brand Story Session", priceCents: 49700, steps: [WEB_STORY_STEP] },
    { key: "brand-foundation", label: "Brand Foundation", priceCents: 79700, steps: [BRAND_FOUNDATION_STEP] },
  ],
  ADS: [
    {
      key: "local-service-ads",
      label: "Local Service Ads",
      priceCents: null,
      priceLabel: "Included — no separate fee",
      steps: ADS_LSA_STEPS,
    },
    {
      key: "pay-per-click",
      label: "Pay-Per-Click Advertising",
      priceCents: null,
      priceLabel: "Flat monthly fee · existing SEO clients",
      steps: ADS_PPC_STEPS,
    },
    {
      key: "bing-ads",
      label: "Bing Ads (Microsoft Advertising)",
      priceCents: null,
      priceLabel: "Flat monthly fee",
      steps: [ADS_SHARED_STEP, BING_ADS_STEP],
    },
    {
      key: "facebook-ads",
      label: "Facebook Ads",
      priceCents: null,
      priceLabel: "Flat monthly fee",
      steps: [ADS_SHARED_STEP, FACEBOOK_ADS_STEP],
    },
  ],
  WEB_OWEN: [
    { key: "basic", label: "Basic", priceCents: 20000 },
    { key: "standard", label: "Standard", priceCents: 60000 },
    { key: "delux", label: "Delux", priceCents: 120000 },
  ],
};

// A purchased service + its chosen tier. packageKey is null for services with
// no packages or legacy rows.
export interface ServiceSelection {
  code: ServiceCode;
  packageKey: string | null;
}

export function getPackages(code: ServiceCode): PackageDef[] {
  return SERVICE_PACKAGES[code] ?? [];
}

export function findPackage(code: ServiceCode, key: string | null): PackageDef | null {
  if (!key) return null;
  return getPackages(code).find((p) => p.key === key) ?? null;
}

export function resolvePackageLabel(code: ServiceCode, key: string | null): string | null {
  return findPackage(code, key)?.label ?? null;
}

// Display string for a service+package's price. "" when no package is set.
export function formatServicePrice(code: ServiceCode, key: string | null): string {
  const pkg = findPackage(code, key);
  if (!pkg) return "";
  if (pkg.priceCents == null) return pkg.priceLabel ?? "";
  const dollars = (pkg.priceCents / 100).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
  return SERVICE_META[code].cadence === "MONTHLY" ? `${dollars}/mo` : dollars;
}

// Stable order in which services contribute their steps. Also the single source
// of truth for display order on every surface that lists services (team picker,
// client "Your plan" card, add-a-service dialog).
export const SERVICE_ORDER: ServiceCode[] = [
  ServiceCode.SEO,
  ServiceCode.WEB,
  ServiceCode.WEB_OWEN,
  ServiceCode.ADS,
];

/**
 * Resolve a client's purchased selections into the ordered, de-duplicated list
 * of onboarding steps. Common steps always lead; a service contributes its
 * code-level steps plus the selected package's steps (ADS only). Shared steps
 * (e.g. search access) appear once.
 */
export function resolveSteps(selections: ServiceSelection[]): StepDef[] {
  const seen = new Set<string>();
  const out: StepDef[] = [];
  const push = (s: StepDef) => {
    if (seen.has(s.key)) return;
    seen.add(s.key);
    out.push(s);
  };

  COMMON_STEPS.forEach(push);
  for (const code of SERVICE_ORDER) {
    const sel = selections.find((s) => s.code === code);
    if (!sel) continue;
    (SERVICE_STEPS[code] ?? []).forEach(push);
    findPackage(code, sel.packageKey)?.steps?.forEach(push);
  }
  return out;
}

// A resolved section of steps, tagged with where it came from — the shared
// "General" basics or a specific purchased service. Lets the Forms tab show
// which service each form belongs to (SEO Services / Brand Services / Paid Ads).
export interface StepGroup {
  /** "common" for shared basics, otherwise the ServiceCode. */
  key: string;
  /** Display label — "General" or the service's SERVICE_META label. */
  label: string;
  steps: StepDef[];
}

// Same dedup + ordering as resolveSteps, but grouped by origin. A step shared
// across services is attributed to the first group that introduces it (General
// wins over any service; earlier services win over later ones). Package steps
// are attributed to their service's group.
export function resolveStepGroups(selections: ServiceSelection[]): StepGroup[] {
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
    const sel = selections.find((s) => s.code === code);
    if (!sel) continue;
    const pkgSteps = findPackage(code, sel.packageKey)?.steps ?? [];
    const steps = take([...(SERVICE_STEPS[code] ?? []), ...pkgSteps]);
    if (steps.length) groups.push({ key: code, label: SERVICE_META[code].label, steps });
  }
  return groups;
}
