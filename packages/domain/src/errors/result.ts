// Domain code never throws: every failure is a typed DomainError inside a Result.
export type Result<T, E> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };

export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const err = <E>(error: E): Result<never, E> => ({ ok: false, error });

export type DomainErrorCode =
  | "TORN_LINE"
  | "CRLF_REJECTED"
  | "EXTRA_NEWLINE"
  | "MISSING_SUFFIX"
  | "HASH_MISMATCH";

export interface DomainError {
  readonly code: DomainErrorCode;
  readonly detail: string;
}

export const domainError = (code: DomainErrorCode, detail: string): DomainError => ({ code, detail });
