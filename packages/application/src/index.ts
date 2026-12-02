// Depends only on @acp/domain (.dependency-cruiser.cjs). Use cases and the ports they need.
export const APPLICATION_LAYER = "application" as const;
export * from "./ports/index.ts";
export { ingestAuditBatch, type IngestDeps, type IngestInput, type IngestResult, type IngestError } from "./use-cases/ingest-audit-batch.ts";
export { verifyChainIntegrity, type IntegrityReport, type IntegrityCode, type VerifyDeps } from "./use-cases/verify-chain-integrity.ts";
export { recordRecoveryApproval, type ApprovalError, type ApprovalResult } from "./use-cases/record-recovery-approval.ts";
export { verifyAllStreams, type StreamCheck } from "./use-cases/verify-all-streams.ts";
