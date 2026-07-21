// HighLevel opportunity pipelines lib layer.
//
// `GET /opportunities/pipelines` returns every pipeline configured in a
// sub-account, each with its ordered stages. Agents need this to know
// which pipelineId / stage names to reason about before searching
// opportunities.
//
// Note the endpoint uses `locationId` (camelCase) as its query param,
// unlike `/opportunities/search` which uses `location_id`. HighLevel is
// inconsistent here — match each endpoint exactly.

import { crmFetchJson } from "./client";

export type PipelineStage = {
  id: string;
  name: string;
  position: number | null;
};

export type Pipeline = {
  id: string;
  name: string;
  stages: PipelineStage[];
};

type RawStage = {
  id?: string;
  name?: string;
  position?: number;
};

type RawPipeline = {
  id?: string;
  name?: string;
  stages?: RawStage[];
};

type PipelinesResponse = {
  pipelines?: RawPipeline[];
};

/** Lists every pipeline (with stages) for a location. */
export async function getPipelines(locationId: string): Promise<Pipeline[]> {
  const url = new URL(
    "/opportunities/pipelines",
    "https://services.leadconnectorhq.com"
  );
  url.searchParams.set("locationId", locationId);

  const json = await crmFetchJson<PipelinesResponse>(
    locationId,
    `${url.pathname}${url.search}`
  );

  return (json.pipelines ?? []).map((p) => ({
    id: p.id ?? "",
    name: p.name ?? "(unnamed pipeline)",
    stages: (p.stages ?? []).map((s) => ({
      id: s.id ?? "",
      name: s.name ?? "(unnamed stage)",
      position: s.position ?? null,
    })),
  }));
}
