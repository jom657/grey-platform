// Load specs for the analytics_fact tables (analytics store design §4.3–4.5, §6).
// Derived from analytics-db/migrations/0003_dim.sql, 0004_fact.sql, 0005_agg.sql:
// every table, column and dictionary name below is a real one. These names are
// the only identifiers the loader puts into SQL text; values always travel as
// parameters. load.test.ts checks every identifier against IDENT.

export type ColType =
  | "smallint"
  | "int"
  | "bigint"
  | "double precision"
  | "numeric"
  | "boolean"
  | "text"
  | "date"
  | "timestamptz"
  | "text[]"
  | "jsonb"
  | "bytea";

export type Scalar = string | number | boolean | null | string[] | Record<string, unknown>;

export interface ColumnSpec {
  name: string;
  type: ColType;
  /** May be omitted or null (personal and descriptive fields). */
  nullable?: boolean;
  /** Used when the row omits the column (boolean flags with a table default). */
  default?: Scalar;
}

/** A text dictionary (analytics_dim.gsc_query …): the row carries the text under `input`. */
export interface TextDim {
  kind: "text";
  /** Row key holding the text; equals the dictionary's text column. */
  input: string;
  dict: string;
  idColumn: string;
}

/** A campaign dictionary keyed by external id within one source. */
export interface CampaignDim {
  kind: "campaign";
  dict: string;
  idColumn: "campaign_id";
  /** campaign_type (Google Ads) or objective (Facebook Ads); optional in the row. */
  extraColumn: string;
}

/** analytics_meta.metric, looked up by name within one kind (GBP daily metrics). */
export interface MetricDim {
  kind: "metric";
  idColumn: "metric_id";
  metricKind: string;
}

export type DimSpec = TextDim | CampaignDim | MetricDim;

export interface AggSpec {
  table: string;
  columns: ColumnSpec[];
}

/**
 * How analytics_agg.source_month is recomputed for the affected months.
 * - agg: sum of the agg table's daily totals, metric name → agg column. Only
 *   additive metrics: *_distinct come from a month-range request, never a sum.
 * - fact_metric: sum of gbp_metric_day per metric_id (GBP returns every metric
 *   in full; nothing is capped).
 * The loader deletes and rewrites only the metric ids listed here, so two tables
 * on one source (Google Ads campaigns and LSA leads share a GOOGLE_ADS source)
 * never overwrite each other's months.
 */
export type MonthSpec =
  | { from: "agg"; metricKind: string; metrics: Record<string, string> }
  | { from: "fact_metric"; metricKind: string }
  | null;

export interface TableSpec {
  /** analytics_fact.<table> */
  table: string;
  /** ClientDataSourceId.service values allowed to load this table (unchecked when absent). */
  kinds?: string[];
  dims: DimSpec[];
  /** Grain columns stored as given (record tables: lead_id, call_id …). */
  keys: ColumnSpec[];
  /** Measures and descriptive columns stored as given. */
  columns: ColumnSpec[];
  agg: AggSpec | null;
  month: MonthSpec;
}

const c = (name: string, type: ColType, extra: Partial<ColumnSpec> = {}): ColumnSpec => ({ name, type, ...extra });
const opt = (name: string, type: ColType): ColumnSpec => ({ name, type, nullable: true });
const flag = (name: string): ColumnSpec => ({ name, type: "boolean", default: false });

const textDim = (input: string, dict: string, idColumn: string): TextDim => ({
  kind: "text",
  input,
  dict: `analytics_dim.${dict}`,
  idColumn,
});

// --- daily totals tables (0005) -------------------------------------------------

const GSC_DAY: AggSpec = {
  table: "analytics_agg.gsc_day",
  columns: [c("clicks", "bigint"), c("impressions", "bigint"), c("position_x_impr", "double precision")],
};

