"use client";

import React, { useState, useTransition, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import {
  Pencil, Plus, Trash2, Check, Loader2, X, ChevronRight,
  Eye, EyeOff, Copy, ExternalLink,
  User, Building2, Globe, MapPin, Mail, Phone,
  Briefcase, CalendarDays, Tag,
  Image, Star, BarChart3, Search, Link2,
  Apple, HardDrive, FileText,
} from "lucide-react";
import type { FullOverview } from "@/actions/overview";
import { updateSectionData } from "@/actions/overview";

// ============================================================================
// TYPES
// ============================================================================

type Row = Record<string, string>;
type ChecklistState = Record<string, boolean>;

interface ColDef {
  key: string;
  label: string;
  type?: "text" | "url" | "password" | "textarea" | "check";
  width?: "xs" | "sm" | "md" | "lg" | "xl";
  readOnly?: boolean;
}

interface FieldDef {
  key: string;
  label: string;
  type?: "text" | "url" | "date" | "textarea" | "password";
  placeholder?: string;
  defaultValue?: string;
  span?: 2;
  icon?: React.ReactNode;
}

interface FieldGroup {
  title: string;
  cols?: 1 | 2;
  fields: FieldDef[];
}

interface CItem { id: string; label: string; }
interface CGroup { title: string; items: CItem[]; }

interface TabDef {
  id: string;
  label: string;
  type: "info" | "table" | "checklist" | "notes";
}

// ============================================================================
// SECTION CONFIGURATION
// ============================================================================

const TABS: TabDef[] = [
  { id: "frontPage",       label: "Front Page",        type: "info"      },
  { id: "quickLinks",      label: "Quick Links",       type: "info"      },
  { id: "socialMediaAudit",label: "Social Media Audit",type: "table"     },
  { id: "onboarding",      label: "Onboarding",        type: "checklist" },
  { id: "brandedProfiles", label: "Brand Profile",     type: "table"     },
  { id: "reputation",      label: "Reputation",        type: "table"     },
  { id: "allLogins",       label: "All Accounts",      type: "table"     },
  { id: "onPageSEO",       label: "On-Page SEO",       type: "checklist" },
  { id: "keywords",        label: "Keyword Density",   type: "table"     },
  { id: "competitors",     label: "Comp Research",     type: "table"     },
  { id: "video",           label: "Video Marketing",   type: "table"     },
  { id: "pressRelease",    label: "Press Release",     type: "table"     },
  { id: "reviews",         label: "Reviews",           type: "table"     },
  { id: "googleAds",       label: "Google Ads",        type: "checklist" },
  { id: "web20",           label: "Web 2.0",           type: "table"     },
  { id: "localSEO",        label: "Local SEO Booster", type: "checklist" },
  { id: "webGoLive",       label: "Web (Go Live)",     type: "checklist" },
  { id: "nicheEdits",      label: "Niche Edits",       type: "table"     },
  { id: "pbns",            label: "PBNs",              type: "table"     },
  { id: "gmbPosts",        label: "GMB Posts",         type: "notes"     },
  { id: "googleStack",     label: "Google Stack",      type: "notes"     },
  { id: "gmbPhotos",       label: "GMB Photos",        type: "notes"     },
  { id: "notes",           label: "Notes / Updates",   type: "notes"     },
  { id: "brandVoice",      label: "Brand Voice",       type: "notes"     },
  { id: "clientNotes",     label: "Notes",             type: "notes"     },
];

// Group name → tab IDs shown when that top-level tab is active
export const SECTION_GROUPS: Record<string, string[]> = {
  clientDetails:      ["frontPage"],
  quickLinks:         ["quickLinks"],
  socialMediaAudit:   ["socialMediaAudit"],
  checklist:          ["onboarding", "onPageSEO", "googleAds", "localSEO", "webGoLive"],
  credentials:        ["allLogins", "brandedProfiles", "reputation"],
  seoResearch:        ["keywords", "competitors", "nicheEdits", "pbns", "web20"],
  contentGmb:         ["video", "pressRelease", "reviews", "gmbPosts", "googleStack", "gmbPhotos", "notes"],
  subprojectOverview: ["frontPage", "allLogins"],
};

// Per-group label overrides (tab id → display label)
const GROUP_LABEL_OVERRIDES: Record<string, Record<string, string>> = {
  subprojectOverview: {
    frontPage: "Client Details",
    allLogins: "Credentials",
  },
};

// Tabs where only managers/owners/admins may delete rows
const CREDENTIAL_TAB_IDS = new Set(["allLogins", "brandedProfiles", "reputation"]);

// ── Front Page ────────────────────────────────────────────────────────────────
const FRONT_PAGE_GROUPS: FieldGroup[] = [
  {
    title: "Client Info", cols: 2,
    fields: [
      { key: "clientName",          label: "Client Name",          type: "text",     icon: <User className="h-3.5 w-3.5" /> },
      { key: "projectType",         label: "Project Type",         type: "text",     icon: <Briefcase className="h-3.5 w-3.5" /> },
      { key: "website",             label: "Website",              type: "url",      icon: <Globe className="h-3.5 w-3.5" /> },
      { key: "companyName",         label: "Company Name",         type: "text",     icon: <Building2 className="h-3.5 w-3.5" /> },
      { key: "businessAddress",     label: "Business Address",     type: "text",     icon: <MapPin className="h-3.5 w-3.5" /> },
      { key: "startDate",           label: "Start Date",           type: "date",     icon: <CalendarDays className="h-3.5 w-3.5" /> },
      { key: "businessEmail",       label: "Business Email",       type: "text",     icon: <Mail className="h-3.5 w-3.5" /> },
      { key: "serviceArea",         label: "Service Area",         type: "text",     icon: <Tag className="h-3.5 w-3.5" /> },
      { key: "businessPhone",       label: "Business Phone",       type: "text",     icon: <Phone className="h-3.5 w-3.5" /> },
      { key: "services",            label: "Services",             type: "textarea", icon: <Briefcase className="h-3.5 w-3.5" /> },
      { key: "businessDescription", label: "Business Description", type: "textarea", icon: <FileText className="h-3.5 w-3.5" />, span: 2 },
    ],
  },
];

// ── Quick Links ──────────────────────────────────────────────────────────────
const QUICK_LINKS_GROUPS: FieldGroup[] = [
  {
    title: "Resources", cols: 2,
    fields: [
      { key: "clientPhotos",      label: "Client Photos",            type: "url", icon: <Image className="h-3.5 w-3.5" />     },
      { key: "customReviewUrl",   label: "Custom Review URL",        type: "url", icon: <Star className="h-3.5 w-3.5" />      },
      { key: "dashboardLink",     label: "Dashboard Reporting Link", type: "url", icon: <BarChart3 className="h-3.5 w-3.5" /> },
      { key: "gmbUrl",            label: "GMB URL",                  type: "url", icon: <Search className="h-3.5 w-3.5" />    },
      { key: "bingPlacesUrl",     label: "Bing Places URL",          type: "url", icon: <Link2 className="h-3.5 w-3.5" />     },
      { key: "appleMapsUrl",      label: "Apple Maps URL",           type: "url", icon: <Apple className="h-3.5 w-3.5" />     },
      { key: "googleDriveUrl",    label: "Google Drive",             type: "url", icon: <HardDrive className="h-3.5 w-3.5" /> },
      { key: "ghlUrl",            label: "GHL",                      type: "url", icon: <Link2 className="h-3.5 w-3.5" />, defaultValue: "https://app.magnetmarketingseo.com" },
      { key: "calendarLink",      label: "Calendar Link",            type: "url", icon: <CalendarDays className="h-3.5 w-3.5" /> },
      { key: "adviceLocalUrl",    label: "Advice Local",             type: "url", icon: <MapPin className="h-3.5 w-3.5" />    },
    ],
  },
];

// ── Onboarding Checklist ─────────────────────────────────────────────────────
const ONBOARDING_GROUPS: CGroup[] = [
  {
    title: "Assets", items: [
      { id: "gsc",        label: "Google Search Console" },
      { id: "ga",         label: "Google Analytics" },
      { id: "gbp",        label: "Google Business Profile" },
      { id: "lsa",        label: "Google Local Service Ads" },
      { id: "bing",       label: "Bing Places" },
      { id: "apple",      label: "Apple Maps" },
      { id: "ppc",        label: "Google PPC" },
      { id: "fbBusiness", label: "Facebook Business Portfolio" },
      { id: "fbAd",       label: "Facebook Ad Account" },
      { id: "youtube",    label: "Youtube" },
    ],
  },
  {
    title: "Site Logins", items: [
      { id: "websiteLogin",  label: "Website Login" },
      { id: "hostingLogin",  label: "Hosting Login" },
      { id: "domainReg",     label: "Domain Registrar" },
      { id: "facebook",      label: "Facebook" },
      { id: "twitter",       label: "X / Twitter" },
      { id: "instagram",     label: "Instagram" },
      { id: "linkedin",      label: "LinkedIn" },
      { id: "pinterest",     label: "Pinterest" },
      { id: "tumblr",        label: "Tumblr" },
      { id: "reddit",        label: "Reddit" },
      { id: "youtubeLogin",  label: "Youtube" },
      { id: "tiktok",        label: "TikTok" },
      { id: "yelp",          label: "Yelp" },
      { id: "bbb",           label: "BBB" },
    ],
  },
  {
    title: "Business Documents", items: [
      { id: "secretaryOfState",   label: "Secretary of State Website" },
      { id: "ein",                label: "EIN Document" },
      { id: "llc",                label: "LLC Document" },
      { id: "insurance",          label: "Insurance Doc" },
      { id: "utilityBill",        label: "Utility Bill" },
      { id: "businessLicense",    label: "Valid Business License" },
      { id: "phoneBills",         label: "Phone Bills (last 1–3 months)" },
      { id: "utilityBills",       label: "Utility Bills (last 1–3 months)" },
      { id: "propertyTax",        label: "Property Tax Records / Rental Lease (last 1–3 years)" },
      { id: "bankStatement",      label: "Proof of Address — Bank Statement or Tax Filing" },
      { id: "invoices",           label: "Invoices of Work Done for Clients" },
    ],
  },
  {
    title: "Google PPC Advertiser Verification", items: [
      { id: "ppcPhotoId",   label: "Photo ID of Business Owner" },
      { id: "ppcBizReg",    label: "Business Registration Document" },
      { id: "ppcProofAddr", label: "Proof of Address" },
    ],
  },
  {
    title: "Bing Advertiser Verification", items: [
      { id: "bingDomainScreenshot", label: "Screenshot of Domain Ownership (showing domain in GoDaddy)" },
      { id: "bingEin",              label: "EIN Document" },
    ],
  },
  {
    title: "LSA Verification", items: [
      { id: "lsaLiability",  label: "Liability Insurance" },
      { id: "lsaLicense",    label: "License with Expiration Date" },
    ],
  },
  {
    title: "Apple Map Verification", items: [
      { id: "appleEin", label: "EIN Number" },
    ],
  },
];

// ── On-Page SEO Checklist ─────────────────────────────────────────────────────
const ON_PAGE_SEO_GROUPS: CGroup[] = [
  {
    title: "The Foundation", items: [
      { id: "op_gsa",        label: "Check & Set Up Google Analytics" },
      { id: "op_gsc",        label: "Check & Set Up Google Search Console (GSC)" },
      { id: "op_yoast",      label: "Check & Install Yoast (WordPress)" },
      { id: "op_pages",      label: "Check for About, Contact, Privacy Policy and TOS Pages" },
      { id: "op_gtm",        label: "Google Tag Manager" },
      { id: "op_plugins",    label: "Latest Version of Plugins (WordPress)" },
      { id: "op_sitemap",    label: "Review HTML Sitemap in the Website" },
      { id: "op_malware",    label: "Check Malware in GSC" },
      { id: "op_penalty",    label: "Check Manual Penalty in GSC" },
    ],
  },
  {
    title: "User Experience", items: [
      { id: "ux_noindex",    label: "Check the meta tag = noindex is removed" },
      { id: "ux_permalink",  label: "Check for Pretty Permalinks" },
      { id: "ux_mobile",     label: "Check the Site is Mobile Friendly" },
      { id: "ux_urls",       label: "Keep URLs Short" },
      { id: "ux_404",        label: "Check and Optimize Your 404 Page" },
      { id: "ux_map",        label: "Is there a Map Embed on each page?" },
    ],
  },
  {
    title: "Performance (Page Speed)", items: [
      { id: "perf_wprocket",  label: "Install WP Rocket" },
      { id: "perf_minify",    label: "Minify JS/CSS Files" },
      { id: "perf_resize",    label: "Resize Large Images at Upload" },
      { id: "perf_compress",  label: "Compress and Optimize Images" },
      { id: "perf_lazy",      label: "Lazy Load Images & Iframes (YouTube embeds, etc.)" },
    ],
  },
  {
    title: "Technical SEO", items: [
      { id: "tech_https",      label: "Check for HTTPS" },
      { id: "tech_sitemap",    label: "Create a Sitemap & Add it to GSC" },
      { id: "tech_robots",     label: "Create a robots.txt" },
      { id: "tech_broken",     label: "Check and Fix Broken Links" },
      { id: "tech_canonical",  label: "Check all homepage URL versions resolve to 1 canonical URL" },
      { id: "tech_meta",       label: "Fix Missing and Duplicate Meta Titles and Descriptions" },
      { id: "tech_schema",     label: "Schema Markup and Structured Data" },
      { id: "tech_mobileResp", label: "Mobile Responsiveness" },
      { id: "tech_3xx",        label: "Check for 3xx Issues" },
      { id: "tech_4xx",        label: "Check for 4xx Issues" },
      { id: "tech_5xx",        label: "Check for 5xx Issues" },
    ],
  },
  {
    title: "On-Page SEO", items: [
      { id: "onp_intent",   label: "Check Target Keyword Matches User Intent" },
      { id: "onp_kw",       label: "Have the Target Keyword in URL, Title and Heading" },
      { id: "onp_first",    label: "Use Focus Keyword in 1st Paragraph" },
      { id: "onp_htags",    label: "Correct H Tags" },
      { id: "onp_h1",       label: "Use a Single H1 on Each Page" },
      { id: "onp_link",     label: "Proper Innerlinking" },
      { id: "onp_alt",      label: "Set Images Alt Text" },
      { id: "onp_demo",     label: "Check for Demo Pages and Contents (remove)" },
      { id: "onp_media",    label: "Check if Media is Being Redirected to Same File URL" },
      { id: "onp_footer",   label: "Set Up Footer Correctly" },
      { id: "onp_reviews",  label: "Embed GMB Reviews in the Site" },
      { id: "onp_gmap",     label: "Embed Google Map" },
      { id: "onp_menus",    label: "Check Links of Header, Footer, Sidebar and Menus" },
      { id: "onp_social",   label: "Check for Social Media Page Links (Add if Available)" },
      { id: "onp_thin",     label: "Review Thin Contents" },
      { id: "onp_dup",      label: "Check for Duplicate Content" },
    ],
  },
  {
    title: "CRO", items: [
      { id: "cro_above",    label: "Above the Fold Section has Action Buttons (Call, Email, Get Quote)" },
      { id: "cro_sticky",   label: "Sticky Action Button in Main Navigation" },
      { id: "cro_popup",    label: "Popup Form at Homepage if Required (optional)" },
      { id: "cro_speed",    label: "Fast Page Loading Speed for Desktop & Mobile" },
      { id: "cro_readab",   label: "Content Readability" },
      { id: "cro_photos",   label: "Real Business Optimised Images" },
      { id: "cro_logo",     label: "Clear Branded Logo" },
    ],
  },
];

// ── Google Ads Checklist ──────────────────────────────────────────────────────
const GOOGLE_ADS_GROUPS: CGroup[] = [
  {
    title: "Conversion Tracking", items: [
      { id: "ga_ghl",         label: "Set Up GHL Account" },
      { id: "ga_call",        label: "Create Call Tracking Number With Their Area Code" },
      { id: "ga_team",        label: "Add Their Team as Users of The Account" },
      { id: "ga_snapshot",    label: "Install Relevant Snapshot" },
      { id: "ga_gtm",         label: "Create Google Tag Manager Account" },
      { id: "ga_gsa",         label: "Connect to Google Search Analytics (or create)" },
      { id: "ga_tags",        label: "Set up Tags on GTM with Thank You Page" },
      { id: "ga_conv",        label: "Created Custom Conversion to Track Thank You Page in GA" },
    ],
  },
  {
    title: "Landing Page Content", items: [
      { id: "lp_page",        label: "Create Landing Page (one per service and offer)" },
      { id: "lp_form",        label: "Imbed GHL Form Into The Landing Page" },
      { id: "lp_headline",    label: "Confirm Headline Reinforces the Search Intent" },
      { id: "lp_area",        label: "Target Service Area is Identified" },
      { id: "lp_call",        label: "Prominent Click to Call Button" },
      { id: "lp_contact",     label: "Contact Form With Specific CTA" },
      { id: "lp_services",    label: "Reinforce Core Services" },
      { id: "lp_trust",       label: "Know-Like-Trust: Add Authentic Photos of the Team" },
      { id: "lp_reviews",     label: "Add Reviews Relevant to the Service" },
      { id: "lp_cta",         label: "Rephrased CTA At Bottom" },
      { id: "lp_lazy",        label: "Lazy Load Images & Iframes" },
    ],
  },
  {
    title: "Landing Page Design", items: [
      { id: "ld_fold",        label: "CTA Above the Fold" },
      { id: "ld_phone",       label: "Phone Number Displayed Clearly and Clickable" },
      { id: "ld_ctaScroll",   label: "Every Screen (when scrolling) Should Have a CTA" },
      { id: "ld_bullets",     label: "Don't Use Dashes for Bullet Points (use + or bullets)" },
      { id: "ld_contrast",    label: "Text Should Be Easily Readable (use contrast)" },
      { id: "ld_fonts",       label: "No More Than 2 Font Types" },
      { id: "ld_fontSizes",   label: "No More Than 4 Font Sizes" },
      { id: "ld_uppercase",   label: "No Sentences with All Uppercase Letters" },
      { id: "ld_hover",       label: "All Buttons Should Have Hover Actions" },
      { id: "ld_form",        label: "Form Above the Fold and Stands Out" },
      { id: "ld_brand",       label: "Colors/Themes Match the Brand Site" },
      { id: "ld_privacy",     label: "Privacy Policy Correct and Clickable" },
      { id: "ld_map",         label: "Map Location Correct and Browseable" },
    ],
  },
];

// ── Local SEO Booster Checklist ───────────────────────────────────────────────
const LOCAL_SEO_GROUPS: CGroup[] = [
  {
    title: "Full Package on GMB Booster", items: [
      { id: "ls_geo",       label: "Geotagged Report" },
      { id: "ls_gmbUrl",    label: "GMB URL" },
      { id: "ls_geoMap",    label: "Geotagged Map (Google Indexable)" },
      { id: "ls_gbp",       label: "GBP Listing" },
      { id: "ls_ytGeo",     label: "Youtube Geotagged" },
      { id: "ls_photos",    label: "Google Photos" },
      { id: "ls_iframe",    label: "HIGH DA/URL Rating iFRAME STACKING MAP EMBEDS & Backlink Secrets" },
      { id: "ls_doFollow",  label: "High DA + High URL Rating Do-Follow Business Profile Backlinks" },
      { id: "ls_posts",     label: "Posts Geotagging" },
      { id: "ls_site",      label: "Google Site" },
      { id: "ls_index",     label: "Backlink Indexing" },
      { id: "ls_citations", label: "Local Citations" },
      { id: "ls_schema",    label: "Google Dynamic Schema" },
      { id: "ls_gmaps",     label: "Gmaps Nearby Areas Dominator" },
      { id: "ls_onpage",    label: "Full On-Page SEO (Focus on Local)" },
    ],
  },
];

// ── Web (Go Live) Checklist ───────────────────────────────────────────────────
const WEB_GO_LIVE_GROUPS: CGroup[] = [
  {
    title: "WordPress Setup", items: [
      { id: "wgl_wpRocket",       label: "Wp Rocket" },
      { id: "wgl_searchReplace",  label: "Better Search Replace" },
      { id: "wgl_rankMath",       label: "Install Rank Math or Yoast" },
      { id: "wgl_smush",          label: "Smush Pro for images" },
      { id: "wgl_smtp",           label: "WP Mail SMTP - gmail" },
      { id: "wgl_elementorLic",   label: "Renewing the Elementor License (New Domain)" },
      { id: "wgl_elementorPro",   label: "Reactivate Elementor Pro" },
      { id: "wgl_wpMigration",    label: "Install All-in-One WP Migration for Backup" },
      { id: "wgl_starterTpl",     label: "Reactivate Starter Templates" },
      { id: "wgl_premiumPlugins", label: "Reactivate any other premium plugins" },
    ],
  },
  {
    title: "Pre-Launch", items: [
      { id: "wgl_noIndex",        label: "Turn no index OFF - Settings > Reading > Search engine visibility - untick. Save changes" },
      { id: "wgl_removeStaging",  label: "Remove staging website and delete data" },
      { id: "wgl_stagingUrls",    label: "Remove staging site urls (Check Rank Math or Yoast)" },
      { id: "wgl_removeStagingUrls", label: "Remove Staging site URLs" },
      { id: "wgl_replaceUrls",    label: "Replace the OLD URLs with the NEW URLs after restoring the new website" },
      { id: "wgl_newUser",        label: "Add new User if required" },
      { id: "wgl_forms",          label: "Forms save on wordpress or Add GHL Form (if no email SMTP setup)" },
      { id: "wgl_formSubmits",    label: "Test form submits" },
      { id: "wgl_copyProtect",    label: "Install and activate plugin WP Content Copy Protection & No Right Click" },
      { id: "wgl_301",            label: "Add 301 redirects (If needed and if there was an existing website)" },
      { id: "wgl_robots",         label: "Remove Disallow Form Robots.txt" },
    ],
  },
  {
    title: "SEO & Content", items: [
      { id: "wgl_favicon",        label: "Favicon" },
      { id: "wgl_metaDesc",       label: "Titles & Meta Description" },
      { id: "wgl_404",            label: "Create Custom 404 page" },
      { id: "wgl_privacy",        label: "Privacy Policy & T&C" },
      { id: "wgl_removeNoindex",  label: "Remove noindex from the SEO plugins (Yoast, Rankmath, AISEO)" },
      { id: "wgl_submitUrls",     label: "Submit URLs to GSC and available Indexer" },
      { id: "wgl_brokenLinks",    label: "Activate Broken Link Checker Plugin" },
      { id: "wgl_loginUrl",       label: "Change the default wordpress login URL to /dashboard (optional)" },
    ],
  },
  {
    title: "Quality Assurance", items: [
      { id: "wgl_siteSpeed",      label: "Check site speed (once all above completed)" },
      { id: "wgl_ahrefs",         label: "Run Ahrefs site audit - check for site health / redirects etc" },
      { id: "wgl_responsive",     label: "Cross Device Responsive Design Testing" },
      { id: "wgl_crossBrowser",   label: "Cross Browser Compatibility Testing" },
      { id: "wgl_pagespeed",      label: "Improve Google pagespeed insight score (Core Web Vitals)" },
    ],
  },
];

// ── Table column definitions ──────────────────────────────────────────────────
const TABLE_COLS: Record<string, ColDef[]> = {
  brandedProfiles: [
    { key: "name",      label: "Directory / Site",  readOnly: true, width: "lg" },
    { key: "signupUrl", label: "Signup URL",         type: "url",   width: "lg" },
    { key: "liveUrl",   label: "Live URL",           type: "url",   width: "md" },
    { key: "username",  label: "Username",           width: "md" },
    { key: "password",  label: "Password",           type: "password", width: "md" },
    { key: "notes",     label: "Notes",              width: "xl" },
  ],
  reputation: [
    { key: "platform",   label: "Platform",     readOnly: true, width: "md" },
    { key: "baseUrl",    label: "Base URL",     type: "url",    width: "md" },
    { key: "brandedPage",label: "Branded Page", type: "url",    width: "md" },
    { key: "reviewUrl",  label: "Review URL",   type: "url",    width: "md" },
    { key: "username",   label: "Username",     width: "sm" },
    { key: "password",   label: "Password",     type: "password", width: "sm" },
    { key: "notes",      label: "Notes",        width: "lg" },
  ],
  social: [
    { key: "platform",    label: "Platform",       readOnly: true, width: "sm" },
    { key: "profileLink", label: "Profile Link",   type: "url",    width: "lg" },
    { key: "username",    label: "Username / Email", width: "md" },
    { key: "password",    label: "Password",       type: "password", width: "md" },
    { key: "lastPost",    label: "Last Post",      width: "sm" },
    { key: "notes",       label: "Notes",          width: "lg" },
  ],
  allLogins: [
    { key: "platform",    label: "Platform / Account", width: "md" },
    { key: "profileLink", label: "Profile / URL",      type: "url", width: "md" },
    { key: "username",    label: "Username",            width: "md" },
    { key: "email",       label: "Email",               width: "md" },
    { key: "password",    label: "Password",            type: "password", width: "md" },
    { key: "lastPost",    label: "Last Post",           width: "sm" },
    { key: "notes",       label: "Notes",               width: "lg" },
  ],
  keywords: [
    { key: "pageType",      label: "Page Type",                width: "sm" },
    { key: "pageNumber",    label: "Page #",                   width: "xs" },
    { key: "location",      label: "Location / Service",       width: "md" },
    { key: "keyword",       label: "Keyword",                  width: "lg" },
    { key: "header",        label: "Header",                   width: "md" },
    { key: "keywordCount",  label: "Keyword Count",            width: "xs" },
    { key: "wordCount",     label: "Word Count",               width: "xs" },
  ],
  competitors: [
    { key: "url",           label: "URL",            type: "url", width: "lg" },
    { key: "citations",     label: "Citations",      width: "xs" },
    { key: "blogComments",  label: "Blog Comments",  width: "xs" },
    { key: "guestPosts",    label: "Guest Posts",    width: "xs" },
    { key: "pbn",           label: "PBN",            width: "xs" },
    { key: "dr",            label: "DR",             width: "xs" },
    { key: "traffic",       label: "Traffic",        width: "xs" },
    { key: "gmbReviews",    label: "GMB Reviews",    width: "xs" },
    { key: "keywords",      label: "Competitor Keywords", width: "lg" },
    { key: "comment",       label: "Comment",        width: "lg" },
  ],
  video: [
    { key: "source",        label: "Video Source",   width: "md" },
    { key: "status",        label: "Status",         width: "sm" },
    { key: "filename",      label: "Filename",       width: "md" },
    { key: "contentType",   label: "Content Type",   width: "sm" },
    { key: "driveLink",     label: "Drive Link",     type: "url", width: "md" },
    { key: "captions",      label: "Captions",       width: "lg" },
    { key: "dateScheduled", label: "Date Scheduled", width: "sm" },
    { key: "notes",         label: "Notes",          width: "lg" },
  ],
  pressRelease: [
    { key: "datePublished",  label: "Date Published", width: "sm" },
    { key: "mainKeyword",    label: "Main Keyword",   width: "md" },
    { key: "keyword2",       label: "2nd Keyword",    width: "md" },
    { key: "peopleAlsoAsk",  label: "People Also Ask",width: "md" },
    { key: "pageToRank",     label: "Page to Rank",   type: "url", width: "md" },
    { key: "link1",          label: "1st Link",       type: "url", width: "md" },
    { key: "lastLink",       label: "Last Link",      type: "url", width: "md" },
    { key: "youtubeLink",    label: "YouTube Link",   type: "url", width: "md" },
    { key: "published",      label: "Published",      width: "xs" },
  ],
  reviews: [
    { key: "reviewText",    label: "Review Text",     type: "textarea", width: "xl" },
    { key: "reviewerName",  label: "Reviewer Name",   width: "md" },
    { key: "datePosted",    label: "Date Posted",     width: "sm" },
  ],
  web20: [
    { key: "site",          label: "Site",            width: "sm" },
    { key: "url",           label: "URL",             type: "url", width: "lg" },
    { key: "username",      label: "Username",        width: "md" },
    { key: "password",      label: "Password",        type: "password", width: "md" },
    { key: "email",         label: "Email",           width: "md" },
    { key: "rssUrl",        label: "RSS URL",         type: "url", width: "md" },
  ],
  nicheEdits: [
    { key: "anchor",        label: "Anchor",          width: "md" },
    { key: "websiteUrl",    label: "Website URL",     type: "url", width: "lg" },
    { key: "liveUrl",       label: "Live URL",        type: "url", width: "lg" },
    { key: "da",            label: "DA",              width: "xs" },
    { key: "rds",           label: "RDs",             width: "xs" },
  ],
  pbns: [
    { key: "linkTo",        label: "Link To",         type: "url", width: "lg" },
    { key: "website",       label: "Website",         width: "md" },
    { key: "url",           label: "URL",             type: "url", width: "lg" },
    { key: "anchorText",    label: "Anchor Text",     width: "md" },
    { key: "publishDate",   label: "Publish Date",    width: "sm" },
    { key: "cost",          label: "Cost",            width: "xs" },
    { key: "indexed",       label: "Indexed?",        width: "xs" },
  ],
  socialMediaAudit: [
    { key: "platform",      label: "Social Profile",  width: "sm" },
    { key: "liveLink",      label: "Live Link",       type: "url",      width: "lg" },
    { key: "username",      label: "Username / Email", width: "md" },
    { key: "password",      label: "Password",        type: "password", width: "md" },
    { key: "lastPost",      label: "Last Post",       width: "sm" },
    { key: "ghl",           label: "GHL?",            type: "check",    width: "xs" },
    { key: "headerPhoto",   label: "Header Photo?",   type: "check",    width: "xs" },
    { key: "profilePhoto",  label: "Profile Photo?",  type: "check",    width: "xs" },
    { key: "websiteFooter", label: "Website Footer?", type: "check",    width: "xs" },
    { key: "correctInfo",   label: "Correct Bus. Info?", type: "check", width: "xs" },
    { key: "gmb",           label: "GMB?",            type: "check",    width: "xs" },
    { key: "signalGenius",  label: "Signal Genius?",  type: "check",    width: "xs" },
    { key: "notes",         label: "Notes",           type: "textarea", width: "xl" },
  ],
};

// ── Default pre-populated rows ────────────────────────────────────────────────
const DEFAULT_ROWS: Record<string, Row[]> = {
  brandedProfiles: [
    { name: "Apple Maps",              signupUrl: "https://businessconnect.apple.com/",          liveUrl: "", username: "", password: "", notes: "Need EIN and domain access to set up." },
    { name: "Bing Places",             signupUrl: "https://www.bingplaces.com/",                  liveUrl: "", username: "", password: "", notes: "Requires phone call, text message, or postcard verification." },
    { name: "Localeze",                signupUrl: "https://www.neustarlocaleze.biz/",             liveUrl: "", username: "", password: "", notes: "Requires business document verification and paid subscription." },
    { name: "Do Not Call Registry",    signupUrl: "https://www.donotcall.gov/register.html",      liveUrl: "", username: "", password: "", notes: "Requires verification of a legitimate business phone number." },
    { name: "BBB",                     signupUrl: "https://www.bbb.org/get-listed",               liveUrl: "", username: "", password: "", notes: "Requires business document checks and accreditation verification." },
    { name: "Home Advisor",            signupUrl: "https://pro.homeadvisor.com/",                 liveUrl: "", username: "", password: "", notes: "Requires phone verification, licensing checks, and client approval for billing." },
    { name: "Thumbtack",               signupUrl: "https://www.thumbtack.com/pro",                liveUrl: "", username: "", password: "", notes: "Requires identity verification + phone verification." },
    { name: "Yellow Pages",            signupUrl: "https://adsolutions.yp.com/claim-your-business",liveUrl: "", username: "", password: "", notes: "Phone verification required to claim listing." },
    { name: "Angi / Angie's List",     signupUrl: "https://business.angi.com/",                  liveUrl: "", username: "", password: "", notes: "Requires business verification and approval to pay for leads." },
    { name: "Yelp",                    signupUrl: "https://biz.yelp.com/",                        liveUrl: "", username: "", password: "", notes: "Requires phone verification to claim the listing." },
    { name: "Nextdoor",                signupUrl: "https://business.nextdoor.com/",               liveUrl: "", username: "", password: "", notes: "Requires domain email or phone verification." },
    { name: "Local Chamber of Commerce",signupUrl: "https://www.uschamber.com/co/chambers",      liveUrl: "", username: "", password: "", notes: "Requires membership, payment, and business identity verification." },
    { name: "Porch",                   signupUrl: "https://pro.porch.com/pro/account/create/account-create", liveUrl: "", username: "", password: "", notes: "" },
    { name: "Consumer Affairs",        signupUrl: "https://brands.consumeraffairs.com/",          liveUrl: "", username: "", password: "", notes: "" },
    { name: "Super Pages",             signupUrl: "https://advertising.superpages.com/",           liveUrl: "", username: "", password: "", notes: "" },
    { name: "Three Best Rated",        signupUrl: "https://threebestrated.com/",                  liveUrl: "", username: "", password: "", notes: "" },
    { name: "Twitter / X",             signupUrl: "https://twitter.com/i/flow/signup",             liveUrl: "", username: "", password: "", notes: "" },
    { name: "Prime Buyer Reports",     signupUrl: "https://www.primebuyersreport.org/",            liveUrl: "", username: "", password: "", notes: "" },
    { name: "Dex Knows",               signupUrl: "https://www.dexknows.com/",                    liveUrl: "", username: "", password: "", notes: "" },
    { name: "Dun & Bradstreet",        signupUrl: "https://www.dnb.com/",                         liveUrl: "", username: "", password: "", notes: "" },
    { name: "Groupon",                 signupUrl: "https://www.groupon.com/merchant/",             liveUrl: "", username: "", password: "", notes: "" },
    { name: "Trust Index",             signupUrl: "https://www.trustindex.io/",                   liveUrl: "", username: "", password: "", notes: "" },
    { name: "Facebook",                signupUrl: "https://www.facebook.com/pages/create",         liveUrl: "", username: "", password: "", notes: "" },
    { name: "LinkedIn",                signupUrl: "https://www.linkedin.com/company/setup/new/",  liveUrl: "", username: "", password: "", notes: "" },
    { name: "Pinterest",               signupUrl: "https://www.pinterest.com/business/create/",   liveUrl: "", username: "", password: "", notes: "" },
    { name: "Tumblr",                  signupUrl: "https://www.tumblr.com/register",              liveUrl: "", username: "", password: "", notes: "" },
    { name: "Reddit",                  signupUrl: "https://www.reddit.com/register/",             liveUrl: "", username: "", password: "", notes: "" },
    { name: "YouTube",                 signupUrl: "https://www.youtube.com/create_channel",       liveUrl: "", username: "", password: "", notes: "" },
    { name: "Houzz",                   signupUrl: "https://www.houzz.com/professionals/c/signup", liveUrl: "", username: "", password: "", notes: "" },
    { name: "MapQuest Business",       signupUrl: "https://www.mapquest.com/places/business",     liveUrl: "", username: "", password: "", notes: "" },
    { name: "Trustpilot",              signupUrl: "https://business.trustpilot.com/",             liveUrl: "", username: "", password: "", notes: "" },
    { name: "Manta",                   signupUrl: "https://www.manta.com/add-your-company",       liveUrl: "", username: "", password: "", notes: "" },
    { name: "Whitepages",              signupUrl: "https://www.whitepages.com/",                  liveUrl: "", username: "", password: "", notes: "" },
    { name: "EZlocal",                 signupUrl: "https://ezlocal.com/add-business",             liveUrl: "", username: "", password: "", notes: "" },
    { name: "Clutch",                  signupUrl: "https://vendor.clutch.co/",                    liveUrl: "", username: "", password: "", notes: "" },
    { name: "Hot Frog",                signupUrl: "https://www.hotfrog.com/add",                  liveUrl: "", username: "", password: "", notes: "" },
    { name: "City Squares",            signupUrl: "https://citysquares.com/",                     liveUrl: "", username: "", password: "", notes: "" },
    { name: "N49",                     signupUrl: "https://www.n49.com/",                         liveUrl: "", username: "", password: "", notes: "" },
  ],
  reputation: [
    { platform: "Google Business Profile (GBP)", baseUrl: "https://www.google.com/maps", brandedPage: "", reviewUrl: "https://google.com/business", username: "", password: "", notes: "" },
    { platform: "Better Business Bureau (BBB)",  baseUrl: "https://www.bbb.org",          brandedPage: "", reviewUrl: "", username: "", password: "", notes: "" },
    { platform: "Facebook",                       baseUrl: "https://www.facebook.com/",   brandedPage: "", reviewUrl: "", username: "", password: "", notes: "" },
    { platform: "Apple Maps",                     baseUrl: "https://www.apple.com/maps/", brandedPage: "", reviewUrl: "https://register.apple.com/placesonmaps/", username: "", password: "", notes: "" },
    { platform: "Bing Places",                    baseUrl: "https://www.bing.com/map",    brandedPage: "", reviewUrl: "https://www.bingplaces.com/", username: "", password: "", notes: "" },
    { platform: "Trust Index",                    baseUrl: "https://www.trustindex.io/",  brandedPage: "", reviewUrl: "https://www.trustindex.io/", username: "", password: "", notes: "" },
    { platform: "HomeAdvisor",                    baseUrl: "https://www.homeadvisor.com", brandedPage: "", reviewUrl: "", username: "", password: "", notes: "" },
    { platform: "ConsumerAffairs",                baseUrl: "https://www.consumeraffairs.com", brandedPage: "", reviewUrl: "https://www.consumeraffairs.com/for-business/", username: "", password: "", notes: "" },
    { platform: "Thumbtack",                      baseUrl: "https://www.thumbtack.com",   brandedPage: "", reviewUrl: "https://www.thumbtack.com/pro", username: "", password: "", notes: "" },
    { platform: "Yellow Pages",                   baseUrl: "Claim Your Business Listing", brandedPage: "", reviewUrl: "", username: "", password: "", notes: "" },
    { platform: "Angi (Angie's List)",            baseUrl: "https://www.angi.com",        brandedPage: "", reviewUrl: "", username: "", password: "", notes: "" },
    { platform: "Yelp",                           baseUrl: "https://www.yelp.com",        brandedPage: "", reviewUrl: "https://biz.yelp.com/", username: "", password: "", notes: "" },
    { platform: "Houzz",                          baseUrl: "https://www.houzz.com",       brandedPage: "", reviewUrl: "https://www.houzz.com/pro/signup", username: "", password: "", notes: "" },
    { platform: "Trustpilot",                     baseUrl: "https://www.trustpilot.com",  brandedPage: "", reviewUrl: "https://signup.trustpilot.com/", username: "", password: "", notes: "" },
    { platform: "Porch",                          baseUrl: "https://porch.com",           brandedPage: "", reviewUrl: "https://porch.com/pro/signup", username: "", password: "", notes: "" },
    { platform: "Bark",                           baseUrl: "https://www.bark.com/",       brandedPage: "", reviewUrl: "", username: "", password: "", notes: "" },
    { platform: "Superpages",                     baseUrl: "https://www.superpages.com",  brandedPage: "", reviewUrl: "https://www.neustarlocaleze.biz/products/superpages/", username: "", password: "", notes: "" },
    { platform: "Manta",                          baseUrl: "https://www.manta.com",       brandedPage: "", reviewUrl: "https://www.manta.com/claim", username: "", password: "", notes: "" },
    { platform: "MerchantCircle",                 baseUrl: "https://www.merchantcircle.com", brandedPage: "", reviewUrl: "https://www.merchantcircle.com/signup", username: "", password: "", notes: "" },
    { platform: "Glassdoor",                      baseUrl: "https://www.glassdoor.com",   brandedPage: "", reviewUrl: "https://www.glassdoor.com/employers/", username: "", password: "", notes: "" },
    { platform: "Indeed",                         baseUrl: "https://www.indeed.com",      brandedPage: "", reviewUrl: "https://www.indeed.com/hire", username: "", password: "", notes: "" },
  ],
  social: [
    { platform: "Facebook",   profileLink: "", username: "", password: "", lastPost: "", notes: "" },
    { platform: "Twitter / X",profileLink: "", username: "", password: "", lastPost: "", notes: "" },
    { platform: "Instagram",  profileLink: "", username: "", password: "", lastPost: "", notes: "" },
    { platform: "LinkedIn",   profileLink: "", username: "", password: "", lastPost: "", notes: "" },
    { platform: "Pinterest",  profileLink: "", username: "", password: "", lastPost: "", notes: "" },
    { platform: "Tumblr",     profileLink: "", username: "", password: "", lastPost: "", notes: "" },
    { platform: "Reddit",     profileLink: "", username: "", password: "", lastPost: "", notes: "" },
    { platform: "YouTube",    profileLink: "", username: "", password: "", lastPost: "", notes: "" },
  ],
  allLogins: [
    // ── Core logins ──
    { platform: "Google / Gmail",   profileLink: "https://myaccount.google.com/", username: "", email: "", password: "", lastPost: "", notes: "" },
    { platform: "Wordpress",        profileLink: "", username: "", email: "", password: "", lastPost: "", notes: "" },
    { platform: "Website Hosting",  profileLink: "", username: "", email: "", password: "", lastPost: "", notes: "" },
    { platform: "Domain Registrar", profileLink: "", username: "", email: "", password: "", lastPost: "", notes: "" },
    { platform: "GMB",              profileLink: "https://business.google.com/", username: "", email: "", password: "", lastPost: "", notes: "" },
    { platform: "Recovery Email / Phone", profileLink: "", username: "", email: "", password: "", lastPost: "", notes: "" },
    // ── Social accounts ──
    { platform: "Facebook",         profileLink: "https://www.facebook.com/", username: "", email: "", password: "", lastPost: "", notes: "" },
    { platform: "Instagram",        profileLink: "https://www.instagram.com/", username: "", email: "", password: "", lastPost: "", notes: "" },
    { platform: "YouTube",          profileLink: "https://www.youtube.com/", username: "", email: "", password: "", lastPost: "", notes: "" },
    { platform: "Twitter / X",      profileLink: "https://x.com/", username: "", email: "", password: "", lastPost: "", notes: "" },
    { platform: "LinkedIn",         profileLink: "https://www.linkedin.com/", username: "", email: "", password: "", lastPost: "", notes: "" },
    { platform: "Pinterest",        profileLink: "https://www.pinterest.com/", username: "", email: "", password: "", lastPost: "", notes: "" },
    { platform: "Tumblr",           profileLink: "https://www.tumblr.com/", username: "", email: "", password: "", lastPost: "", notes: "" },
    { platform: "Reddit",           profileLink: "https://www.reddit.com/", username: "", email: "", password: "", lastPost: "", notes: "" },
    { platform: "TikTok",           profileLink: "https://www.tiktok.com/", username: "", email: "", password: "", lastPost: "", notes: "" },
  ],
  socialMediaAudit: [
    { platform: "Facebook",  liveLink: "", username: "", password: "", lastPost: "", ghl: "", headerPhoto: "", profilePhoto: "", websiteFooter: "", correctInfo: "", gmb: "", signalGenius: "", notes: "" },
    { platform: "X",         liveLink: "", username: "", password: "", lastPost: "", ghl: "", headerPhoto: "", profilePhoto: "", websiteFooter: "", correctInfo: "", gmb: "", signalGenius: "", notes: "" },
    { platform: "Instagram", liveLink: "", username: "", password: "", lastPost: "", ghl: "", headerPhoto: "", profilePhoto: "", websiteFooter: "", correctInfo: "", gmb: "", signalGenius: "", notes: "" },
    { platform: "LinkedIn",  liveLink: "", username: "", password: "", lastPost: "", ghl: "", headerPhoto: "", profilePhoto: "", websiteFooter: "", correctInfo: "", gmb: "", signalGenius: "", notes: "" },
    { platform: "Pinterest", liveLink: "", username: "", password: "", lastPost: "", ghl: "", headerPhoto: "", profilePhoto: "", websiteFooter: "", correctInfo: "", gmb: "", signalGenius: "", notes: "" },
    { platform: "YouTube",   liveLink: "", username: "", password: "", lastPost: "", ghl: "", headerPhoto: "", profilePhoto: "", websiteFooter: "", correctInfo: "", gmb: "", signalGenius: "", notes: "" },
    { platform: "TikTok",    liveLink: "", username: "", password: "", lastPost: "", ghl: "", headerPhoto: "", profilePhoto: "", websiteFooter: "", correctInfo: "", gmb: "", signalGenius: "", notes: "" },
  ],
};

// ============================================================================
// HELPERS
// ============================================================================

function genId() {
  return Math.random().toString(36).slice(2, 10);
}

function withIds(rows: Row[]): Row[] {
  return rows.map((r) => ({ _id: genId(), ...r }));
}

function colWidth(w: ColDef["width"]) {
  switch (w) {
    case "xs": return "w-16 min-w-[4rem]";
    case "sm": return "w-28 min-w-[7rem]";
    case "md": return "w-40 min-w-[10rem]";
    case "lg": return "w-56 min-w-[14rem]";
    case "xl": return "w-72 min-w-[18rem]";
    default:   return "w-40 min-w-[10rem]";
  }
}

// ============================================================================
// SHARED UI
// ============================================================================

function SLabel({ children, icon }: { children: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground mb-1 flex items-center gap-1.5">
      {icon && <span className="text-muted-foreground">{icon}</span>}
      {children}
    </p>
  );
}

function SaveCancel({ onSave, onCancel, isPending }: { onSave: () => void; onCancel: () => void; isPending: boolean }) {
  return (
    <div className="flex gap-2 pt-2">
      <Button size="sm" onClick={onSave} disabled={isPending}>
        {isPending ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Check className="h-3.5 w-3.5 mr-1.5" />}
        Save
      </Button>
      <Button size="sm" variant="ghost" onClick={onCancel} disabled={isPending}>Cancel</Button>
    </div>
  );
}

// ============================================================================
// INFO TAB (Front Page)
// ============================================================================

function InfoTab({
  groups,
  data,
  onSave,
}: {
  groups: FieldGroup[];
  data: Row;
  onSave: (data: Row) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Row>(data);
  const [isPending, startTransition] = useTransition();

  const handleSave = () => {
    startTransition(async () => {
      await onSave(draft);
      setEditing(false);
    });
  };
  const handleCancel = () => { setDraft(data); setEditing(false); };

  const set = (key: string, val: string) => setDraft((d) => ({ ...d, [key]: val }));

  return (
    <div className="space-y-6">
      <div className="flex justify-end">
        {!editing ? (
          <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
            <Pencil className="h-3.5 w-3.5 mr-1.5" />Edit
          </Button>
        ) : (
          <SaveCancel onSave={handleSave} onCancel={handleCancel} isPending={isPending} />
        )}
      </div>

      {groups.map((group) => (
        <div key={group.title} className="rounded-xl border bg-card shadow-sm overflow-hidden">
          <div className="px-5 py-3.5 border-b bg-muted/30">
            <h3 className="text-sm font-semibold tracking-wide">{group.title}</h3>
          </div>
          <div className={cn("p-5 grid gap-4", group.cols === 2 ? "grid-cols-1 md:grid-cols-2" : "grid-cols-1")}>
            {group.fields.map((f) => (
              <div key={f.key} className={cn(f.span === 2 ? "md:col-span-2" : "")}>
                <SLabel icon={f.icon}>{f.label}</SLabel>
                {editing ? (
                  f.type === "textarea" ? (
                    <Textarea
                      value={draft[f.key] ?? f.defaultValue ?? ""}
                      onChange={(e) => set(f.key, e.target.value)}
                      rows={3}
                      placeholder={f.placeholder}
                      className="text-sm"
                    />
                  ) : (
                    <Input
                      type={f.type === "date" ? "date" : "text"}
                      value={draft[f.key] ?? f.defaultValue ?? ""}
                      onChange={(e) => set(f.key, e.target.value)}
                      placeholder={f.placeholder ?? f.defaultValue}
                      className="h-8 text-sm"
                    />
                  )
                ) : (() => {
                  const effective = data[f.key] || f.defaultValue || "";
                  return (
                    <div className="min-h-[1.5rem]">
                      {f.type === "url" && effective ? (
                        <a
                          href={effective}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-sm text-primary font-medium bg-primary/10 hover:bg-primary/20 px-2.5 py-1 rounded-md transition-colors max-w-full"
                        >
                          <ExternalLink className="h-3 w-3 shrink-0" />
                          <span className="truncate">
                            {(() => { try { return new URL(effective).hostname.replace(/^www\./, ""); } catch { return effective; } })()}
                          </span>
                        </a>
                      ) : f.type === "url" ? (
                        <span className="text-sm text-muted-foreground italic">—</span>
                      ) : (
                        <span className={!effective ? "text-sm text-muted-foreground italic" : "text-sm whitespace-pre-wrap leading-relaxed"}>
                          {effective || "—"}
                        </span>
                      )}
                    </div>
                  );
                })()}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

// ============================================================================
// CHECKLIST TAB
// ============================================================================

function ChecklistTab({
  groups,
  state,
  onToggle,
}: {
  groups: CGroup[];
  state: ChecklistState;
  onToggle: (id: string, val: boolean) => Promise<void>;
}) {
  const [pending, setPending] = useState<string | null>(null);
  const totalItems = groups.reduce((n, g) => n + g.items.length, 0);
  const checkedItems = Object.values(state).filter(Boolean).length;
  const pct = totalItems > 0 ? Math.round((checkedItems / totalItems) * 100) : 0;

  const toggle = async (id: string) => {
    setPending(id);
    await onToggle(id, !state[id]);
    setPending(null);
  };

  return (
    <div className="space-y-4">
      {/* Progress */}
      <div className="rounded-xl border bg-card shadow-sm p-4">
        <div className="flex justify-between items-center text-sm mb-2">
          <span className="text-muted-foreground">{checkedItems} / {totalItems} items complete</span>
          <span className={cn("font-semibold", pct === 100 ? "text-green-600" : "text-foreground")}>{pct}%</span>
        </div>
        <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
          <div className="h-full rounded-full bg-primary transition-all duration-300" style={{ width: `${pct}%` }} />
        </div>
      </div>

      {groups.map((group) => {
        const groupChecked = group.items.filter((i) => state[i.id]).length;
        return (
          <div key={group.title} className="rounded-xl border bg-card shadow-sm overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3 border-b bg-muted/20">
              <h3 className="text-sm font-semibold">{group.title}</h3>
              <span className="text-xs text-muted-foreground">{groupChecked}/{group.items.length}</span>
            </div>
            <ul className="divide-y">
              {group.items.map((item) => (
                <li key={item.id}
                  className="flex items-center gap-3 px-5 py-2.5 hover:bg-muted/20 transition-colors">
                  {pending === item.id ? (
                    <Loader2 className="h-4 w-4 animate-spin text-muted-foreground flex-shrink-0" />
                  ) : (
                    <Checkbox
                      checked={!!state[item.id]}
                      onCheckedChange={() => toggle(item.id)}
                      className="flex-shrink-0"
                    />
                  )}
                  <span className={cn("text-sm", state[item.id] && "line-through text-muted-foreground")}>
                    {item.label}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

// ============================================================================
// TABLE TAB
// ============================================================================

function TableCell({
  value,
  col,
  editing,
  onChange,
}: {
  value: string;
  col: ColDef;
  editing: boolean;
  onChange: (v: string) => void;
}) {
  const [showPw, setShowPw] = useState(false);

  if (col.type === "check") {
    const checked = value === "true";
    return (
      <div className="flex items-center justify-center">
        <Checkbox
          checked={checked}
          disabled={!editing || col.readOnly}
          onCheckedChange={(v) => onChange(v ? "true" : "")}
        />
      </div>
    );
  }

  if (!editing || col.readOnly) {
    if (col.type === "url" && value) {
      return (
        <a href={value.startsWith("http") ? value : `https://${value}`}
          target="_blank" rel="noopener noreferrer"
          className="text-primary hover:underline text-xs flex items-center gap-0.5 truncate">
          {value.replace(/^https?:\/\//, "").split("/")[0]}
          <ExternalLink className="h-2.5 w-2.5 flex-shrink-0" />
        </a>
      );
    }
    if (col.type === "password" && value) {
      return (
        <div className="flex items-center gap-1">
          <span className="text-xs font-mono">{showPw ? value : "••••••••"}</span>
          <button onClick={() => setShowPw((v) => !v)}
            className="text-muted-foreground hover:text-foreground">
            {showPw ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
          </button>
          <button onClick={() => navigator.clipboard.writeText(value)}
            className="text-muted-foreground hover:text-foreground">
            <Copy className="h-3 w-3" />
          </button>
        </div>
      );
    }
    return <span className="text-xs text-foreground/80 truncate block">{value || <span className="text-muted-foreground">—</span>}</span>;
  }

  if (col.type === "textarea") {
    return (
      <Textarea value={value} onChange={(e) => onChange(e.target.value)}
        rows={2} className="text-xs min-h-0 resize-none p-1.5" />
    );
  }
  return (
    <Input value={value} onChange={(e) => onChange(e.target.value)}
      type={col.type === "url" ? "text" : col.type === "password" ? "text" : "text"}
      className="h-7 text-xs px-1.5" />
  );
}

function TableTab({
  sectionId,
  columns,
  defaultRows,
  savedRows,
  onSave,
  canDeleteRow = true,
}: {
  sectionId: string;
  columns: ColDef[];
  defaultRows: Row[];
  savedRows: Row[] | null;
  onSave: (rows: Row[]) => Promise<void>;
  canDeleteRow?: boolean;
}) {
  const initRows = useCallback(() => {
    if (savedRows && savedRows.length > 0) return savedRows.map((r) => ({ _id: r._id || genId(), ...r }));
    return withIds(defaultRows);
  }, [savedRows, defaultRows]);

  const [rows, setRows] = useState<Row[]>(initRows);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const updateCell = (rowId: string, key: string, val: string) => {
    setRows((rs) => rs.map((r) => r._id === rowId ? { ...r, [key]: val } : r));
  };

  const addRow = () => {
    const blank: Row = { _id: genId() };
    columns.forEach((c) => { blank[c.key] = ""; });
    setRows((rs) => [...rs, blank]);
    setEditingId(blank._id);
  };

  const deleteRow = (id: string) => {
    if (!window.confirm("Delete this row? This cannot be undone.")) return;
    setRows((rs) => rs.filter((r) => r._id !== id));
  };

  const handleSave = () => {
    startTransition(async () => {
      await onSave(rows);
      setEditingId(null);
    });
  };

  const dataMinWidth = columns.reduce((n, c) => n + (c.width === "xs" ? 64 : c.width === "sm" ? 112 : c.width === "lg" ? 224 : c.width === "xl" ? 288 : 160), 0);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-xs text-muted-foreground">{rows.length} rows</span>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={addRow}>
            <Plus className="h-3.5 w-3.5 mr-1" />Add Row
          </Button>
          <Button size="sm" onClick={handleSave} disabled={isPending}>
            {isPending ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Check className="h-3.5 w-3.5 mr-1" />}
            Save
          </Button>
        </div>
      </div>

      <div className="rounded-xl border bg-card shadow-sm overflow-auto">
        <table className="w-full text-xs border-collapse" style={{ minWidth: dataMinWidth }}>
          <thead>
            <tr className="border-b bg-muted/30">
              {columns.map((col) => (
                <th key={col.key} className={cn("text-left px-3 py-2.5 font-semibold text-[10px] uppercase tracking-wider text-muted-foreground whitespace-nowrap", colWidth(col.width))}>
                  {col.label}
                </th>
              ))}
              {/* Sticky actions column header — no label, just reserves the sticky slot */}
              <th className="sticky right-0 w-14 bg-muted/30 border-b-0" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const isEditing = editingId === row._id;
              return (
                <tr key={row._id}
                  className={cn("group border-b border-border/50 hover:bg-muted/20 transition-colors", isEditing && "bg-primary/5")}>
                  {columns.map((col) => (
                    <td key={col.key} className={cn("px-3 py-2 align-top", colWidth(col.width))}>
                      <TableCell
                        value={row[col.key] ?? ""}
                        col={col}
                        editing={isEditing}
                        onChange={(v) => updateCell(row._id, col.key, v)}
                      />
                    </td>
                  ))}
                  {/* Sticky hover-reveal actions — always visible at the right edge of the viewport */}
                  <td className="sticky right-0 w-14 px-2 py-2 align-middle bg-card group-hover:bg-muted/20 transition-colors">
                    <div className="flex items-center justify-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button
                        onClick={() => setEditingId(isEditing ? null : row._id)}
                        title={isEditing ? "Done editing" : "Edit row"}
                        className={cn(
                          "p-1 rounded transition-colors",
                          isEditing
                            ? "text-primary hover:text-primary/80"
                            : "text-muted-foreground hover:text-foreground"
                        )}
                      >
                        {isEditing ? <Check className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
                      </button>
                      {canDeleteRow && (
                        <button
                          onClick={() => deleteRow(row._id)}
                          title="Delete row"
                          className="p-1 rounded text-muted-foreground hover:text-destructive transition-colors"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.length === 0 && (
          <div className="flex flex-col items-center justify-center py-10 text-center">
            <p className="text-sm text-muted-foreground">No rows yet</p>
            <Button variant="ghost" size="sm" onClick={addRow} className="mt-2">
              <Plus className="h-3.5 w-3.5 mr-1" />Add first row
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// NOTES TAB
// ============================================================================

function NotesTab({
  value,
  placeholder,
  onSave,
}: {
  value: string;
  placeholder: string;
  onSave: (text: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value);
  const [isPending, startTransition] = useTransition();

  const handleSave = () => {
    startTransition(async () => {
      await onSave(text);
      setEditing(false);
    });
  };
  const handleCancel = () => { setText(value); setEditing(false); };

  return (
    <div className="rounded-xl border bg-card shadow-sm overflow-hidden">
      <div className="flex items-center justify-between px-5 py-3 border-b bg-muted/20">
        <h3 className="text-sm font-semibold">Notes</h3>
        {!editing ? (
          <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
            <Pencil className="h-3 w-3 mr-1.5" />Edit
          </Button>
        ) : (
          <SaveCancel onSave={handleSave} onCancel={handleCancel} isPending={isPending} />
        )}
      </div>
      <div className="p-5">
        {editing ? (
          <Textarea value={text} onChange={(e) => setText(e.target.value)}
            placeholder={placeholder} rows={10} className="text-sm" />
        ) : value ? (
          <pre className="text-sm text-foreground/80 whitespace-pre-wrap font-sans leading-relaxed">{value}</pre>
        ) : (
          <p className="text-sm text-muted-foreground italic">{placeholder}</p>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

interface ProjectOverviewProps {
  projectId: string;
  initialOverview: FullOverview | null;
  /** When provided, only tabs belonging to this group are shown */
  group?: string;
  /** Admins, managers and project owners can delete credential rows; members/clients cannot */
  canManage?: boolean;
}

export function ProjectOverview({ projectId, initialOverview, group, canManage }: ProjectOverviewProps) {
  const visibleTabs = group
    ? (SECTION_GROUPS[group] ?? [])
        .map((id) => {
          const tab = TABS.find((t) => t.id === id);
          if (!tab) return undefined;
          const override = GROUP_LABEL_OVERRIDES[group]?.[id];
          return override ? { ...tab, label: override } : tab;
        })
        .filter((t): t is TabDef => t !== undefined)
    : TABS;

  const [activeTab, setActiveTab] = useState(visibleTabs[0]?.id ?? "frontPage");

  const rawSectionData = initialOverview?.sectionData
    ? (JSON.parse(initialOverview.sectionData) as Record<string, unknown>)
    : {};

  // Helper to save a section and optimistically update local raw data (state not needed
  // since we re-render from saved data on next server fetch; live updates via local state per tab)
  const save = async (sectionKey: string, data: unknown) => {
    await updateSectionData(projectId, sectionKey, data);
  };

  // ── render section content ──────────────────────────────────────────────────
  const renderTab = (tab: TabDef) => {
    const key = tab.id;

    if (tab.type === "notes") {
      return (
        <NotesTab
          key={key}
          value={(rawSectionData[key] as string) ?? ""}
          placeholder={`Add ${tab.label} notes here…`}
          onSave={(text) => save(key, text)}
        />
      );
    }

    if (tab.type === "info") {
      const infoGroups = key === "quickLinks" ? QUICK_LINKS_GROUPS : FRONT_PAGE_GROUPS;
      return (
        <InfoTab
          key={key}
          groups={infoGroups}
          data={(rawSectionData[key] as Row) ?? {}}
          onSave={(data) => save(key, data)}
        />
      );
    }

    if (tab.type === "checklist") {
      let groups: CGroup[] = [];
      if (key === "onboarding")  groups = ONBOARDING_GROUPS;
      if (key === "onPageSEO")   groups = ON_PAGE_SEO_GROUPS;
      if (key === "googleAds")   groups = GOOGLE_ADS_GROUPS;
      if (key === "localSEO")    groups = LOCAL_SEO_GROUPS;
      if (key === "webGoLive")   groups = WEB_GO_LIVE_GROUPS;

      const state = (rawSectionData[key] as ChecklistState) ?? {};

      // For checklist: save immediately on toggle, merge with existing
      const handleToggle = async (id: string, val: boolean) => {
        const next = { ...state, [id]: val };
        await save(key, next);
      };

      return (
        <ChecklistTab
          key={key}
          groups={groups}
          state={state}
          onToggle={handleToggle}
        />
      );
    }

    if (tab.type === "table") {
      const cols = TABLE_COLS[key] ?? [];
      const defRows = DEFAULT_ROWS[key] ?? [];
      const savedRows = rawSectionData[key] as Row[] | null;
      // Credentials sections: only managers/owners/admins may delete rows
      const canDeleteRow = CREDENTIAL_TAB_IDS.has(key) ? (canManage ?? true) : true;

      return (
        <TableTab
          key={key}
          sectionId={key}
          columns={cols}
          defaultRows={defRows}
          savedRows={savedRows}
          onSave={(rows) => save(key, rows)}
          canDeleteRow={canDeleteRow}
        />
      );
    }

    return null;
  };

  const activeTabDef = visibleTabs.find((t) => t.id === activeTab) ?? visibleTabs[0];

  return (
    <div className="flex flex-col h-full">
      {/* ── Sub-tab bar (hidden when only one section in the group) ─────────── */}
      {visibleTabs.length > 1 && (
        <div className="border-b bg-card overflow-x-auto flex-shrink-0">
          <nav className="flex gap-0.5 px-4 py-1" role="tablist">
            {visibleTabs.map((tab) => (
              <button
                key={tab.id}
                role="tab"
                aria-selected={activeTab === tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  "flex items-center gap-1.5 whitespace-nowrap px-3 py-2 text-xs font-medium rounded-t-md transition-colors",
                  activeTab === tab.id
                    ? "bg-background border border-b-background border-border -mb-px text-foreground"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/40"
                )}
              >
                <ChevronRight className={cn("h-3 w-3 transition-transform", activeTab === tab.id && "rotate-90")} />
                {tab.label}
              </button>
            ))}
          </nav>
        </div>
      )}

      {/* ── Tab content ─────────────────────────────────────────────────────── */}
      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-6xl mx-auto">
          {activeTabDef && renderTab(activeTabDef)}
        </div>
      </div>
    </div>
  );
}
