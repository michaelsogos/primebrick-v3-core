/**
 * Doc-truth spec — `docs/dev-guide/entity-meta.mdx` must document the
 * COMPLETE `MetaColumnOptionsSource` closed union, not a stale subset.
 *
 * End-user truth (the reader is a dev authoring a meta): the typed
 * contract in `src/entity-meta.ts` already carries the entity-backed
 * client-dictionary member `{entity, value_field, label_field?}` and
 * the `"system.roles"` literal — a dev reading ONLY this guide would
 * author against a union that is two members short, and a legitimate
 * entity-backed declaration would look like a contract violation.
 *
 * The spec reads the real file — never a copy — and asserts species-level
 * facts (presence of the truthful fragments), not exact sentence copies.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const doc = readFileSync(join(__dirname, "..", "docs", "dev-guide", "entity-meta.mdx"), "utf-8");

/** The options_source passage — a bounded window after the first mention,
 *  so assertions target the enumeration itself, not stray later prose. */
function optionsSourcePassage(): string {
  const idx = doc.indexOf("`options_source`");
  if (idx < 0) return "";
  return doc.slice(idx, idx + 900);
}

describe("entity-meta.mdx — options_source union truthfulness", () => {
  it("documents the system.roles literal member", () => {
    expect(optionsSourcePassage()).toContain("system.roles");
  });

  it("documents the entity-backed client-dictionary object shape", () => {
    const passage = optionsSourcePassage();
    expect(passage).toContain("{entity");
    expect(passage).toContain("value_field");
  });

  it("documents the client-side resolution semantics of the entity-backed shape", () => {
    const passage = optionsSourcePassage().toLowerCase();
    expect(passage).toContain("client");
  });
});