const GA_DAY: AggSpec = {
  table: "analytics_agg.ga_day",
  columns: [
    c("sessions", "bigint"),
    c("engaged_sessions", "bigint"),
    c("key_events", "bigint"),
    c("screen_page_views", "bigint"),
    c("total_users_distinct", "bigint"),
    c("new_users_distinct", "bigint"),
    c("active_users_distinct", "bigint"),
    flag("sampled"),
    flag("thresholded"),
  ],
};

const ADS_DAY: AggSpec = {
  table: "analytics_agg.ads_day",
  columns: [
    c("cost_micros", "bigint"),
    c("clicks", "bigint"),
    c("impressions", "bigint"),
    c("interactions", "bigint"),
    c("conversions", "numeric"),
    c("conversions_value", "numeric"),
    c("phone_calls", "bigint"),
  ],
};

const FB_DAY: AggSpec = {
  table: "analytics_agg.fb_day",
  columns: [
    c("cost_micros", "bigint"),
    c("clicks", "bigint"),
    c("impressions", "bigint"),
    c("leads", "bigint"),
    c("conversions", "numeric"),
    c("conversions_value", "numeric"),
    c("reach_distinct", "bigint"),
  ],
};

const LSA_DAY: AggSpec = {
  table: "analytics_agg.lsa_day",
  columns: [
    c("leads", "bigint"),
    c("charged_leads", "bigint"),
    c("phone_leads", "bigint"),
    c("message_leads", "bigint"),
    c("cost_micros", "bigint"),
  ],
};

const GBP_DAY: AggSpec = {
  table: "analytics_agg.gbp_day",
  columns: [
    c("impressions_maps", "bigint"),
    c("impressions_search", "bigint"),
    c("call_clicks", "bigint"),
    c("website_clicks", "bigint"),
    c("direction_requests", "bigint"),
    c("conversations", "bigint"),
    c("bookings", "bigint"),
  ],
};

const CALLS_DAY: AggSpec = {
  table: "analytics_agg.calls_day",
  columns: [c("calls", "bigint"), c("answered_calls", "bigint"), c("first_time_calls", "bigint"), c("duration_seconds", "bigint")],
};

const FORMS_DAY: AggSpec = { table: "analytics_agg.forms_day", columns: [c("submissions", "bigint")] };

// --- month metrics (names from analytics_meta.metric, 0002) ---------------------

const GSC_MONTH: MonthSpec = {
  from: "agg",
  metricKind: "GOOGLE_GSC",
  metrics: { clicks: "clicks", impressions: "impressions", position_x_impr: "position_x_impr" },
};

const GA_MONTH: MonthSpec = {
  from: "agg",
  metricKind: "GOOGLE_GA",
  metrics: {
    sessions: "sessions",
    engaged_sessions: "engaged_sessions",
    key_events: "key_events",
    screen_page_views: "screen_page_views",
  },
};

// --- fact tables (0004) -----------------------------------------------------------

const GA_KINDS = ["GOOGLE_GA"];

