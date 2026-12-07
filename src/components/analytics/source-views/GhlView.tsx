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
  clientFacing = false,
}: {
  forms: GhlFormsSection;
  calls: GhlCallsSection;
  /** Revenue/ROI — single-client only; `null` in portfolio view. */
  opportunities: GhlOpportunitiesSection | null;
  meta: SourceMeta;
  scopeLabel?: string;
  /** The client's report link: no explanations, CTAs or re-run buttons. */
  clientFacing?: boolean;
}) {
  const sub = (text: string) => (clientFacing ? undefined : text);
  return (
    <div className="space-y-6">
      <SourceHeader clientFacing={clientFacing} meta={meta} scopeLabel={scopeLabel} />

      <section className="space-y-5">
        <SectionTitle
          icon={Inbox}
          title="Forms"
          subtitle={sub("GHL form submissions across all sites")}
        />
        <FormsView data={forms} meta={meta} scopeLabel={scopeLabel} hideHeader clientFacing={clientFacing} />
      </section>

      <section className="space-y-5">
        <SectionTitle
          icon={Phone}
          title="Calls"
          subtitle={sub("Answered, missed, voicemail")}
        />
        {calls.available ? (
          <CallsView data={calls} meta={meta} scopeLabel={scopeLabel} hideHeader clientFacing={clientFacing} />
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
            subtitle={sub("Opportunities — won by created date this window")}
          />
          <OpportunitiesView
            data={opportunities}
            meta={meta}
            scopeLabel={scopeLabel}
            hideHeader
            clientFacing={clientFacing}
          />
        </section>
      )}
    </div>
  );
}
