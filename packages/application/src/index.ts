// Depends only on @acp/domain (.dependency-cruiser.cjs). Use cases and the ports they need.
export const APPLICATION_LAYER = "application" as const;
export * from "./ports/index.ts";
export { ingestAuditBatch, type IngestDeps, type IngestInput, type IngestResult, type IngestError } from "./use-cases/ingest-audit-batch.ts";
