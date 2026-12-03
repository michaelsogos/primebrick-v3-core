import { describe, expect, it } from "vitest";
import type { MetaColumn } from "./entity-meta.js";
import type { FilterOperator } from "./list.js";
import {
  sanitizeVisibleKeys,
  FILTER_OPERATOR_ICON,
  FILTER_OPERATOR_KEY,
  defaultVisibleColumnKeys,
  deriveVisibleKeyPrefs,
  getOperatorsForColumnType,
  getOperatorsForColumn,
  isColumnFilterable,
  isColumnSearchable,
  isColumnSortable,
  isColumnVisible,
  migrateVisibleKeyPrefs,
  orderedColumns,
  resolveVisibleKeyPrefs,
  searchableTextColumns,
} from "./columns.js";

const col = (over: Partial<MetaColumn> = {}): MetaColumn => ({
  key: "k",
  label_key: "l",
  type: "text",
  order: 0,
  ...over,
});

describe("column-flag predicates", () => {
  it("treats absent flags as enabled (opt-out contract)", () => {
    const c = col();
    expect(isColumnVisible(c)).toBe(true);
    expect(isColumnSortable(c)).toBe(true);
    expect(isColumnFilterable(c)).toBe(true);
    expect(isColumnSearchable(c)).toBe(true);
  });

  it("honours explicit false", () => {
    const c = col({ default_visible: false, sortable: false, filterable: false, searchable: false });
    expect(isColumnVisible(c)).toBe(false);
    expect(isColumnSortable(c)).toBe(false);
    expect(isColumnFilterable(c)).toBe(false);
    expect(isColumnSearchable(c)).toBe(false);
  });

  it("hideable === false pins the column visible even when default_visible is false", () => {
    expect(isColumnVisible(col({ hideable: false }))).toBe(true);
    expect(isColumnVisible(col({ hideable: false, default_visible: false }))).toBe(true);
    expect(isColumnVisible(col({ hideable: true, default_visible: false }))).toBe(false);
  });

  it("accepts structural flag subsets (Pick<MetaColumn>) without a full column", () => {
    expect(isColumnSortable({})).toBe(true);
    expect(isColumnSortable({ sortable: false })).toBe(false);
    expect(isColumnFilterable({ filterable: true })).toBe(true);
    expect(isColumnSearchable({ searchable: false })).toBe(false);
  });

  it("defaultVisibleColumnKeys is the predicate applied to a column list", () => {
    const keys = defaultVisibleColumnKeys([
      col({ key: "a" }),
      col({ key: "b", default_visible: false }),
      col({ key: "c", hideable: false, default_visible: false }),
    ]);
    expect(keys).toEqual(["a", "c"]);
  });

  it("sanitizeVisibleKeys re-injects hideable === false keys a stored set dropped", () => {
    // The stored list predates the pin — the declaration must win, and the
    // picker's disabled toggle can never re-enable it otherwise (deadlock).
    const cols = [
      col({ key: "pinned", hideable: false, sticky: true }),
      col({ key: "uuid", sticky: true, default_visible: false }),
      col({ key: "name" }),
    ];
    expect(sanitizeVisibleKeys(["name"], cols)).toEqual(["name", "pinned"]);
    // uuid is sticky-but-hideable — hidden-by-default stays user-controlled.
    expect(sanitizeVisibleKeys(["name"], cols)).not.toContain("uuid");
  });

  it("sanitizeVisibleKeys: all-invalid stored keys still fall back to defaults", () => {
    const cols = [col({ key: "pinned", hideable: false }), col({ key: "name" })];
    expect(sanitizeVisibleKeys(["ghost"], cols)).toEqual(["pinned", "name"]);
  });

  it("searchableTextColumns keeps searchable text-physical columns only", () => {
    const keys = searchableTextColumns([
      col({ key: "a", type: "text" }),
      col({ key: "b", type: "text", searchable: false }),
      col({ key: "c", type: "number" }),
    ]).map((c) => c.key);
    expect(keys).toEqual(["a"]);
  });

  it("searchableTextColumns admits calculated columns on their served pg_type, never their UI type", () => {
    const keys = searchableTextColumns([
      col({ key: "a", type: "text" }),
      // `type:"ref"` identity calc — the UI type is the drill surface;
      // the rendered expression is text and joins the scope (the name
      // it displays IS what the search matches).
      col({ key: "trigger", type: "ref", kind: "calculated", pg_type: "text" }),
      col({ key: "fired_at", type: "datetime", kind: "calculated", pg_type: "timestamptz" }),
      col({ key: "stats", type: "sparkline", kind: "virtual" }),
      col({ key: "calc_no_pg", type: "ref", kind: "calculated" }),
    ]).map((c) => c.key);
    expect(keys).toEqual(["a", "trigger"]);
  });
});

