/**
 * Field ciphertext envelope — the frozen `enc:v1` format as pure data.
 *
 * Contract source: feature-field-security-fle.md piece 7.7 — the format is
 * FROZEN: `enc:v1:<subject>:<base64url(iv‖ct‖tag)>`. Every ciphertext ever
 * written carries this shape — in live rows, backups, audit deltas,
 * replicas — so the grammar can never drift. The embedded subject makes
 * every ciphertext self-describing in forensics/backup inspection without
 * external context, and is what makes key-destruction erasure renderable.
 *
 * This module is PURE DATA (piece 6.5): types + parse/build/validate only.
 * It performs no cryptographic operation and imports nothing — core is
 * environment-neutral by hard invariant (no `node:crypto` here, ever).
 * The seal/open operations live in `@primebrick/dal-pg` where the
 * interception is repository-level and `node:crypto` sync is legitimate.
 */

export const FIELD_CRYPTO_VERSION = "v1";

/** Input claims the `enc:` shape but violates the format grammar. */
export class FieldCiphertextFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FieldCiphertextFormatError";
  }
}

export interface ParsedFieldCiphertext {
  version: string;
  subject: string;
  /** base64url segment — iv ‖ ciphertext ‖ tag. */
  payload: string;
}

/**
 * The closed grammar. Subject can never contain `:` — uuids satisfy this
 * by construction, which is why they are safe subjects. The payload charset
 * is base64url; padding is tolerated if present because producers in other
 * ecosystems may emit it, and the payload is opaque to this layer anyway.
 */
const FORMAT_RE = /^enc:v1:([^:]+):([A-Za-z0-9_-]+=*)$/;

/** Type guard — the value is a well-formed v1 field ciphertext. */
export function isFieldCiphertext(value: unknown): value is string {
  return typeof value === "string" && FORMAT_RE.test(value);
}

/** Parse a ciphertext value into its self-describing segments.
 *  Throws FieldCiphertextFormatError on malformed input. */
export function parseFieldCiphertext(value: string): ParsedFieldCiphertext {
  const match = FORMAT_RE.exec(value);
  if (!match) throw new FieldCiphertextFormatError("not a v1 field ciphertext");
  return { version: FIELD_CRYPTO_VERSION, subject: match[1], payload: match[2] };
}

/** Compose the frozen envelope shape from its segments — the inverse of
 *  parse, for producers that already hold ciphertext bytes. */
export function buildFieldCiphertext(subject: string, payload: string): string {
  if (!subject || subject.includes(":")) {
    throw new FieldCiphertextFormatError("subject must be non-empty and never contain ':'");
  }
  return `enc:${FIELD_CRYPTO_VERSION}:${subject}:${payload}`;
}
