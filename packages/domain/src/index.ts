// Pure TypeScript: no node:*, no npm packages, no outer layers (.dependency-cruiser.cjs).
export const DOMAIN_LAYER = "domain" as const;
export { ok, err, domainError, type Result, type DomainError, type DomainErrorCode } from "./errors/result.ts";
export { splitLines, splitLine, type SplitLine } from "./services/framing.ts";
export { GENESIS, entryHash, type Sha256HexFn } from "./services/hash.ts";
export { NonFinite, type NonFiniteKind } from "./value-objects/non-finite.ts";
export { parseBody, type JsonValue, type JsonObject } from "./parser/json.ts";
export { verifyChain, type VerifiedChain, type VerifiedEntry, type ChainError, type ChainStart, type ChainWarning } from "./services/verify-chain.ts";
export { auditBreaker, type BreakerAudit, type BreakerState } from "./services/breaker-audit.ts";
