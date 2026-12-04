import { featureBlockFor } from "@/lib/agencies/features";
import { automationFeature } from "@/lib/agencies/constants";
import { BLOG_AUTOMATION_KEY } from "@/lib/blog/constants";

/** Why Content (the tool or the Blog & Social automation) is off for this client's agency, or null when it's on. */
export function contentFeatureBlock(clientAccountId: string): Promise<string | null> {
  return featureBlockFor(clientAccountId, ["tool:content", automationFeature(BLOG_AUTOMATION_KEY)], "Content");
}
