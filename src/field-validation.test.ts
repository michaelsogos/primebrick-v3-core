import { describe, it, expect } from "vitest";
import { parseMapKeysDeclaration } from "./payload-map.js";
import {
  checkEntityFields,
  checkFieldValue,
  isDottedGlob,
  isDottedKey,
  isEmail,
  isIdentifier,
  isLang,
  isNoSpace,
  isSlug,
  isSnakeKey,
  isValidNatsSubject,
  isValidScheduleSpec,
  nextScheduleFire,
  scheduleEveryMs,
  scheduleSpecError,
  parseSequenceDirective,
  jobTriggerShapeIssues,
  jsonSchemaCheck,
  pathCompatible,
  payloadMapConformance,
  resolveSourceSchema,
  type FieldIssue,
} from "./field-validation.js";
import type { EntityMeta, MetaColumn } from "./entity-meta.js";
import { dec } from "./decimal.js";

const codes = (issues: FieldIssue[]) => issues.map((i) => i.code);
const has = (issues: FieldIssue[], path: string, code?: string) =>
  issues.some((i) => i.path === path && (code === undefined || i.code === code));

const col = (over: Partial<MetaColumn>): MetaColumn =>
  ({ key: "f", label_key: "k", type: "text", order: 0, ...over }) as MetaColumn;

const meta = (columns: MetaColumn[]): EntityMeta =>
  ({
    entity: "test_entity",
    translation_key: "test_entity",
    display_field: "uuid",
    columns,
    table: { entity: "test_entity", columns: [] },
  }) as unknown as EntityMeta;

// ---------------------------------------------------------------------------
// Format predicates
// ---------------------------------------------------------------------------

