import { z } from "zod";

const text = z.string().max(4000);

export const agencyPlaybookSchema = z.object({
  voice: text.optional(),
  rules: text.optional(),
  deliverableFormat: text.optional(),
  neverDo: text.optional(),
  updatedAt: z.string().optional(),
  updatedBy: z.string().optional(),
});

export type AgencyPlaybook = z.infer<typeof agencyPlaybookSchema>;

const SECTIONS: Array<[keyof AgencyPlaybook, string]> = [
  ["voice", "House voice"],
  ["rules", "Rules"],
  ["deliverableFormat", "Deliverable format"],
  ["neverDo", "Never do"],
];

/** Markdown block handed to every agent run; "" when nothing is filled. */
export function renderPlaybook(p: AgencyPlaybook | null): string {
  if (!p) return "";
  return SECTIONS.flatMap(([key, title]) => {
    const body = (p[key] ?? "").trim();
    return body ? [`### ${title}\n${body}`] : [];
  }).join("\n\n");
}
