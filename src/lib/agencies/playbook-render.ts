import { z } from "zod";

const text = z.string().max(4000); // PLAYBOOK_SECTION_MAX

export const agencyPlaybookSchema = z.object({
  about: text.optional(),
  voice: text.optional(),
  rules: text.optional(),
  deliverableFormat: text.optional(),
  neverDo: text.optional(),
  updatedAt: z.string().optional(),
  updatedBy: z.string().optional(),
});

export type AgencyPlaybook = z.infer<typeof agencyPlaybookSchema>;

/** The four-thousand-character text sections, in the order they are rendered. */
export const PLAYBOOK_SECTIONS = ["about", "voice", "rules", "deliverableFormat", "neverDo"] as const;
export type PlaybookSection = (typeof PLAYBOOK_SECTIONS)[number];
export const PLAYBOOK_SECTION_MAX = 4000;

const SECTIONS: Array<[PlaybookSection, string]> = [
  ["about", "About the agency"],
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
