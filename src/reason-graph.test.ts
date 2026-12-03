import { describe, expect, it } from "vitest";
import {
  evaluateCondition,
  matchReasonGraphRow,
  resolveReasonVerdict,
  type ReasonGraphRow,
} from "./reason-graph.js";

/**
 * The reason-graph evaluation engine — the ONE pure contract shared by the
 * FE dialog decision and the BE/US zod enforcement (the double enforcer):
 * "which reasons apply to the destination value of the watched field,
 * evaluating the graph rows one by one, short-circuit at first match".
 */

describe("evaluateCondition — the per-operator predicate", () => {
  const rec = (over: Record<string, unknown> = {}) => ({
    deleted_at: null,
    status: "ACTIVE",
    display_name: "Mario Rossi",
    score: 42,
    ...over,
  });

  it("IS NULL / IS NOT NULL — the null-test operators the first use case is built on", () => {
    expect(evaluateCondition({ field: "deleted_at", op: "IS NULL" }, rec())).toBe(true);
    expect(evaluateCondition({ field: "deleted_at", op: "IS NOT NULL" }, rec())).toBe(false);
    expect(
      evaluateCondition({ field: "deleted_at", op: "IS NOT NULL" }, rec({ deleted_at: "2026-01-01T00:00:00Z" })),
    ).toBe(true);
    // Undefined is null-ish the same way — absent keys are null states.
    expect(evaluateCondition({ field: "never_present", op: "IS NULL" }, rec())).toBe(true);
  });

  it("equality operators — strict value comparison", () => {
    expect(evaluateCondition({ field: "status", op: "=", value: "ACTIVE" }, rec())).toBe(true);
    expect(evaluateCondition({ field: "status", op: "=", value: "CLOSED" }, rec())).toBe(false);
    expect(evaluateCondition({ field: "status", op: "!=", value: "CLOSED" }, rec())).toBe(true);
  });

  it("ordering operators — numeric and date-shaped values", () => {
    expect(evaluateCondition({ field: "score", op: ">", value: 40 }, rec())).toBe(true);
    expect(evaluateCondition({ field: "score", op: "<", value: 40 }, rec())).toBe(false);
    expect(evaluateCondition({ field: "score", op: ">=", value: 42 }, rec())).toBe(true);
    expect(evaluateCondition({ field: "score", op: "<=", value: 42 }, rec())).toBe(true);
  });

  it("textual operators — contains/startsWith/endsWith", () => {
    expect(evaluateCondition({ field: "display_name", op: "contains", value: "Rossi" }, rec())).toBe(true);
    expect(evaluateCondition({ field: "display_name", op: "startsWith", value: "Mario" }, rec())).toBe(true);
    expect(evaluateCondition({ field: "display_name", op: "endsWith", value: "Rossi" }, rec())).toBe(true);
    expect(evaluateCondition({ field: "display_name", op: "contains", value: "Bianchi" }, rec())).toBe(false);
  });

  it("BETWEEN — inclusive range on {start,end}", () => {
    expect(
      evaluateCondition({ field: "score", op: "BETWEEN", value: { start: 40, end: 42 } }, rec()),
    ).toBe(true);
    expect(
      evaluateCondition({ field: "score", op: "BETWEEN", value: { start: 43, end: 50 } }, rec()),
    ).toBe(false);
  });

  it("SQL-honest null semantics — a nullish field only matches null-test operators", () => {
    expect(evaluateCondition({ field: "deleted_at", op: "=", value: null }, rec())).toBe(false);
    expect(evaluateCondition({ field: "deleted_at", op: "!=", value: "x" }, rec())).toBe(false);
    expect(evaluateCondition({ field: "deleted_at", op: "contains", value: "x" }, rec())).toBe(false);
  });
});

