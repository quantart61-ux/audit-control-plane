// Domain code never throws: every failure is a typed DomainError inside a Result.
export type Result<T, E> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };

export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const err = <E>(error: E): Result<never, E> => ({ ok: false, error });

export type DomainErrorCode =
  | "TORN_LINE"
  | "CRLF_REJECTED"
  | "EXTRA_NEWLINE"
  | "MISSING_SUFFIX"
  | "HASH_MISMATCH"
  | "INVALID_UTF8"
  | "INVALID_JSON"
  | "INVALID_ROOT_TYPE"
  | "DUPLICATE_KEY"
  | "EMBEDDED_ENTRY_HASH"
  | "INVALID_LITERAL"
  | "FLOAT_OVERFLOW"
  | "INT64_OUT_OF_RANGE"
  | "FORBIDDEN_DOLLAR_KEY"
  | "NESTING_TOO_DEEP"
  | "UNSUPPORTED_VERSION"
  | "SEQ_MISMATCH"
  | "PREV_HASH_MISMATCH"
  | "MONOTONIC_NOT_INT"
  | "HEAD_MISMATCH"
  | "INVALID_BREAKER_TRANSITION";

export interface DomainError {
  readonly code: DomainErrorCode;
  readonly detail: string;
}

export const domainError = (code: DomainErrorCode, detail: string): DomainError => ({ code, detail });