describe("orderedColumns", () => {
  const keys = (list: MetaColumn[]) => list.map((c) => c.key);

  it("sorts each group by order, never array position", () => {
    const cols = [
      col({ key: "c", order: 9 }),
      col({ key: "a", order: 1 }),
      col({ key: "b", order: 5 }),
    ];
    expect(keys(orderedColumns(cols))).toEqual(["a", "b", "c"]);
  });

  it("groups sticky → normal → audited, each sorted by order", () => {
    const cols = [
      col({ key: "aud2", order: 8, audited: true }),
      col({ key: "norm2", order: 7 }),
      col({ key: "sticky", order: 6, sticky: true }),
      col({ key: "aud1", order: 1, audited: true }),
      col({ key: "norm1", order: 2 }),
    ];
    expect(keys(orderedColumns(cols))).toEqual([
      "sticky",
      "norm1",
      "norm2",
      "aud1",
      "aud2",
    ]);
  });

  it("falls back to array index when order is absent", () => {
    const cols = [
      col({ key: "z", order: undefined as unknown as number }),
      col({ key: "q", order: undefined as unknown as number }),
      col({ key: "m", order: undefined as unknown as number }),
    ];
    expect(keys(orderedColumns(cols))).toEqual(["z", "q", "m"]);
  });

  it("undefined order does not poison the sort of ordered siblings", () => {
    const cols = [
      col({ key: "b", order: 5 }),
      col({ key: "x", order: undefined as unknown as number }),
      col({ key: "a", order: 1 }),
    ];
    // Ordered siblings sort by order (a<b); unordered keep their index slot.
    const keys_ = keys(orderedColumns(cols));
    expect(keys_.indexOf("a")).toBeLessThan(keys_.indexOf("b"));
  });

  it("returns [] for empty or missing input", () => {
    expect(orderedColumns([])).toEqual([]);
    expect(orderedColumns(null)).toEqual([]);
    expect(orderedColumns(undefined)).toEqual([]);
  });
});

describe("getOperatorsForColumnType", () => {
  it("boolean columns get equality operators only", () => {
    expect(getOperatorsForColumnType("boolean")).toEqual(["=", "!="]);
  });

  it("badge columns get equality operators only", () => {
    expect(getOperatorsForColumnType("badge")).toEqual(["=", "!="]);
  });

  it("text columns get the ILIKE-capable set", () => {
    expect(getOperatorsForColumnType("text")).toEqual([
      "=",
      "!=",
      "contains",
      "startsWith",
      "endsWith",
    ]);
  });
});

describe("FILTER_OPERATOR_ICON", () => {
  it("maps every FilterOperator to an icon name", () => {
    const operators: FilterOperator[] = [
      "=",
      "!=",
      ">",
      "<",
      ">=",
      "<=",
      "contains",
      "startsWith",
      "endsWith",
      "BETWEEN",
    ];
    for (const op of operators) {
      expect(FILTER_OPERATOR_ICON[op], `missing icon for ${op}`).toBeTruthy();
    }
  });
});