export const FACT_TABLES = {
  gsc_query_page_day: {
    table: "gsc_query_page_day",
    kinds: ["GOOGLE_GSC"],
    dims: [textDim("query_text", "gsc_query", "query_id"), textDim("page_url", "gsc_page", "page_id")],
    keys: [],
    columns: [c("clicks", "int"), c("impressions", "int"), c("position_x_impr", "double precision")],
    agg: GSC_DAY,
    month: GSC_MONTH,
  },
  ga_channel_day: {
    table: "ga_channel_day",
    kinds: GA_KINDS,
    dims: [textDim("channel_name", "ga_channel", "channel_id")],
    keys: [],
    columns: [
      c("sessions", "bigint"),
      c("engaged_sessions", "bigint"),
      c("key_events", "bigint"),
      c("total_users_distinct", "bigint"),
      c("new_users_distinct", "bigint"),
      c("active_users_distinct", "bigint"),
    ],
    agg: GA_DAY,
    month: GA_MONTH,
  },
  ga_source_medium_day: {
    table: "ga_source_medium_day",
    kinds: GA_KINDS,
    dims: [textDim("source_medium", "ga_source_medium", "source_medium_id")],
    keys: [],
    columns: [c("sessions", "bigint"), c("engaged_sessions", "bigint"), c("key_events", "bigint"), c("total_users_distinct", "bigint")],
    agg: GA_DAY,
    month: GA_MONTH,
  },
  ga_country_day: {
    table: "ga_country_day",
    kinds: GA_KINDS,
    dims: [textDim("country_name", "ga_country", "country_id")],
    keys: [],
    columns: [c("sessions", "bigint"), c("key_events", "bigint"), c("total_users_distinct", "bigint")],
    agg: GA_DAY,
    month: GA_MONTH,
  },
  ga_page_title_day: {
    table: "ga_page_title_day",
    kinds: GA_KINDS,
    dims: [textDim("page_title", "ga_page_title", "page_title_id")],
    keys: [],
    columns: [
      c("screen_page_views", "bigint"),
      c("sessions", "bigint"),
      c("key_events", "bigint"),
      c("total_users_distinct", "bigint"),
    ],
    agg: GA_DAY,
    month: GA_MONTH,
  },
  ga_event_day: {
    table: "ga_event_day",
    kinds: GA_KINDS,
    dims: [textDim("event_name", "ga_event", "event_id")],
    keys: [],
    columns: [c("event_count", "bigint"), c("key_events", "bigint"), c("total_users_distinct", "bigint")],
    agg: GA_DAY,
    month: GA_MONTH,
  },
  ads_campaign_day: {
    table: "ads_campaign_day",
    kinds: ["GOOGLE_ADS"],
    dims: [{ kind: "campaign", dict: "analytics_dim.ads_campaign", idColumn: "campaign_id", extraColumn: "campaign_type" }],
    keys: [],
    columns: [
      c("cost_micros", "bigint"),
      c("clicks", "bigint"),
      c("impressions", "bigint"),
      c("interactions", "bigint"),
      c("conversions", "numeric"),
      c("conversions_value", "numeric"),
      c("phone_calls", "bigint"),
    ],
    agg: ADS_DAY,
    month: {
      from: "agg",
      metricKind: "GOOGLE_ADS",
      metrics: {
        cost_micros: "cost_micros",
        clicks: "clicks",
        impressions: "impressions",
        interactions: "interactions",
        conversions: "conversions",
        conversions_value: "conversions_value",
        phone_calls: "phone_calls",
      },
    },
  },
  // Facebook / CallRail / HighLevel: ClientDataSourceId.service FACEBOOK_ADS /
  // CALLRAIL / GHL (C4), the same names as their metric kinds.
  fb_campaign_day: {
    table: "fb_campaign_day",
    kinds: ["FACEBOOK_ADS"],
    dims: [{ kind: "campaign", dict: "analytics_dim.fb_campaign", idColumn: "campaign_id", extraColumn: "objective" }],
    keys: [],
    columns: [
      c("cost_micros", "bigint"),
      c("clicks", "bigint"),
      c("impressions", "bigint"),
      c("leads", "bigint"),
      c("conversions", "numeric"),
      c("conversions_value", "numeric"),
      c("reach_distinct", "bigint"),
    ],
    agg: FB_DAY,
    month: {
      from: "agg",
      metricKind: "FACEBOOK_ADS",
      metrics: {
        cost_micros: "cost_micros",
        clicks: "clicks",
        impressions: "impressions",
        leads: "leads",
        conversions: "conversions",
        conversions_value: "conversions_value",
      },
    },
  },
  gbp_metric_day: {
    table: "gbp_metric_day",
    kinds: ["GOOGLE_GBP"],
    dims: [{ kind: "metric", idColumn: "metric_id", metricKind: "GOOGLE_GBP" }],
    keys: [],
    columns: [c("value", "bigint")],
    agg: GBP_DAY,
    month: { from: "fact_metric", metricKind: "GOOGLE_GBP" },
  },
  lsa_lead: {
    table: "lsa_lead",
    kinds: ["GOOGLE_ADS"],
    dims: [],
    keys: [c("lead_id", "text")],
    columns: [
      c("created_at", "timestamptz"),
      opt("lead_type", "text"),
      opt("lead_status", "text"),
      opt("category", "text"),
      opt("service", "text"),
      flag("charged"),
      opt("consumer_name", "text"),
      opt("consumer_phone", "text"),
      opt("consumer_email", "text"),
    ],
    agg: LSA_DAY,
    // cost_micros is left out on purpose: an LSA customer is the same GOOGLE_ADS
    // source as its Ads account, whose month cost comes from ads_day.
    month: { from: "agg", metricKind: "GOOGLE_ADS", metrics: { lsa_leads: "leads", lsa_charged_leads: "charged_leads" } },
  },
  lsa_lead_message: {
    table: "lsa_lead_message",
    kinds: ["GOOGLE_ADS"],
    dims: [],
    keys: [c("lead_id", "text"), c("message_id", "text")],
    columns: [c("sent_at", "timestamptz"), opt("direction", "text"), opt("body", "text"), opt("attachment_urls", "text[]")],
    agg: null,
    month: null,
  },
  callrail_call: {
    table: "callrail_call",
    kinds: ["CALLRAIL"],
    dims: [],
    keys: [c("call_id", "text")],
    columns: [
      c("started_at", "timestamptz"),
      c("duration_seconds", "int", { default: 0 }),
      flag("answered"),
      flag("first_call"),
      opt("direction", "text"),
      opt("lead_source", "text"),
      opt("tracking_number", "text"),
      opt("caller_name", "text"),
      opt("caller_phone", "text"),
      opt("recording_url", "text"),
      opt("transcript", "text"),
    ],
    agg: CALLS_DAY,
    month: {
      from: "agg",
      metricKind: "CALLRAIL",
      metrics: {
        calls: "calls",
        answered_calls: "answered_calls",
        first_time_calls: "first_time_calls",
        duration_seconds: "duration_seconds",
      },
    },
  },
  ghl_call: {
    table: "ghl_call",
    kinds: ["GHL"],
    dims: [],
    keys: [c("call_id", "text")],
    columns: [
      c("started_at", "timestamptz"),
      c("duration_seconds", "int", { default: 0 }),
      flag("answered"),
      opt("direction", "text"),
      opt("call_status", "text"),
      opt("contact_name", "text"),
      opt("contact_phone", "text"),
    ],
    agg: CALLS_DAY,
    month: {
      from: "agg",
      metricKind: "GHL",
      metrics: { calls: "calls", answered_calls: "answered_calls", duration_seconds: "duration_seconds" },
    },
  },
  ghl_form: {
    table: "ghl_form",
    kinds: ["GHL"],
    dims: [],
    keys: [c("submission_id", "text")],
    columns: [
      c("submitted_at", "timestamptz"),
      opt("form_name", "text"),
      opt("lead_source", "text"),
      opt("contact_name", "text"),
      opt("contact_email", "text"),
      opt("contact_phone", "text"),
      opt("fields", "jsonb"),
    ],
    agg: FORMS_DAY,
    month: { from: "agg", metricKind: "GHL", metrics: { form_submissions: "submissions" } },
  },
} satisfies Record<string, TableSpec>;

export type FactTable = keyof typeof FACT_TABLES;

export const FACT_TABLE_NAMES = Object.keys(FACT_TABLES) as FactTable[];

export function tableSpec(table: FactTable): TableSpec {
  const spec = (FACT_TABLES as Record<string, TableSpec>)[table];
  if (!spec) throw new Error(`loadWindow: unknown fact table ${String(table)}`);
  return spec;
}

/** Row keys a dimension reads from the input row. */
export function dimInputs(dim: DimSpec): { name: string; required: boolean }[] {
  switch (dim.kind) {
    case "text":
      return [{ name: dim.input, required: true }];
    case "campaign":
      return [
        { name: "campaign_external_id", required: true },
        { name: "campaign_name", required: true },
        { name: dim.extraColumn, required: false },
      ];
    case "metric":
      return [{ name: "metric", required: true }];
  }
}
