"use client";

// Combined GoHighLevel per-source view. Renders Forms + Calls in a single
// scroll, with one SourceHeader and a "FORMS" / "CALLS" eyebrow before
// each block.

import { Inbox, Phone, TrendingUp } from "lucide-react";
import { SourceHeader } from "../SourceHeader";
import { SectionTitle } from "../source-primitives";
import { FormsView } from "./FormsView";
import { CallsView } from "./CallsView";
import { OpportunitiesView } from "./OpportunitiesView";
import type { SourceMeta } from "../source-registry";
import type {
  GhlCallsSection,
  GhlFormsSection,
  GhlOpportunitiesSection,
} from "@/lib/analytics/detailed-types";

export function GhlView({
  forms,
  calls,
  opportunities,
  meta,
  scopeLabel,
}: {
  forms: GhlFormsSection;
  calls: GhlCallsSection;
  /** Revenue/ROI — single-client only; `null` in portfolio view. */
  opportunities: GhlOpportunitiesSection | null;
  meta: SourceMeta;
  scopeLabel?: string;
}) {
  return (
    <div className="space-y-6">
      <SourceHeader meta={meta} scopeLabel={scopeLabel} />

      <section className="space-y-5">
        <SectionTitle
          icon={Inbox}
          title="Forms"
          subtitle="GHL form submissions across all sites"
        />
        <FormsView data={forms} meta={meta} scopeLabel={scopeLabel} hideHeader />
      </section>

      <section className="space-y-5">
        <SectionTitle
          icon={Phone}
          title="Calls"
          subtitle="Answered, missed, voicemail"
        />
        {calls.available ? (
          <CallsView data={calls} meta={meta} scopeLabel={scopeLabel} hideHeader />
        ) : (
          <p className="px-1 py-6 text-center text-sm text-muted-foreground">
            Calls are not available yet.
          </p>
        )}
      </section>

      {opportunities && (
        <section className="space-y-5">
          <SectionTitle
            icon={TrendingUp}
            title="Revenue"
            subtitle="Opportunities — won by created date this window"
          />
          <OpportunitiesView
            data={opportunities}
            meta={meta}
            scopeLabel={scopeLabel}
            hideHeader
          />
        </section>
      )}
    </div>
  );
}