describe("FILTER_OPERATOR_KEY", () => {
  const operators: FilterOperator[] = [
    "=",
    "!=",
    ">",
    "<",
    ">=",
    "<=",
    "contains",
    "startsWith",
    "endsWith",
    "BETWEEN",
  ];

  it("maps every FilterOperator to a key segment", () => {
    for (const op of operators) {
      expect(FILTER_OPERATOR_KEY[op], `missing key segment for ${op}`).toBeTruthy();
    }
  });

  it("produces segments valid under the translation-key grammar", () => {
    for (const op of operators) {
      expect(FILTER_OPERATOR_KEY[op], `invalid segment for ${op}`).toMatch(/^[a-z0-9_]+$/);
    }
  });
});

describe("visibleKeys prefs v3 — {shown,hidden} intent", () => {
  /** a,b default-visible; c hidden-by-default; pin = non-hideable. */
  const COLS: MetaColumn[] = [
    col({ key: "a", order: 10 }),
    col({ key: "b", order: 20 }),
    col({ key: "c", order: 30, default_visible: false }),
    col({ key: "pin", order: 40, hideable: false }),
  ];

  it("legacy v1 array migrates losslessly — identical render", () => {
    // Stored v1: user shows [a, c, pin] — hid default b, surfaced hidden c.
    const legacy = ["a", "c", "pin"];
    const prefs = deriveVisibleKeyPrefs(sanitizeVisibleKeys(legacy, COLS), COLS);
    expect(prefs.hidden.sort()).toEqual(["b"]);
    expect(prefs.shown).toEqual(["c"]);
    expect(resolveVisibleKeyPrefs(prefs, COLS).sort()).toEqual(legacy.sort());
  });

  it("a column added to meta afterwards surfaces per its default_visible", () => {
    // Profile persisted before `d` (visible) and `e` (hidden) existed.
    const prefs = deriveVisibleKeyPrefs(["a", "pin"], COLS);
    const evolved = [...COLS, col({ key: "d", order: 50 }), col({ key: "e", order: 60, default_visible: false })];
    const resolved = resolveVisibleKeyPrefs(prefs, evolved);
    expect(resolved).toContain("d"); // new default-visible column appears
    expect(resolved).not.toContain("e"); // new hidden column stays hidden
    expect(resolved).not.toContain("b"); // explicitly-hidden stays hidden
    expect(resolved).toContain("pin");
  });

  it("hideable===false survives being listed in hidden", () => {
    const resolved = resolveVisibleKeyPrefs({ shown: [], hidden: ["pin", "a"] }, COLS);
    expect(resolved).toContain("pin"); // pin re-injected — declaration wins
    expect(resolved).not.toContain("a");
  });

  it("empty resolution falls back to defaults", () => {
    const resolved = resolveVisibleKeyPrefs({ shown: [], hidden: ["a", "b", "c"] }, COLS);
    // pin (hideable:false) is the only key left → not empty → no fallback;
    // hide pin too and the whole set empties → defaults.
    expect(resolved).toEqual(["pin"]);
    const allHidden = resolveVisibleKeyPrefs({ shown: [], hidden: ["a", "b", "c", "pin"] }, COLS);
    expect(allHidden.sort()).toEqual(defaultVisibleColumnKeys(COLS).sort());
  });

  it("round-trips: derive ∘ resolve is idempotent on the resolved set", () => {
    const visible = sanitizeVisibleKeys(["b", "c", "pin"], COLS);
    const resolved = resolveVisibleKeyPrefs(deriveVisibleKeyPrefs(visible, COLS), COLS);
    expect(resolved.sort()).toEqual(visible.sort());
  });

  it("never records default-hidden columns as intent — the v2 pollution regression", () => {
    // User merely VISITS the list under this decl: visible = defaults, zero
    // toggles. `c` is default-hidden and absent — it must land in NEITHER
    // list, or a future default_visible flip can never reach this profile.
    const prefs = deriveVisibleKeyPrefs(["a", "b", "pin"], COLS);
    expect(prefs.hidden).toEqual([]);
    expect(prefs.shown).toEqual([]);
    expect(prefs.v).toBe(3);
  });

  it("a false→true default_visible flip reaches profiles that visited before", () => {
    // The exact sequence-registry scenario: profile persisted under the old
    // decl where `c` was default-hidden; the new decl flips it visible.
    const prefs = deriveVisibleKeyPrefs(["a", "b", "pin"], COLS);
    const flipped = COLS.map((c) => (c.key === "c" ? { ...c, default_visible: true } : c));
    const resolved = resolveVisibleKeyPrefs(prefs, flipped);
    expect(resolved).toContain("c");
    expect(resolved).toContain("a");
    expect(resolved).toContain("b");
  });

  it("genuine explicit hides still survive the flip machinery", () => {
    // User hides default-visible `b` — true intent, must persist.
    const prefs = deriveVisibleKeyPrefs(["a", "pin"], COLS);
    expect(prefs.hidden).toEqual(["b"]);
    expect(resolveVisibleKeyPrefs(prefs, COLS)).not.toContain("b");
  });

  it("migrateVisibleKeyPrefs: v2 blobs drop polluted hidden, keep genuine shown", () => {
    // v2 bootstrap pollution wrote every default-hidden column into hidden —
    // indistinguishable from intent → dropped wholesale. shown is genuine in
    // every version (only an explicit toggle surfaces a default-hidden key).
    const migrated = migrateVisibleKeyPrefs({ v: 2, shown: ["c"], hidden: ["b", "c"] });
    expect(migrated).toEqual({ v: 3, shown: ["c"], hidden: [] });
    const resolved = resolveVisibleKeyPrefs(migrated, COLS);
    expect(resolved).toContain("c"); // genuine show survives
    expect(resolved).toContain("b"); // polluted hide heals
  });

  it("migrateVisibleKeyPrefs: v3 passes through, unversioned treated as v2", () => {
    const v3 = migrateVisibleKeyPrefs({ v: 3, shown: ["c"], hidden: ["b"] });
    expect(v3).toEqual({ v: 3, shown: ["c"], hidden: ["b"] });
    const unversioned = migrateVisibleKeyPrefs({ shown: [], hidden: ["b"] });
    expect(unversioned).toEqual({ v: 3, shown: [], hidden: [] });
  });
});

