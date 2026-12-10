// SEO Autopilot thresholds, in one place. Values come from the spec
// (docs/superpowers/specs/2026-10-27-seo-autopilot-v1-design.md).

export const SEO_AUTOPILOT_KEY = "seo-autopilot";
export const SEO_AUTOPILOT_SKILL_NAME = "seo_autopilot";

/** New fixes a scan may add per client (admin-editable per client, 1–20). */
export const DEFAULT_CAP = 5;
export const MIN_CAP = 1;
export const MAX_CAP = 20;
/** The weekly scan skips a client with this many open fixes (Scan now doesn't). */
export const OPEN_LIMIT = 10;
/** No new fix of the same type on a page this long after one was marked done. */
export const COOLDOWN_DAYS = 60;
/** A skipped (page, type) isn't suggested again for this long. */
export const SKIP_SUPPRESS_DAYS = 90;

export const CTR_WINDOW_DAYS = 28;
export const CTR_MIN_IMPRESSIONS = 100;
export const CTR_MAX_POSITION = 10;

/** Decay: clicks down this share vs the comparison period, above the floor. */
export const DECAY_DROP = 0.2;
export const DECAY_MIN_PRIOR_CLICKS = 50;
/** Below this much GSC history, compare to the previous 3 months instead of a year ago. */
export const DECAY_MIN_MONTHS_FOR_YOY = 15;
export const DECAY_LOST_QUERIES = 10;
/** Appended to a scan's result when decay was skipped for too little Search Console history. */
export const DECAY_RAMP_UP_NOTE = "Content refresh checks start once there are 6 months of Search Console data.";

/** Most pages a scan reads over HTTP (sequential, polite to client sites). */
export const MAX_PAGE_READS = 25;
export const SCHEMA_TOP_PAGES = 30;

export const TITLE_MAX = 60;
export const META_MIN = 120;
export const META_MAX = 160;

/** Daily live checks after Done stop after this many tries. */
export const LIVE_CHECK_MAX_TRIES = 7;
/** Measurement windows around doneAt (GSC data lags ~3 days). */
export const MEASURE_BEFORE_DAYS = 28;
export const MEASURE_LAG_DAYS = 3;
export const MEASURE_AFTER_DAYS = 28;
export const MEASURE_DUE_DAYS = MEASURE_LAG_DAYS + MEASURE_AFTER_DAYS + 3; // 34

export const DEFAULT_DAILY_RUN_CAP = 40;
/** A scan still RUNNING after this long died without updating its row. */
export const SCAN_STALE_MS = 30 * 60_000;
/** Scan message when the client has no "Services we perform"; the By client row offers Add services on it. */
export const NO_SERVICES_MESSAGE = "No services for this client yet. Add them, then scan again.";

/** Schema types Google retired or never shows; never suggested. */
export const DEPRECATED_SCHEMA_TYPES = [
  "HowTo",
  "SpecialAnnouncement",
  "CourseInfo",
  "EstimatedSalary",
  "LearningVideo",
  "ClaimReview",
  "VehicleListing",
];

/** LocalBusiness subtypes common for our clients (any type containing "LocalBusiness" also counts). */
export const LOCAL_BUSINESS_TYPES = [
  "LocalBusiness",
  "Plumber",
  "Electrician",
  "HVACBusiness",
  "RoofingContractor",
  "HomeAndConstructionBusiness",
  "GeneralContractor",
  "HousePainter",
  "Locksmith",
  "LocksmithService",
  "MovingCompany",
  "ProfessionalService",
  "AutomotiveBusiness",
  "AutoRepair",
  "Dentist",
  "LegalService",
  "Attorney",
  "PestControl",
  "CleaningService",
];
