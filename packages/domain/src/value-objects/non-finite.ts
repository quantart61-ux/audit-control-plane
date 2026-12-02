// A float NaN/+Inf/-Inf as Tier 1 encodes it ({"$nf": ...}); never equal to the string "NaN".
export type NonFiniteKind = "NaN" | "+Inf" | "-Inf";

export class NonFinite {
  readonly kind: NonFiniteKind;
  constructor(kind: NonFiniteKind) {
    this.kind = kind;
  }
}