describe("format predicates", () => {
  it("email", () => {
    expect(isEmail("a@b.co")).toBe(true);
    expect(isEmail("not-a-mail")).toBe(false);
    expect(isEmail("a@b")).toBe(false);
  });
  it("nats_subject — wildcard-permitting (form/emit semantics)", () => {
    expect(isValidNatsSubject("jobs.due.user.abc")).toBe(true);
    expect(isValidNatsSubject("jobs.events.*")).toBe(true);
    expect(isValidNatsSubject("jobs.events.>")).toBe(true);
    expect(isValidNatsSubject("jobs.>.x")).toBe(false);
    expect(isValidNatsSubject("bad subject")).toBe(false);
    expect(isValidNatsSubject("a..b")).toBe(false);
    expect(isValidNatsSubject("a.b.c!")).toBe(false);
  });
  it("schedule_spec grammar", () => {
    expect(isValidScheduleSpec("@every 60s")).toBe(true); // floor boundary
    expect(isValidScheduleSpec("@every 5m")).toBe(true);
    expect(isValidScheduleSpec("@every 1d")).toBe(true);
    expect(isValidScheduleSpec("@every 30s")).toBe(false); // below the minute floor
    expect(isValidScheduleSpec("@every 1s")).toBe(false);
    expect(isValidScheduleSpec("@every 59s")).toBe(false);
    expect(isValidScheduleSpec("@every 90x")).toBe(false);
    expect(isValidScheduleSpec("@at 2026-12-01T09:00:00Z")).toBe(true);
    expect(isValidScheduleSpec("@at not-a-date")).toBe(false);
    expect(isValidScheduleSpec("@bogus 1h")).toBe(false);
    expect(isValidScheduleSpec("*/5 * * * *")).toBe(true);
    expect(isValidScheduleSpec("0 9 * * 1-5")).toBe(true);
    expect(isValidScheduleSpec("0 9 1 jan mon")).toBe(true);
    expect(isValidScheduleSpec("61 * * * *")).toBe(false);
    expect(isValidScheduleSpec("* * * *")).toBe(false);
    expect(isValidScheduleSpec("* * * * * *")).toBe(false);
    expect(isValidScheduleSpec("")).toBe(false);
  });
  it("scheduleSpecError — discriminated reason; scheduleEveryMs parses @every", () => {
    expect(scheduleSpecError("@every 59s")).toBe("below_min_interval");
    expect(scheduleSpecError("@every 1m")).toBeNull();
    expect(scheduleSpecError("@at 2027-01-01T00:00:00Z")).toBeNull();
    expect(scheduleSpecError("nonsense")).toBe("invalid");
    expect(scheduleSpecError(42)).toBe("invalid");
    expect(scheduleEveryMs("@every 90s")).toBe(90_000);
    expect(scheduleEveryMs("@every 2h")).toBe(7_200_000);
    expect(scheduleEveryMs("0 9 * * *")).toBeUndefined();
  });
  it("nextScheduleFire — @every anchored at since", () => {
    const since = new Date("2026-01-01T00:00:00Z");
    // 15s period, now = base + 37s → next boundary at base + 45s.
    const next = nextScheduleFire("@every 15s", { since, now: new Date("2026-01-01T00:00:37Z") });
    expect(next?.toISOString()).toBe("2026-01-01T00:00:45.000Z");
    // No anchor → period starts at now.
    expect(nextScheduleFire("@every 5m", { now: new Date("2026-01-01T00:00:37Z") })?.toISOString()).toBe(
      "2026-01-01T00:05:37.000Z",
    );
  });
  it("nextScheduleFire — @at future/past", () => {
    const now = new Date("2026-01-01T00:00:00Z");
    expect(nextScheduleFire("@at 2026-01-02T00:00:00Z", { now })?.toISOString()).toBe("2026-01-02T00:00:00.000Z");
    expect(nextScheduleFire("@at 2025-01-01T00:00:00Z", { now })).toBeNull();
  });
  it("nextScheduleFire — cron and invalid specs are not evaluated", () => {
    const now = new Date("2026-01-01T00:00:00Z");
    expect(nextScheduleFire("*/5 * * * *", { now })).toBeNull();
    expect(nextScheduleFire("not-a-spec", { now })).toBeNull();
  });
  it("identifier — edge alnum, internal . _ -", () => {
    expect(isIdentifier("micha-test-rule-1")).toBe(true);
    expect(isIdentifier("e2e-callable-dispatch")).toBe(true);
    expect(isIdentifier("a")).toBe(true);
    expect(isIdentifier("a.b_c-d")).toBe(true);
    expect(isIdentifier("-lead")).toBe(false);
    expect(isIdentifier("trail-")).toBe(false);
    expect(isIdentifier("has space")).toBe(false);
    expect(isIdentifier("UPPER")).toBe(false);
  });
  it("snake_key — letter-leading, lowercase/digits/underscore", () => {
    expect(isSnakeKey("favorite_pages")).toBe(true);
    expect(isSnakeKey("oidc_issuer_url")).toBe(true);
    expect(isSnakeKey("a")).toBe(true);
    expect(isSnakeKey("9lives")).toBe(false);
    expect(isSnakeKey("has-dash")).toBe(false);
    expect(isSnakeKey("Upper")).toBe(false);
  });
  it("dotted_key — snake segments joined by dots", () => {
    expect(isDottedKey("customer.read.all")).toBe(true);
    expect(isDottedKey("a")).toBe(true);
    expect(isDottedKey("a.b.c")).toBe(true);
    expect(isDottedKey("a..b")).toBe(false);
    expect(isDottedKey("a.*")).toBe(false);
    expect(isDottedKey("9.bad")).toBe(false);
  });
  it("dotted_glob — wildcard allowed as a whole segment", () => {
    expect(isDottedGlob("access.system.*")).toBe(true);
    expect(isDottedGlob("access.crm.*")).toBe(true);
    expect(isDottedGlob("customer.read.all")).toBe(true);
    expect(isDottedGlob("*")).toBe(true);
    expect(isDottedGlob("a*")).toBe(false);
    expect(isDottedGlob("*.x")).toBe(true);
    expect(isDottedGlob("a.*.b")).toBe(true);
    expect(isDottedGlob("a..b")).toBe(false);
  });
  it("slug — snake_key plus hyphen", () => {
    expect(isSlug("test-role")).toBe(true);
    expect(isSlug("administrators")).toBe(true);
    expect(isSlug("a-b_c")).toBe(true);
    expect(isSlug("9lives")).toBe(false);
    expect(isSlug("has space")).toBe(false);
  });
  it("no_space — non-whitespace only", () => {
    expect(isNoSpace("my-agent/1.0")).toBe(true);
    expect(isNoSpace("a b")).toBe(false);
    expect(isNoSpace("a\tb")).toBe(false);
  });
  it("lang — BCP-47 tags", () => {
    expect(isLang("it-IT")).toBe(true);
    expect(isLang("en")).toBe(true);
    expect(isLang("en-US")).toBe(true);
    expect(isLang("zh-Hans")).toBe(true);
    expect(isLang("es-419")).toBe(true);
    expect(isLang("pt-PT")).toBe(true);
    expect(isLang("not a lang")).toBe(false);
    expect(isLang("")).toBe(false);
    expect(isLang("it_IT")).toBe(false);
    expect(isLang("-en")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// jsonSchemaCheck — portable projection subset
// ---------------------------------------------------------------------------

describe("jsonSchemaCheck", () => {
  it("honors what z.toJSONSchema emits", () => {
    const schema = {
      type: "object",
      required: ["requestId", "to"],
      properties: {
        requestId: { type: "string", format: "uuid" },
        to: {
          type: "array",
          minItems: 1,
          maxItems: 50,
          items: { type: "string", format: "email" },
        },
        priority: { type: "integer", minimum: 0, maximum: 5 },
        kind: { enum: ["a", "b"] },
      },
      additionalProperties: false,
    };
    const ok = {
      requestId: "3f4b6b84-2c1d-4c8a-9a5f-9d2c1f7e8a9b",
      to: ["x@y.z"],
      priority: 3,
      kind: "a",
      extra: "stripped by zod — not a violation",
    };
    expect(jsonSchemaCheck(ok, schema)).toEqual([]);
    expect(has(jsonSchemaCheck({ to: ["x@y.z"] }, schema), "requestId", "required")).toBe(true);
    expect(has(jsonSchemaCheck({ ...ok, requestId: "nope" }, schema), "requestId", "invalid_string")).toBe(true);
    expect(has(jsonSchemaCheck({ ...ok, to: [] }, schema), "to", "too_small")).toBe(true);
    expect(has(jsonSchemaCheck({ ...ok, to: ["bad"] }, schema), "to[0]", "invalid_string")).toBe(true);
    expect(has(jsonSchemaCheck({ ...ok, priority: 7 }, schema), "priority", "too_big")).toBe(true);
    expect(has(jsonSchemaCheck({ ...ok, priority: 2.5 }, schema), "priority", "invalid_type")).toBe(true);
    expect(has(jsonSchemaCheck({ ...ok, kind: "z" }, schema), "kind", "not_in_vocab")).toBe(true);
  });
  it("type unions (zod nullable → ['string','null'])", () => {
    const s = { type: ["string", "null"] };
    expect(jsonSchemaCheck("x", s)).toEqual([]);
    expect(jsonSchemaCheck(null, s)).toEqual([]);
    expect(codes(jsonSchemaCheck(5, s))).toContain("invalid_type");
  });
  it('ext-json wire integers (bigint) satisfy number/integer schemas — the codec contract', () => {
    // The strict codec decodes integer literals as bigint — a wire 100
    // arrives as 100n. jsonSchemaCheck must treat it as the number it
    // represents (same codec-awareness as checkFieldValue's numeric gate):
    // type acceptance …
    expect(jsonSchemaCheck(100n, { type: 'number' })).toEqual([]);
    expect(jsonSchemaCheck(100n, { type: 'integer' })).toEqual([]);
    expect(codes(jsonSchemaCheck(100n, { type: 'string' }))).toContain('invalid_type');
    expect(codes(jsonSchemaCheck(100n, { type: 'boolean' }))).toContain('invalid_type');
    // … numeric constraints APPLY — never silently skipped on bigints …
    expect(codes(jsonSchemaCheck(7n, { type: 'integer', minimum: 0, maximum: 5 }))).toContain('too_big');
    expect(jsonSchemaCheck(3n, { type: 'integer', minimum: 0, maximum: 5 })).toEqual([]);
    expect(codes(jsonSchemaCheck(-1n, { type: 'integer', minimum: 0 }))).toContain('too_small');
    expect(codes(jsonSchemaCheck(5n, { type: 'integer', exclusiveMaximum: 5 }))).toContain('too_big');
    expect(codes(jsonSchemaCheck(5n, { type: 'integer', exclusiveMinimum: 5 }))).toContain('too_small');
    expect(codes(jsonSchemaCheck(2n, { type: 'number', multipleOf: 3 }))).toContain('schema_mismatch');
    expect(jsonSchemaCheck(6n, { type: 'number', multipleOf: 3 })).toEqual([]);
    // … and enum/const match numerically — a wire 2 IS the enum entry 2.
    expect(jsonSchemaCheck(2n, { enum: [1, 2, 3] })).toEqual([]);
    expect(codes(jsonSchemaCheck(4n, { enum: [1, 2, 3] }))).toContain('not_in_vocab');
    expect(jsonSchemaCheck(100n, { const: 100 })).toEqual([]);
    // fractional numbers keep their exact semantics — unchanged.
    expect(codes(jsonSchemaCheck(2.5, { type: 'integer' }))).toContain('invalid_type');
    expect(jsonSchemaCheck(2.5, { type: 'number' })).toEqual([]);
  });
  it("never fails on unverifiable/unknown keywords", () => {
    expect(jsonSchemaCheck("x", { type: "string", $comment: "hi", "x_anything": true })).toEqual([]);
    expect(jsonSchemaCheck("x", { type: "string", pattern: "([invalid" })).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// checkFieldValue / checkEntityFields
// ---------------------------------------------------------------------------

describe("checkFieldValue", () => {
  it("string bounds + pattern + format", () => {
    const c = col({ max_length: 5, min_length: 2, format: "email" });
    expect(checkFieldValue(c, "a@b.c")).toEqual([]);
    expect(has(checkFieldValue(c, "toolong@x.y"), "f", "too_big")).toBe(true);
    expect(has(checkFieldValue(c, "a"), "f", "too_small")).toBe(true);
    expect(has(checkFieldValue(c, "nope"), "f", "invalid_string")).toBe(true);
    expect(has(checkFieldValue(c, 5), "f", "invalid_type")).toBe(true);
  });
  it("schedule_spec — minute floor is its own issue key", () => {
    const c = col({ format: "schedule_spec" });
    expect(checkFieldValue(c, "@every 1m")).toEqual([]);
    expect(checkFieldValue(c, "0 9 * * *")).toEqual([]);
    const below = checkFieldValue(c, "@every 5s");
    expect(has(below, "f", "schema_mismatch")).toBe(true);
    expect(below[0]!.message).toBe("app.common.validation.schedule_spec_min_interval");
    // A malformed spec keeps the generic format key.
    const bad = checkFieldValue(c, "not a spec");
    expect(has(bad, "f", "invalid_string")).toBe(true);
    expect(bad[0]!.message).toBe("app.common.validation.schedule_spec");
  });
  it("numeric incl. bigint wire values", () => {
    const c = col({ format: "number", min: 0, max: 10 });
    expect(checkFieldValue(c, 5)).toEqual([]);
    expect(checkFieldValue(c, 5n as unknown as number)).toEqual([]);
    expect(has(checkFieldValue(c, -1), "f", "too_small")).toBe(true);
    expect(has(checkFieldValue(c, "5"), "f", "invalid_type")).toBe(true);
  });
  it("numeric unsigned — negatives rejected even without an explicit min", () => {
    const c = col({ format: "number", unsigned: true });
    expect(checkFieldValue(c, 5)).toEqual([]);
    expect(has(checkFieldValue(c, -1), "f", "too_small")).toBe(true);
    expect(has(checkFieldValue(c, -0.5), "f", "too_small")).toBe(true);
    // zero is admissible for unsigned
    expect(checkFieldValue(c, 0)).toEqual([]);
  });
  it("numeric decimal kind — canonical strings, Decimal instances, exact bounds", () => {
    const c = col({ format: "money", pg_type: "numeric", min: 0, max: 100 });
    // canonical string values accepted (the control emits strings)
    expect(checkFieldValue(c, "12.34" as unknown as number)).toEqual([]);
    // Decimal instances accepted
    expect(checkFieldValue(c, dec("12.34") as unknown as number)).toEqual([]);
    // wire-suffixed strings tolerated
    expect(checkFieldValue(c, "12.34d" as unknown as number)).toEqual([]);
    // exact comparison — a value just above the bound fails
    expect(has(checkFieldValue(c, "100.0000000000000001" as unknown as number), "f", "too_big")).toBe(true);
    // and a high-precision in-bounds value passes
    expect(checkFieldValue(c, "99.9999999999999999" as unknown as number)).toEqual([]);
    // unsigned decimal
    const u = col({ format: "money", unsigned: true });
    expect(has(checkFieldValue(u, "-0.01" as unknown as number), "f", "too_small")).toBe(true);
    // garbage stays invalid_type
    expect(has(checkFieldValue(c, "abc" as unknown as number), "f", "invalid_type")).toBe(true);
  });
  it("boolean", () => {
    const c = col({ type: "boolean" });
    expect(checkFieldValue(c, true)).toEqual([]);
    expect(has(checkFieldValue(c, "true"), "f", "invalid_type")).toBe(true);
  });
  it("json column honors authored json_schema (wire = parsed)", () => {
    const c = col({
      format: "json",
      pg_type: "jsonb",
      json_schema: { type: "object", required: ["a"], properties: { a: { type: "string" } } },
    });
    expect(checkFieldValue(c, { a: "x" })).toEqual([]);
    expect(checkFieldValue(c, {})).toHaveLength(1);
    expect(checkFieldValue(c, { a: 5 })).toHaveLength(1);
    // no authored schema → any JSON value passes
    expect(checkFieldValue(col({ format: "json" }), { anything: 1 })).toEqual([]);
  });
  it("badge vocabulary", () => {
    const c = col({ type: "badge", badge: { values: { a: { label_key: "x" } } } });
    expect(checkFieldValue(c, "a")).toEqual([]);
    expect(has(checkFieldValue(c, "z"), "f", "not_in_vocab")).toBe(true);
  });
});

describe("checkEntityFields", () => {
  const m = meta([
    col({ key: "name", nullable: false, max_length: 10 }),
    col({ key: "email", nullable: true, format: "email" }),
    col({ key: "uuid", nullable: false }),
  ]);
  it("create semantics — missing required fails", () => {
    const issues = checkEntityFields(m, { name: "x" });
    expect(has(issues, "uuid", "required")).toBe(true);
  });
  it("db_default columns are completion-capable — omission is not required", () => {
    const mm = meta([
      col({ key: "power_level", nullable: false, db_default: true }),
      col({ key: "name", nullable: false }),
    ]);
    const issues = checkEntityFields(mm, { name: "x" });
    expect(has(issues, "power_level", "required")).toBe(false);
    expect(has(issues, "name", "required")).toBe(false);
    expect(has(checkEntityFields(mm, {}), "power_level", "required")).toBe(false);
    expect(has(checkEntityFields(mm, {}), "name", "required")).toBe(true);
  });
  it("partial semantics — absent required skipped, present validated", () => {
    expect(checkEntityFields(m, { email: "bad" }, { partial: true })).toHaveLength(1);
    expect(checkEntityFields(m, {}, { partial: true })).toEqual([]);
  });
  it("required string '' counts as missing; unknown keys ignored", () => {
    expect(has(checkEntityFields(m, { name: "", uuid: "u" }), "name", "required")).toBe(true);
    expect(checkEntityFields(m, { name: "ok", uuid: "u", system_field: 1 })).toEqual([]);
  });
  it("managed columns (identity @Key) are never required on create", () => {
    const withKey = meta([
      col({ key: "name", nullable: false }),
      col({ key: "id", nullable: false, managed: true }),
    ]);
    // absent → exempt; present-empty still fails nullable (don't send it)
    expect(checkEntityFields(withKey, { name: "x" })).toEqual([]);
    expect(has(checkEntityFields(withKey, { name: "x", id: null }), "id", "required")).toBe(true);
  });
  it("immutable columns are writable on create, rejected on update", () => {
    const rel = meta([
      col({ key: "parent_uuid", nullable: false, immutable: true }),
      col({ key: "type_uuid", nullable: true }),
    ]);
    // create: required as usual
    expect(has(checkEntityFields(rel, {}), "parent_uuid", "required")).toBe(true);
    expect(checkEntityFields(rel, { parent_uuid: "p" })).toEqual([]);
    // update: presence is the violation — even a same-value resubmit
    expect(has(checkEntityFields(rel, { parent_uuid: "p" }, { partial: true }), "parent_uuid", "immutable")).toBe(true);
    expect(checkEntityFields(rel, { type_uuid: "t" }, { partial: true })).toEqual([]);
    expect(checkEntityFields(rel, {}, { partial: true })).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// `@IanaOf` pair atomicity + `@WriteOnce` freeze — the write-boundary rules
// (arch-ianaof-write-once-datetime-widget, task 9): the pair is ONE logical
// field enforced at the write boundary, never hand-authored per entity.
// ---------------------------------------------------------------------------

describe("checkEntityFields — @IanaOf pair atomicity", () => {
  const pair = meta([
    col({ key: "onboarding_at", nullable: true, type: "datetime", datetime_iana_toggle: { record_iana_field: "onboarding_time_zone" } }),
    col({ key: "onboarding_time_zone", nullable: true }),
    col({ key: "display_name", nullable: true }),
  ]);
  it("create carrying only ONE pair column is malformed — either direction", () => {
    expect(
      has(checkEntityFields(pair, { onboarding_at: "2026-03-15T09:30:00.000Z" }), "onboarding_time_zone", "incomplete_pair"),
    ).toBe(true);
    expect(
      has(checkEntityFields(pair, { onboarding_time_zone: "Europe/Rome" }), "onboarding_at", "incomplete_pair"),
    ).toBe(true);
  });
  it("update carrying only ONE pair column is malformed — presence-based, stateless", () => {
    expect(
      has(checkEntityFields(pair, { onboarding_at: "2026-03-15T09:30:00.000Z" }, { partial: true }), "onboarding_time_zone", "incomplete_pair"),
    ).toBe(true);
    expect(
      has(checkEntityFields(pair, { onboarding_time_zone: "Europe/Rome" }, { partial: true }), "onboarding_at", "incomplete_pair"),
    ).toBe(true);
  });
  it("both-columns and neither-column writes are legitimate — create and update", () => {
    const both = { onboarding_at: "2026-03-15T09:30:00.000Z", onboarding_time_zone: "Europe/Rome" };
    expect(checkEntityFields(pair, both)).toEqual([]);
    expect(checkEntityFields(pair, both, { partial: true })).toEqual([]);
    expect(checkEntityFields(pair, { display_name: "x" })).toEqual([]);
    expect(checkEntityFields(pair, { display_name: "x" }, { partial: true })).toEqual([]);
  });
  it("entities without a paired column never produce pair issues", () => {
    const plain = meta([col({ key: "name", nullable: true })]);
    expect(checkEntityFields(plain, { name: "x" })).toEqual([]);
  });
});

describe("checkEntityFields — @WriteOnce freeze", () => {
  const wo = meta([
    col({ key: "onboarding_at", nullable: true, write_once: true }),
    col({ key: "onboarding_time_zone", nullable: true, write_once: true }),
    col({ key: "display_name", nullable: true }),
  ]);
  const SET_ROW = { onboarding_at: "2026-03-15T09:30:00.000Z", onboarding_time_zone: "Europe/Rome" };
  const EMPTY_ROW = { onboarding_at: null, onboarding_time_zone: null };
  it("a write touching an already-set frozen column is rejected — absolute", () => {
    // same-value rewrite — the strictest case: even byte-identical is a write on frozen columns
    expect(
      has(checkEntityFields(wo, { onboarding_at: SET_ROW.onboarding_at }, { partial: true, existing: SET_ROW }), "onboarding_at", "write_once"),
    ).toBe(true);
    // different-value rewrite
    expect(
      has(checkEntityFields(wo, { onboarding_at: "2026-03-16T09:30:00.000Z" }, { partial: true, existing: SET_ROW }), "onboarding_at", "write_once"),
    ).toBe(true);
    // clearing (explicit null) is a write on the frozen column too
    expect(
      has(checkEntityFields(wo, { onboarding_time_zone: null }, { partial: true, existing: SET_ROW }), "onboarding_time_zone", "write_once"),
    ).toBe(true);
  });
  it("the first write on an empty column is legitimate — null/null is unset", () => {
    expect(
      checkEntityFields(wo, { onboarding_at: "2026-03-15T09:30:00.000Z" }, { partial: true, existing: EMPTY_ROW }),
    ).toEqual([]);
    // writing null to an unset column is a no-op, never a violation
    expect(
      checkEntityFields(wo, { onboarding_at: null }, { partial: true, existing: EMPTY_ROW }),
    ).toEqual([]);
  });
  it("the freeze is per-column, never per-row — other fields stay writable", () => {
    expect(
      checkEntityFields(wo, { display_name: "renamed" }, { partial: true, existing: SET_ROW }),
    ).toEqual([]);
  });
  it("without `existing` no freeze is evaluated — the caller owns row state", () => {
    expect(checkEntityFields(wo, { onboarding_at: "2026-03-15T09:30:00.000Z" }, { partial: true })).toEqual([]);
    // create never freezes — create IS the first write
    expect(checkEntityFields(wo, { onboarding_at: "2026-03-15T09:30:00.000Z" })).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// jobTriggerShapeIssues
// ---------------------------------------------------------------------------

describe("jobTriggerShapeIssues", () => {
  it("mutual-mandatory + originator-needs-source + run_as closed vocab", () => {
    expect(jobTriggerShapeIssues({ event_subject: "jobs.events.x", run_as: "originator" })).toEqual([]);
    expect(jobTriggerShapeIssues({ schedule_spec: "@every 1h", run_as: "author" })).toEqual([]);
    expect(codes(jobTriggerShapeIssues({ run_as: "system" }))).toContain("schema_mismatch");
    expect(
      has(jobTriggerShapeIssues({ schedule_spec: "@every 1h", run_as: "originator" }), "run_as"),
    ).toBe(true);
    // Closed vocab — any value outside originator|author|system is flagged.
    expect(has(jobTriggerShapeIssues({ event_subject: "x.y", run_as: "bogus" }), "run_as", "not_in_vocab")).toBe(true);
  });

  it("@at in the past is a dead one-shot — flagged on schedule_spec", () => {
    const now = new Date("2026-06-01T12:00:00Z");
    expect(
      has(jobTriggerShapeIssues({ schedule_spec: "@at 2026-01-01T09:00:00Z" }, now), "schedule_spec"),
    ).toBe(true);
    // future @at is fine; malformed @at is the grammar check's concern
    expect(
      jobTriggerShapeIssues({ schedule_spec: "@at 2026-12-01T09:00:00Z" }, now),
    ).toEqual([]);
    expect(
      has(jobTriggerShapeIssues({ schedule_spec: "@at not-a-date" }, now), "schedule_spec"),
    ).toBe(false);
    // recurring specs are never "past"
    expect(jobTriggerShapeIssues({ schedule_spec: "0 9 * * *" }, now)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// payloadMapConformance
// ---------------------------------------------------------------------------

describe("payloadMapConformance", () => {
  const schema = {
    type: "object",
    required: ["requestId", "templateCode", "to"],
    properties: {
      requestId: { type: "string", format: "uuid", x_inject: "uuid" },
      templateCode: { type: "string", minLength: 1 },
      to: { type: "array", minItems: 1, items: { type: "string", format: "email" } },
      languageIso: { type: "string", format: "lang" },
    },
  };
  it("required unmapped fails; inject/semantic-covered passes", () => {
    const issues = payloadMapConformance({}, schema);
    expect(has(issues, "payload_map.requestId")).toBe(false); // x_inject covers it
    expect(has(issues, "payload_map.templateCode", "required")).toBe(true);
    expect(has(issues, "payload_map.to", "required")).toBe(true);
    expect(has(issues, "payload_map.languageIso")).toBe(false); // optional
  });
  it("mapped required passes; const checked against prop schema", () => {
    const map = {
      templateCode: { kind: "path", path: "payload.tpl" },
      to: { kind: "const", value: 5 }, // const number into array<email> — wrapped [5], item type mismatch
      languageIso: { kind: "meta", meta: "actor_locale" },
    };
    const issues = payloadMapConformance(map as never, schema);
    expect(has(issues, "payload_map.to[0]", "invalid_type")).toBe(true);
    expect(has(issues, "payload_map.templateCode")).toBe(false);
  });
  it("list const items checked against items schema; fallback consts checked", () => {
    const map = {
      templateCode: { kind: "path", path: "p.t", fallback: [{ kind: "const", value: "" }] },
      to: {
        kind: "list",
        items: [
          { kind: "const", value: "a@b.c" },
          { kind: "const", value: "bad" },
          { kind: "path", path: "payload.addr" },
        ],
      },
    };
    const issues = payloadMapConformance(map as never, schema);
    expect(has(issues, "payload_map.to[1]", "invalid_string")).toBe(true);
    expect(has(issues, "payload_map.templateCode.fallback[0]", "too_small")).toBe(true);
  });
  it("kind picked, nothing filled — empty primary + no fallback is NOT a mapping", () => {
    const map = {
      templateCode: { kind: "const", value: "" },
      to: { kind: "list", items: [] },
      languageIso: { kind: "path", path: "" },
    };
    const issues = payloadMapConformance(map as never, schema);
    expect(has(issues, "payload_map.templateCode", "required")).toBe(true);
    expect(has(issues, "payload_map.to", "required")).toBe(true);
    expect(has(issues, "payload_map.languageIso", "required")).toBe(true);
  });
  it("empty primary WITH a fallback = honest 'skip to clause' — no required issue", () => {
    const map = {
      templateCode: { kind: "const", value: "", fallback: [{ kind: "const", value: "welcome" }] },
      to: { kind: "list", items: [], fallback: [{ kind: "meta", meta: "actor_email" }] },
    };
    const issues = payloadMapConformance(map as never, schema);
    expect(has(issues, "payload_map.templateCode", "required")).toBe(false);
    expect(has(issues, "payload_map.to", "required")).toBe(false);
  });
  it("0 / false are legitimate values, never 'empty'", () => {
    // broadcast [0] fails the email ITEM check — but never as "required".
    const issues = payloadMapConformance({ to: { kind: "const", value: 0 } } as never, schema);
    expect(has(issues, "payload_map.to", "required")).toBe(false);
    expect(has(issues, "payload_map.to[0]", "invalid_type")).toBe(true);
  });
  it("null/absent map = verbatim passthrough (required still reported)", () => {
    const issues = payloadMapConformance(null, schema);
    expect(issues.some((i) => i.code === "required")).toBe(true);
  });
  it("sourceSchema — kind:'path' resolved and screened for compatibility", () => {
    const source = {
      type: "object",
      properties: {
        customer: {
          type: "object",
          properties: {
            code: { type: "string" },
            email: { type: "string", format: "email" },
            preferred_locale: { type: "string", format: "lang" },
            tags: { type: "array", items: { type: "string" } },
          },
        },
        change: { type: "object", properties: { changed_fields: { type: "array" } } },
      },
    };
    const map = {
      templateCode: { kind: "path", path: "$.customer.code" },
      to: { kind: "list", items: [{ kind: "path", path: "$.customer.email" }] },
      languageIso: { kind: "path", path: "$.customer.preferred_locale" },
    };
    expect(payloadMapConformance(map as never, schema, source)).toEqual([]);
    // bogus path — not declared in the source schema
    const bad1 = { languageIso: { kind: "path", path: "$.bogus.field" } };
    expect(has(payloadMapConformance(bad1 as never, schema, source), "payload_map.languageIso", "schema_mismatch")).toBe(true);
    // incompatible path — array into a string target
    const bad2 = { languageIso: { kind: "path", path: "$.change.changed_fields" } };
    expect(has(payloadMapConformance(bad2 as never, schema, source), "payload_map.languageIso", "schema_mismatch")).toBe(true);
    // domain rule — a specialized source can't flow into a bare target
    const bad3 = { templateCode: { kind: "path", path: "$.customer.preferred_locale" } };
    expect(has(payloadMapConformance(bad3 as never, schema, source), "payload_map.templateCode", "schema_mismatch")).toBe(true);
  });
  it("meta entries are conformance-checked against the declared kind domain", () => {
    const ok = {
      to: { kind: "meta", meta: "creator_email" }, // email scalar → broadcast [creator]
      languageIso: { kind: "meta", meta: "actor_locale" },
      templateCode: { kind: "const", value: "welcome" },
    };
    expect(payloadMapConformance(ok as never, schema)).toEqual([]);
    const bad1 = { languageIso: { kind: "meta", meta: "fired_at" } }; // epoch int → lang field
    expect(has(payloadMapConformance(bad1 as never, schema), "payload_map.languageIso", "schema_mismatch")).toBe(true);
    const bad2 = { templateCode: { kind: "meta", meta: "actor_uuid" } }; // uuid domain → bare string
    expect(has(payloadMapConformance(bad2 as never, schema), "payload_map.templateCode", "schema_mismatch")).toBe(true);
    const bad3 = { templateCode: { kind: "meta", meta: "bogus_kind" } };
    expect(has(payloadMapConformance(bad3 as never, schema), "payload_map.templateCode", "schema_mismatch")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// pathCompatible — two-level screening (type → format/semantic/vocab)
// ---------------------------------------------------------------------------

describe("pathCompatible", () => {
  const tgt = (over: Record<string, unknown>) => ({ type: "string", ...over });
  it("level 1 — type", () => {
    expect(pathCompatible(tgt({}), { type: "string" })).toBe(true);
    expect(pathCompatible(tgt({}), { type: "array" })).toBe(false);
    expect(pathCompatible(tgt({}), { type: "object" })).toBe(false);
    expect(pathCompatible({ type: "number" }, { type: "integer" })).toBe(true);
    expect(pathCompatible({ type: "integer" }, { type: "number" })).toBe(false);
    expect(pathCompatible({ type: "boolean" }, { type: "string" })).toBe(false);
    // nullable unions compare on the base type
    expect(pathCompatible(tgt({}), { type: ["string", "null"] })).toBe(true);
    // arrays — items compared when both declare them
    expect(
      pathCompatible(
        { type: "array", items: { type: "string" } },
        { type: "array", items: { type: "integer" } },
      ),
    ).toBe(false);
  });
  it("level 2 — format must be provable on the source side", () => {
    expect(pathCompatible(tgt({ format: "lang" }), { type: "string", format: "lang" })).toBe(true);
    expect(pathCompatible(tgt({ format: "lang" }), { type: "string" })).toBe(false);
    expect(pathCompatible(tgt({ format: "email" }), { type: "string", format: "email" })).toBe(true);
    expect(pathCompatible(tgt({ format: "email" }), { type: "string" })).toBe(false);
    // domain rule — a format is a DISTINCT domain, not a subset of
    // string: a specialized source never flows into a bare target
    expect(pathCompatible(tgt({}), { type: "string", format: "email" })).toBe(false);
    expect(pathCompatible(tgt({}), { type: "string", format: "date-time" })).toBe(false);
    // bare sources still pair with bare targets
    expect(pathCompatible(tgt({}), { type: "string" })).toBe(true);
    expect(pathCompatible(tgt({}), { type: "string", enum: ["a", "b"] })).toBe(true);
  });
  it("level 0 — an empty target schema is the open domain (z.unknown record values)", () => {
    // `z.record`'s `z.unknown()` values project `{}` for every key — no
    // type/format/vocabulary claim → every source shape is trivially
    // deliverable. Distinct from `type:"string"` without format (a real
    // bare-text domain that keeps rejecting specialized sources — above).
    // Verified live: `meta:actor_email` → `emailsender.send.variables.*`
    // was rejected at trigger write before this level existed.
    expect(pathCompatible({}, { type: "string", format: "email" })).toBe(true);
    expect(pathCompatible({}, { type: "integer" })).toBe(true);
    expect(pathCompatible({}, { type: "string", format: "uuid", x_semantic: "actor.uuid" })).toBe(true);
    expect(pathCompatible({}, { type: "string", format: "date-time" })).toBe(true);
  });
  it("array broadcast — array<T> accepts array<U> or scalar U compatible with T", () => {
    const arrEmail = { type: "array", items: { type: "string", format: "email" } };
    expect(pathCompatible(arrEmail, { type: "string", format: "email" })).toBe(true); // scalar broadcast
    expect(pathCompatible(arrEmail, { type: "array", items: { type: "string", format: "email" } })).toBe(true);
    expect(pathCompatible(arrEmail, { type: "string" })).toBe(false); // bare string isn't an email
    expect(pathCompatible(arrEmail, { type: "array", items: { type: "string" } })).toBe(false);
    expect(pathCompatible(arrEmail, { type: "string", format: "date-time" })).toBe(false);
    // generic array<string> target: scalar strings AND string arrays
    const arrStr = { type: "array", items: { type: "string" } };
    expect(pathCompatible(arrStr, { type: "string" })).toBe(true);
    expect(pathCompatible(arrStr, { type: "array", items: { type: "string" } })).toBe(true);
    expect(pathCompatible(arrStr, { type: "string", format: "email" })).toBe(false); // email domain ≠ bare
  });
  it("level 2 — x_semantic: declared mismatch rejects, generic source defers to domain", () => {
    const audit = tgt({ x_semantic: "actor.uuid" });
    expect(pathCompatible(audit, { type: "string", format: "uuid", x_semantic: "actor.uuid" })).toBe(true);
    // Both sides declare DIFFERENT slots → proven wrong.
    expect(pathCompatible(audit, { type: "string", format: "uuid", x_semantic: "entity.uuid" })).toBe(false);
    // Generic uuid source (no slot) → unproven but domain-compatible —
    // the seeder's `$.{entity}.uuid` IS the entity uuid, proven by the
    // emit declaration the leaf schema can't carry.
    expect(pathCompatible(audit, { type: "string", format: "uuid" })).toBe(true);
    // …but a wrong DOMAIN still rejects — a plain string can't be the actor.
    expect(pathCompatible(audit, { type: "string" })).toBe(false);
    // The real seeded pair: entityUuid target ← `$.customer.uuid` leaf.
    expect(
      pathCompatible(tgt({ x_semantic: "entity.uuid" }), { type: "string", format: "uuid" }),
    ).toBe(true);
    // actor.uuid source satisfies a plain uuid target
    expect(
      pathCompatible(tgt({ format: "uuid" }), { type: "string", x_semantic: "actor.uuid" }),
    ).toBe(true);
  });
  it("level 2 — enum needs provable membership", () => {
    const t = tgt({ enum: ["a", "b", "c"] });
    expect(pathCompatible(t, { type: "string", enum: ["a", "b"] })).toBe(true);
    expect(pathCompatible(t, { type: "string", enum: ["a", "z"] })).toBe(false);
    expect(pathCompatible(t, { type: "string", const: "a" })).toBe(true);
    expect(pathCompatible(t, { type: "string" })).toBe(false);
  });
  it("resolveSourceSchema walks properties and items", () => {
    const root = {
      type: "object",
      properties: {
        customer: {
          type: "object",
          properties: {
            email: { type: "string" },
            tags: { type: "array", items: { type: "string", format: "email" } },
          },
        },
      },
    };
    expect(resolveSourceSchema(root, "$.customer.email")).toEqual({ type: "string" });
    expect(resolveSourceSchema(root, "$.customer.tags[0]")).toEqual({ type: "string", format: "email" });
    expect(resolveSourceSchema(root, "$.bogus")).toBeUndefined();
    expect(resolveSourceSchema(root, "$")).toBeUndefined();
  });
});

describe("parseMapKeysDeclaration", () => {
  it("shorthand type names are required by default", () => {
    const decls = parseMapKeysDeclaration({ otp_code: "string", tries: "integer" });
    expect(decls).toEqual({
      otp_code: { schema: { type: "string" }, required: true },
      tries: { schema: { type: "integer" }, required: true },
    });
  });

  it("longhand schemas keep their shape; explicit optional/nullable opt out", () => {
    const decls = parseMapKeysDeclaration({
      code: { type: "string", minLength: 6 },
      nickname: { type: "string", optional: true },
      note: { type: "string", required: false },
      maybe: { type: ["string", "null"] },
      flag: { type: "boolean", nullable: true },
      hint: { type: "string", description: "shown as help" },
    });
    expect(decls.code).toEqual({ schema: { type: "string", minLength: 6 }, required: true });
    expect(decls.nickname?.required).toBe(false);
    expect(decls.note?.required).toBe(false);
    expect(decls.maybe?.required).toBe(false);
    expect(decls.flag?.required).toBe(false);
    expect(decls.hint).toEqual({
      schema: { type: "string" },
      required: true,
      description: "shown as help",
    });
  });

  it("non-object input parses to no keys", () => {
    expect(parseMapKeysDeclaration(undefined)).toEqual({});
    expect(parseMapKeysDeclaration(null)).toEqual({});
    expect(parseMapKeysDeclaration("otp")).toEqual({});
    expect(parseMapKeysDeclaration(["a"])).toEqual({});
    expect(parseMapKeysDeclaration({})).toEqual({});
  });
});

// ---------------------------------------------------------------------------
// sequence directives — format:"sequence" columns take ONLY the directive
// shape; literals are never writable values.
// ---------------------------------------------------------------------------

describe("sequence directives", () => {
  const SEQ_UUID = "11111111-2222-4333-8444-555555555555";
  const seqCol = () =>
    col({ key: "code", nullable: false, max_length: 20, format: "sequence", seq: { uuid: SEQ_UUID, name: "test_docs.code" } });

  it("parseSequenceDirective — the three accepted forms", () => {
    expect(parseSequenceDirective({ seq: SEQ_UUID })).toEqual({ seq: SEQ_UUID });
    expect(parseSequenceDirective({ seq: { uuid: SEQ_UUID } })).toEqual({ seq: { uuid: SEQ_UUID } });
    expect(parseSequenceDirective({ seq: { pattern: "D-{seq:4}", step: 1n, start: 5n } }))
      .toEqual({ seq: { pattern: "D-{seq:4}", step: 1n, start: 5n, tz: undefined } });
  });

  it("parseSequenceDirective — sez/at context on every object form", () => {
    expect(parseSequenceDirective({ seq: { uuid: SEQ_UUID, sez: "A", at: "2026-12-01" } }))
      .toEqual({ seq: { uuid: SEQ_UUID, sez: "A", at: "2026-12-01" } });
    expect(parseSequenceDirective({ seq: { uuid: SEQ_UUID, sez2: "X" } }))
      .toEqual({ seq: { uuid: SEQ_UUID, sez2: "X" } });
    expect(parseSequenceDirective({ seq: { pattern: "INV-{sez}-{seq:4}", step: 1n, start: 1n, sez: "A" } }))
      .toEqual({ seq: { pattern: "INV-{sez}-{seq:4}", step: 1n, start: 1n, tz: undefined, sez: "A" } });
  });

  it("parseSequenceDirective — at (business date) is legal on the expr form, as documented", () => {
    // the parse gate documents «allocation context allowed on every object
    // form» — a backdated on-the-fly sequence is how retroactive invoices
    // number themselves; the date must survive the gate verbatim
    expect(parseSequenceDirective({ seq: { pattern: "FAT-{yyyy}-{seq:4}", step: 1n, start: 1n, at: "2024-06-15T10:00:00.000Z" } }))
      .toEqual({ seq: { pattern: "FAT-{yyyy}-{seq:4}", step: 1n, start: 1n, tz: undefined, at: "2024-06-15T10:00:00.000Z" } });
    // at + sez slots together: the partition validation sees ONLY the slots,
    // never the date — a pattern with {sez} still enforces slot presence
    expect(parseSequenceDirective({ seq: { pattern: "INV-{sez}-{seq:4}", step: 1n, start: 1n, sez: "NORD", at: "2024-06-15" } }))
      .toEqual({ seq: { pattern: "INV-{sez}-{seq:4}", step: 1n, start: 1n, tz: undefined, sez: "NORD", at: "2024-06-15" } });
    // and the slot validation still bites when a required slot is missing,
    // at or no at
    expect(parseSequenceDirective({ seq: { pattern: "INV-{sez}-{seq:4}", step: 1n, start: 1n, at: "2024-06-15" } })).toBeNull();
  });

  it("parseSequenceDirective — sez slots must match the expr pattern", () => {
    // {sez} slot required but missing → invalid
    expect(parseSequenceDirective({ seq: { pattern: "INV-{sez}-{seq:4}", step: 1n, start: 1n } })).toBeNull();
    // surplus slot the pattern doesn't use → invalid
    expect(parseSequenceDirective({ seq: { pattern: "D-{seq:4}", step: 1n, start: 1n, sez: "A" } })).toBeNull();
    // bad sez value charset / at not a date → invalid
    expect(parseSequenceDirective({ seq: { pattern: "INV-{sez}-{seq:4}", step: 1n, start: 1n, sez: "A B!" } })).toBeNull();
    expect(parseSequenceDirective({ seq: { uuid: SEQ_UUID, at: "not-a-date" } })).toBeNull();
  });

  it("parseSequenceDirective — literals and malformed shapes rejected", () => {
    expect(parseSequenceDirective("DOC-00001")).toBeNull();
    expect(parseSequenceDirective({ seq: "not-a-uuid" })).toBeNull();
    // the code/name form is gone — uuid is the ONLY sequence identity
    expect(parseSequenceDirective({ seq: { code: "docs.code" } })).toBeNull();
    expect(parseSequenceDirective({ seq: { code: "" } })).toBeNull();
    expect(parseSequenceDirective({ seq: { name: "docs.code" } })).toBeNull();
    expect(parseSequenceDirective({ seq: { uuid: SEQ_UUID, code: "x" } })).toBeNull();
    expect(parseSequenceDirective({ seq: { pattern: "P-{seq:2}", step: 0n, start: 1n } })).toBeNull();
    expect(parseSequenceDirective({ seq: { pattern: "P-{seq:2}", step: 1, start: 1n } })).toBeNull(); // number, not bigint
    expect(parseSequenceDirective({ seq: { pattern: "P-{{bad}}", step: 1n, start: 1n } })).toBeNull();
    expect(parseSequenceDirective({ seq: { pattern: "P-{seq:2}", step: 1n, start: 1n, tz: "Bogus/Zone" } })).toBeNull();
    expect(parseSequenceDirective({ seq: { uuid: SEQ_UUID }, other: 1 })).toBeNull();
  });

  it("checkFieldValue — directive accepted; literal is schema_mismatch", () => {
    expect(checkFieldValue(seqCol(), { seq: { uuid: SEQ_UUID } })).toEqual([]);
    expect(checkFieldValue(seqCol(), { seq: { pattern: "C-{seq:5}", step: 1n, start: 1n } })).toEqual([]);
    const literal = checkFieldValue(seqCol(), "DOC-00001");
    expect(has(literal, "code", "schema_mismatch")).toBe(true);
    expect(literal[0]!.message).toBe("app.common.validation.sequence_directive");
  });

  it("checkFieldValue — expr directive rendering over max_length → too_big", () => {
    const tooLong = checkFieldValue(seqCol(), {
      seq: { pattern: "INVOICE-2024-IT-{seq:8}", step: 1n, start: 1n },
    });
    expect(has(tooLong, "code", "too_big")).toBe(true);
    // A 20-char render fits exactly.
    expect(checkFieldValue(seqCol(), { seq: { pattern: "ABCDEFGHIJ-{seq:9}", step: 1n, start: 1n } })).toEqual([]);
  });

  it("checkEntityFields — seq-bound absent on create is NOT required", () => {
    const m = meta([col({ key: "name", nullable: false }), seqCol()]);
    // code absent → default-seq allocation, no violation; name still required.
    const issues = checkEntityFields(m, {});
    expect(has(issues, "code", "required")).toBe(false);
    expect(has(issues, "name", "required")).toBe(true);
    // present directive validated; literal rejected.
    expect(checkEntityFields(m, { name: "x", code: { seq: { uuid: SEQ_UUID } } })).toEqual([]);
    expect(has(checkEntityFields(m, { name: "x", code: "LIT" }), "code", "schema_mismatch")).toBe(true);
    // update: directive allowed (code is updatable), absent untouched.
    expect(checkEntityFields(m, { code: { seq: SEQ_UUID } }, { partial: true })).toEqual([]);
    expect(checkEntityFields(m, {}, { partial: true })).toEqual([]);
  });
});
