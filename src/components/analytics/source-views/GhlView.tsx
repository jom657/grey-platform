"use client";

// Combined GoHighLevel per-source view. Renders Forms + Calls in a single
// scroll, with one SourceHeader and a "FORMS" / "CALLS" eyebrow before
// each block.

import { Inbox, Phone } from "lucide-react";
import { SourceHeader } from "../SourceHeader";
import { SectionTitle } from "../source-primitives";
import { FormsView } from "./FormsView";
import { CallsView } from "./CallsView";
import type { SourceMeta } from "../source-registry";
import type {
  GhlCallsSection,
  GhlFormsSection,
} from "@/lib/magnet/detailed-types";

export function GhlView({
  forms,
  calls,
  meta,
  scopeLabel,
}: {
  forms: GhlFormsSection;
  calls: GhlCallsSection;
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
        <CallsView data={calls} meta={meta} scopeLabel={scopeLabel} hideHeader />
      </section>
    </div>
  );
}
