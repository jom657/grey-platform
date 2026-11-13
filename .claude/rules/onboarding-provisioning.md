---
paths:
  - "src/lib/provisioning/**"
  - "src/lib/onboarding/**"
  - "src/actions/service-config.ts"
  - "src/actions/onboarding*.ts"
  - "src/components/templates/service-setup/**"
---

# Onboarding auto-provisioning

When a client finishes the onboarding wizard, MagnetOS auto-creates the project's boards and copies a Drive template per purchased package — no team action. Config lives in `ServicePackageConfig` (`(code, packageKey)` → ordered `templateIds` + `driveTemplateFolderId`), edited at `/templates` → Service Setup (`src/actions/service-config.ts` + `ServiceSetupPanel`). `completeOnboarding` fires `enqueueProvisioning(projectId)` (BullMQ `provisioning` queue/worker booted in `instrumentation.ts`; inline fallback when Redis is down) → `provisionProject` (`src/lib/provisioning/provision.ts`) creates each board via `createSubproject`, recursively copies the Drive tree via `copyDriveFolderTree` (`src/lib/google-drive.ts`) into `Project.googleDriveFolderId`, and stamps `ProjectService.provisionedAt` so each package provisions exactly once (a service added later provisions independently). Boards are name-deduped across packages + existing subprojects; Drive copy skipped when the project has no Drive folder. Discord is out of scope (wired in n8n). Migration `20260701000000_service_provisioning`. **Per-service trigger:** provisioning also fires per-service the moment a service's onboarding *section* is fully addressed (every step COMPLETED or SKIPPED) — `setStepStatus` calls `sectionServiceToProvision` (`src/lib/provisioning/section-complete.ts`) and enqueues `enqueueProvisioning(projectId, [code])`; `provisionProject(projectId, { codes })` scopes to that service. So SEO boards spin up when the SEO section is done without waiting for Brand/Ads. `completeOnboarding` remains the final full sweep. Both paths are idempotent via `provisionedAt`.
