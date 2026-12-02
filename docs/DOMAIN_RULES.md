# Domain rules (audit_v2 and breaker)

Normative source: Tier 1 `governance/audit.py` and `governance/breaker.py`, plus the owner's
decisions in Tier 1 `docs/tier2/REVIEW.md`. Tier 2 must agree with Tier 1; `scripts/differential/`
checks it in CI.

## Line framing and hash (per line, in Tier 1's order)
1. The line ends with exactly one 0x0A (`TORN_LINE`), contains no 0x0D (`CRLF_REJECTED`), no second 0x0A (`EXTRA_NEWLINE`).
2. It ends with `,"entry_hash":"<64 lowercase hex>"}` (`MISSING_SUFFIX`).
3. `body` = the bytes before that suffix + `}`; `entry_hash` = sha256(ascii(prev_hash) + body), checked
   BEFORE parsing (`HASH_MISMATCH`). Genesis prev_hash = 64 × `0`.

## Body (strict parser, never `JSON.parse`)
UTF-8 strict (`INVALID_UTF8`); JSON per RFC 8259 (`INVALID_JSON`); root is an object
(`INVALID_ROOT_TYPE`); duplicate keys at any depth, found when the object closes (`DUPLICATE_KEY`);
no `NaN`/`Infinity` literals (`INVALID_LITERAL`); floats must be finite (`FLOAT_OVERFLOW`); integers are
exact and signed 64-bit (`INT64_OUT_OF_RANGE`); a top-level `entry_hash` key is refused
(`EMBEDDED_ENTRY_HASH`, owner decision 2: top level only); `$` keys only as the exact one-key
`{"$nf": "NaN"|"+Inf"|"-Inf"}` (`FORBIDDEN_DOLLAR_KEY`), which becomes a `NonFinite` value, never
equal to the string `"NaN"`. When two value rules are broken, the same one as Tier 1 is reported.

## Record
`v` is the integer 2 (`UNSUPPORTED_VERSION`); `seq_id` continues without gaps (`SEQ_MISMATCH`);
`prev_hash` equals the previous `entry_hash` (`PREV_HASH_MISMATCH`); `monotonic_ns` is an integer
(`MONOTONIC_NOT_INT`, owner decision 1); going down is only a `MONOTONIC_RESET` warning (reboot).

## Breaker (owner decision 4)
The state is read from what Tier 1 logged (`from`/`to` of transition records, `state` of RUN records),
never recomputed. Each logged step must be one Tier 1's `step()` can log (26 legal triples, checked by
exhaustive search in CI). The state may become TRIPPED without a record (failed write, lost STATE,
back-fill, REBASELINE), never less restrictive (`INVALID_BREAKER_TRANSITION`). Not checkable from the
log: the K clean runs before NORMAL.

## Streams
A Tier 1 REBASELINE starts a new Tier 2 stream with `parentStreamId` (owner decision 3).
