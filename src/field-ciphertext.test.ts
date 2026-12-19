/**
 * FLE M1 — `enc:v1` field-ciphertext envelope format (RED spec, pre-implementation).
 *
 * Contract source: feature-field-security-fle.md piece 7.7 — the format is
 * FROZEN: `enc:v1:<subject>:<base64url(iv‖ct‖tag)>`. This module is the
 * pure-data env-neutral home of the format in @primebrick/core (piece 6.5):
 * types + parse/build/validate ONLY — never a crypto primitive, never a
 * node:crypto import (core env-neutrality invariant).
 *
 * Why frozen: every ciphertext ever written carries this shape — in live
 * rows, backups, audit deltas, replicas. A format drift would strand data.
 * The self-describing subject is what makes erasure renderable and forensic
 * inspection possible without external context.
 */

import { describe, expect, it } from "vitest";
import { extJsonStringify } from "./ext-json.js";
import {
  buildFieldCiphertext,
  FIELD_CRYPTO_VERSION,
  FieldCiphertextFormatError,
  isFieldCiphertext,
  parseFieldCiphertext,
} from "./field-ciphertext.js";

describe("field-ciphertext envelope — frozen format enc:v1", () => {
  it("exposes the version constant v1 — the format version is data, not convention", () => {
    expect(FIELD_CRYPTO_VERSION).toBe("v1");
  });

  it("parse decomposes a well-formed ciphertext into exact segments", () => {
    const parsed = parseFieldCiphertext("enc:v1:018f8c2e-9abc-7def-8000-000000000000:AAAAbbbbCCCC");
    expect(parsed.version).toBe("v1");
    expect(parsed.subject).toBe("018f8c2e-9abc-7def-8000-000000000000");
    expect(parsed.payload).toBe("AAAAbbbbCCCC");
  });

  it("buildFieldCiphertext composes the exact frozen shape — parse(build(x)) is identity", () => {
    const subject = "018f8c2e-9abc-7def-8000-000000000000";
    const payload = "DEADbeef00_-";
    const wire = buildFieldCiphertext(subject, payload);
    expect(wire).toBe(`enc:v1:${subject}:${payload}`);
    const parsed = parseFieldCiphertext(wire);
    expect(parsed.subject).toBe(subject);
    expect(parsed.payload).toBe(payload);
  });

  it("isFieldCiphertext type-guard accepts well-formed and rejects everything else", () => {
    expect(isFieldCiphertext("enc:v1:abc:AAAA")).toBe(true);
    expect(isFieldCiphertext("enc:v1:abc:")).toBe(false);
    expect(isFieldCiphertext("enc:v2:abc:AAAA")).toBe(false);
    expect(isFieldCiphertext("dec:v1:abc:AAAA")).toBe(false);
    expect(isFieldCiphertext("plaintext")).toBe(false);
    expect(isFieldCiphertext(42)).toBe(false);
    expect(isFieldCiphertext(null)).toBe(false);
    expect(isFieldCiphertext(undefined)).toBe(false);
  });

  it("rejects malformed shapes with the typed format error — never a silent misparse", () => {
    for (const bad of [
      "",
      "enc:v1::AAAA", // empty subject
      "enc:v1:abc", // missing payload segment
      "enc:v1:abc:AAAA:extra", // extra segment
      "enc:v1:abc:AAAA+BB/", // non-base64url charset in payload
      "enc:v1:abc:AAAA BB", // whitespace in payload
    ]) {
      expect(() => parseFieldCiphertext(bad), `must reject: ${extJsonStringify(bad)}`).toThrow(FieldCiphertextFormatError);
    }
  });

  it("subject grammar: colons are structurally impossible in a well-formed envelope", () => {
    // the grammar itself forbids ':' inside subject — a value with colons is
    // simply not parseable as enc:v1, which is why uuids are safe subjects.
    expect(isFieldCiphertext("enc:v1:a:b:AAAA")).toBe(false);
  });

  it("payload charset is base64url — url-safe alphabet, no padding requirement", () => {
    expect(isFieldCiphertext("enc:v1:subj:ABCdef123_-")).toBe(true);
    expect(isFieldCiphertext("enc:v1:subj:ABCdef123_-=")).toBe(true); // padding tolerated if present
  });

  it("the module is pure data — importing it must not require node:crypto", async () => {
    // env-neutrality invariant: core is consumed in browser/edge/worker
    // contexts where node:crypto does not exist. The format module is pure
    // data by ratification (piece 6.5) — this import IS the test.
    const mod = await import("./field-ciphertext.js");
    expect(typeof mod.parseFieldCiphertext).toBe("function");
    expect(typeof mod.buildFieldCiphertext).toBe("function");
    expect(typeof mod.isFieldCiphertext).toBe("function");
  });
});