describe("matchReasonGraphRow — ordering, short-circuit, catch-all, dead rows", () => {
  const row = (over: Partial<ReasonGraphRow>): ReasonGraphRow => ({
    uuid: "r",
    sort: 10,
    condition: null,
    value: { kind: "none" },
    ...over,
  });

  it("first active row in sort order whose condition matches wins", () => {
    const rows = [
      row({ uuid: "second", sort: 20, condition: { field: "status", op: "=", value: "ACTIVE" } }),
      row({ uuid: "first", sort: 10, condition: { field: "status", op: "=", value: "ACTIVE" } }),
    ];
    expect(matchReasonGraphRow(rows, { status: "ACTIVE" })?.uuid).toBe("first");
  });

  it("non-matching rows are skipped — evaluation falls through to the next", () => {
    const rows = [
      row({ uuid: "skip", sort: 10, condition: { field: "status", op: "=", value: "CLOSED" } }),
      row({ uuid: "hit", sort: 20, condition: { field: "status", op: "=", value: "ACTIVE" } }),
    ];
    expect(matchReasonGraphRow(rows, { status: "ACTIVE" })?.uuid).toBe("hit");
  });

  it("the null condition is the catch-all — the user-configurable default case", () => {
    const rows = [
      row({ uuid: "never", sort: 10, condition: { field: "status", op: "=", value: "CLOSED" } }),
      row({ uuid: "default", sort: 99, condition: null }),
    ];
    expect(matchReasonGraphRow(rows, { status: "ACTIVE" })?.uuid).toBe("default");
  });

  it("soft-deleted rows are inert — never evaluated", () => {
    const rows = [
      row({ uuid: "dead", sort: 10, condition: { field: "status", op: "=", value: "ACTIVE" }, deleted_at: "2026-01-01" }),
      row({ uuid: "alive", sort: 20, condition: null }),
    ];
    expect(matchReasonGraphRow(rows, { status: "ACTIVE" })?.uuid).toBe("alive");
  });

  it("no match and no catch-all → null — the implicit null default", () => {
    const rows = [row({ uuid: "never", sort: 10, condition: { field: "status", op: "=", value: "CLOSED" } })];
    expect(matchReasonGraphRow(rows, { status: "ACTIVE" })).toBeNull();
    expect(matchReasonGraphRow([], { status: "ACTIVE" })).toBeNull();
  });
});

describe("resolveReasonVerdict — the matched row plus the active vocabulary", () => {
  const row = (value: ReasonGraphRow["value"]): ReasonGraphRow => ({
    uuid: "r",
    sort: 10,
    condition: null,
    value,
  });
  const ACTIVE = ["a1", "a2", "a3"] as const;

  it("no matched row → none (the implicit default case)", () => {
    expect(resolveReasonVerdict(null, ACTIVE)).toEqual({ kind: "none" });
  });

  it("none stays none — the explicit null path", () => {
    expect(resolveReasonVerdict(row({ kind: "none" }), ACTIVE)).toEqual({ kind: "none" });
  });

  it("fixed — the reason is set point-blank, no dialog", () => {
    expect(resolveReasonVerdict(row({ kind: "fixed", reason: "a1" }), ACTIVE)).toEqual({
      kind: "fixed",
      reason: "a1",
    });
  });

  it("subset — options are the intersection with the ACTIVE rows only", () => {
    expect(
      resolveReasonVerdict(row({ kind: "subset", reasons: ["a1", "dead", "a3"] }), ACTIVE),
    ).toEqual({ kind: "ask", options: ["a1", "a3"] });
  });

  it("all — the dynamic whole vocabulary, every active row", () => {
    expect(resolveReasonVerdict(row({ kind: "all" }), ACTIVE)).toEqual({
      kind: "ask",
      options: ["a1", "a2", "a3"],
    });
  });

  it("an empty effective set degrades to none — the anti-deadlock fallback", () => {
    expect(resolveReasonVerdict(row({ kind: "subset", reasons: ["dead"] }), ACTIVE)).toEqual({
      kind: "none",
    });
    expect(resolveReasonVerdict(row({ kind: "all" }), [])).toEqual({ kind: "none" });
  });
});