describe('getOperatorsForColumn', () => {
  it('collapses governed-vocabulary columns (options_source) to equality — textual operators are unfillable in a combo', () => {
    expect(getOperatorsForColumn(col({ type: 'text', options_source: 'iana.tzones' }))).toEqual(['=', '!=']);
  });
  it('collapses entity refs to equality — ordering on uuids is meaningless', () => {
    expect(getOperatorsForColumn(col({ type: 'ref' }))).toEqual(['=', '!=']);
  });
  it('plain text keeps the ILIKE-capable set', () => {
    expect(getOperatorsForColumn(col({ type: 'text' }))).toEqual(['=', '!=', 'contains', 'startsWith', 'endsWith']);
  });
});

describe('getOperatorsForColumn — null tests offered', () => {
  it('nullable columns gain IS NULL / IS NOT NULL appended after the type operators', () => {
    expect(getOperatorsForColumn(col({ type: 'text', nullable: true }))).toEqual([
      '=', '!=', 'contains', 'startsWith', 'endsWith', 'IS NULL', 'IS NOT NULL',
    ]);
  });

  it('nullable governed-vocabulary columns keep equality-only plus null tests', () => {
    expect(getOperatorsForColumn(col({ type: 'text', options_source: 'iana.tzones', nullable: true }))).toEqual([
      '=', '!=', 'IS NULL', 'IS NOT NULL',
    ]);
  });

  it('non-nullable or unknown-nullability columns never offer null tests', () => {
    expect(getOperatorsForColumn(col({ type: 'text', nullable: false }))).toEqual(['=', '!=', 'contains', 'startsWith', 'endsWith']);
    expect(getOperatorsForColumn(col({ type: 'text' }))).toEqual(['=', '!=', 'contains', 'startsWith', 'endsWith']);
  });

  it('bare-type getOperatorsForColumnType never offers null tests (nullability unknown)', () => {
    for (const ops of [getOperatorsForColumnType('text'), getOperatorsForColumnType('date'), getOperatorsForColumnType('number')]) {
      expect(ops).not.toContain('IS NULL');
      expect(ops).not.toContain('IS NOT NULL');
    }
  });
});
