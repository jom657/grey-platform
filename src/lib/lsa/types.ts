// Types for the Google Local Services API and the aggregated shapes we
// expose to the UI.

/** Money type as returned by Google APIs (google.type.Money). */
export type GoogleMoney = {
  currencyCode: string;
  /** Integer dollars (or whatever the major currency unit is). String per spec. */
  units?: string;
  /** Nanos (10^-9). Combined with units gives the full amount. */
  nanos?: number;
};

/** Raw shape of one accountReport from accountReports:search.
 *  Note: Google's API surface is inconsistent — number-like fields can
 *  arrive as strings, plain numbers, or in nested message form. Types
 *  below capture the variants seen in the wild; `moneyToNumber` and
 *  `intOrZero` in api.ts normalize. */
export type AccountReport = {
  accountId: string;
  businessName?: string;
  currencyCode?: string; // top-level — separate from totalCost when it's a number
  currentPeriodChargedLeads?: string | number;
  currentPeriodConnectedPhoneCalls?: string | number;
  currentPeriodPhoneCalls?: string | number;
  currentPeriodTotalCost?: GoogleMoney | number | string;
  previousPeriodChargedLeads?: string | number;
  previousPeriodConnectedPhoneCalls?: string | number;
  previousPeriodPhoneCalls?: string | number;
  previousPeriodTotalCost?: GoogleMoney | number | string;
  totalReview?: number;
  averageFiveStarRating?: number;
  averageWeeklyBudget?: number;
};

export type AccountReportSearchResponse = {
  accountReports?: AccountReport[];
};

/** UI-facing per-account block — fields normalized to numbers, money as decimal. */
export type LsaPerAccountReport = {
  customerId: string;
  businessName: string | null;
  currencyCode: string;
  chargedLeads: number;
  totalCost: number;
  phoneCalls: number;
  connectedCalls: number;
  missedCalls: number;
  costPerLead: number; // 0 when chargedLeads == 0
  smsMessages: number; // 0 when API not callable or returns nothing
  totalReviews: number;
  averageRating: number;
  prior: {
    chargedLeads: number;
    totalCost: number;
    phoneCalls: number;
    connectedCalls: number;
    missedCalls: number;
    costPerLead: number;
    smsMessages: number;
  };
};

/** Aggregated KPIs (either single account when mode='<customerId>' or summed when 'all'). */
export type LsaKpis = {
  currencyCode: string;
  chargedLeads: number;
  totalCost: number;
  phoneCalls: number;
  connectedCalls: number;
  missedCalls: number;
  costPerLead: number;
  smsMessages: number;
  totalReviews: number;
  averageRating: number;
  prior: {
    chargedLeads: number;
    totalCost: number;
    phoneCalls: number;
    connectedCalls: number;
    missedCalls: number;
    costPerLead: number;
    smsMessages: number;
  };
};

export type LsaAccountError = {
  customerId: string;
  message: string;
};

export class LsaApiError extends Error {
  customerId: string;
  status?: number;
  constructor(message: string, customerId: string, status?: number) {
    super(message);
    this.name = "LsaApiError";
    this.customerId = customerId;
    this.status = status;
  }
}
