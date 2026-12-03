/**
 * The reason-graph evaluation engine — the ONE pure contract shared by the
 * FE merged-dialog decision and the BE/US write-path enforcement (the double
 * enforcer). A `@ReasonOf` binding auto-derives a graph dict entity whose
 * ROWS ARE the graph: the engine never builds a graph object — it evaluates
 * the rows directly in `sort` order (sort IS the precedence), short-circuits
 * at the first active row whose condition matches the destination record,
 * and always terminates in a defined default (switch-inspired: a null
 * condition is the user-configurable catch-all; no match at all is the
 * implicit null default, so a freshly deployed empty graph breaks nothing).
 *
 * Environment-neutral, no I/O: callers pass the rows and the destination
 * record; the vocabulary rows are passed in as active uuid lists so the
 * engine stays pure and identical on both sides of the wire.
 */

import type { FilterOperator } from "./list.js";

/** One condition leaf on a graph row — field + operator (+ value unless a null test). */
export interface ReasonCondition {
  field: string;
  op: FilterOperator;
  value?: unknown;
}

/**
 * The polymorphic value of a graph row — what happens when the row matches:
 * - `none`   — no reason is asked nor written (the null path)
 * - `fixed`  — the reason is written point-blank, no dialog
 * - `subset` — the dialog offers exactly these vocabulary rows (intersected
 *              with the active ones at evaluation time)
 * - `all`    — the dialog offers the whole ACTIVE vocabulary dynamically:
 *              rows added later enter automatically, soft-deleted rows exit
 *              automatically — never a materialized array, never an update
 */
export type ReasonValue =
  | { kind: "none" }
  | { kind: "fixed"; reason: string }
  | { kind: "subset"; reasons: string[] }
  | { kind: "all" };

/** The engine-facing shape of a graph row — a superset of the dict-row wire shape. */
export interface ReasonGraphRow {
  uuid: string;
  sort: number;
  /** Null condition = the catch-all default case; at most one per graph. */
  condition: ReasonCondition | null;
  value: ReasonValue;
  deleted_at?: string | null;
}

/** The verdict — what the write path must do about the reason. */
export type ReasonVerdict =
  | { kind: "none" }
  | { kind: "fixed"; reason: string }
  | { kind: "ask"; options: string[] };

const isNullish = (v: unknown): v is null | undefined => v === null || v === undefined;

/**
 * The per-operator predicate. SQL-honest null semantics: a nullish field
 * value only matches the null-test operators — every comparison against
 * null is unknown, hence false. `IS NULL`/`IS NOT NULL` take no value.
 */
export function evaluateCondition(cond: ReasonCondition, record: Record<string, unknown>): boolean {
  const v = record[cond.field];
  switch (cond.op) {
    case "IS NULL":
      return isNullish(v);
    case "IS NOT NULL":
      return !isNullish(v);
  }
  if (isNullish(v)) return false;
  const cv = cond.value;
  switch (cond.op) {
    case "=":
      return v === cv;
    case "!=":
      return v !== cv;
    case ">":
      return typeof v === "number" && typeof cv === "number" ? v > cv : String(v) > String(cv);
    case "<":
      return typeof v === "number" && typeof cv === "number" ? v < cv : String(v) < String(cv);
    case ">=":
      return typeof v === "number" && typeof cv === "number" ? v >= cv : String(v) >= String(cv);
    case "<=":
      return typeof v === "number" && typeof cv === "number" ? v <= cv : String(v) <= String(cv);
    case "contains":
      return String(v).includes(String(cv));
    case "startsWith":
      return String(v).startsWith(String(cv));
    case "endsWith":
      return String(v).endsWith(String(cv));
    case "BETWEEN": {
      const range = cv as { start: unknown; end: unknown } | null | undefined;
      if (!range) return false;
      const num = typeof v === "number" && typeof range.start === "number" && typeof range.end === "number";
      return num
        ? (v as number) >= (range.start as number) && (v as number) <= (range.end as number)
        : String(v) >= String(range.start) && String(v) <= String(range.end);
    }
    default:
      return false;
  }
}

/**
 * First-match row selection: active rows only (soft-deleted rows are inert —
 * they never protect nor match), walked in `sort` order, short-circuit at
 * the first whose condition matches — a null condition matches everything
 * (the catch-all). Returns null when nothing matches (the implicit default).
 */
export function matchReasonGraphRow(
  rows: readonly ReasonGraphRow[],
  record: Record<string, unknown>,
): ReasonGraphRow | null {
  const active = rows
    .filter((r) => isNullish(r.deleted_at))
    .slice()
    .sort((a, b) => a.sort - b.sort);
  for (const row of active) {
    if (row.condition === null || evaluateCondition(row.condition, record)) return row;
  }
  return null;
}

/**
 * The verdict for a matched row given the ACTIVE vocabulary uuids.
 * Anti-deadlock fallback: an ask whose effective option set is empty
 * degrades to `none` — unreachable through validated writes (orphan
 * protection keeps every wired path fed), but a path restored after its
 * reasons were deleted can land here, and the protected operation must
 * never deadlock because of it.
 */
export function resolveReasonVerdict(
  matched: ReasonGraphRow | null,
  activeReasonUuids: readonly string[],
): ReasonVerdict {
  if (!matched) return { kind: "none" };
  const value = matched.value;
  switch (value.kind) {
    case "none":
      return { kind: "none" };
    case "fixed":
      return { kind: "fixed", reason: value.reason };
    case "subset": {
      const options = value.reasons.filter((uuid) => activeReasonUuids.includes(uuid));
      return options.length > 0 ? { kind: "ask", options } : { kind: "none" };
    }
    case "all": {
      const options = [...activeReasonUuids];
      return options.length > 0 ? { kind: "ask", options } : { kind: "none" };
    }
  }
}
