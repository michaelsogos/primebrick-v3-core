/**
 * `payload_map` — the rule-owned declaration that builds a callable's
 * request payload from a source event at fire time. Lives on
 * `job_rule.payload_map` (jsonb); authored `json_schema` validates it at
 * the form/submit boundary; this module is the single shared contract
 * between the form widget, the submit validator and the fire-time
 * interpreter — closed vocabulary, no arbitrary code (same posture as
 * the rule `filter` predicate vocabulary).
 *
 * A rule with an absent/empty map forwards the event payload verbatim —
 * same default as the retired `payload_mode: "verbatim"`.
 *
 * Model (v2):
 *   - every value has a PRIMARY entry plus an optional `fallback` clause
 *     list — the fallback is a property OF the value, never a kind.
 *   - `list` builds `string[]`/`unknown[]` element-by-element, each item
 *     sourced independently.
 *   - `map` builds an object key-by-key (template `variables`).
 *   - `inject` is DECLARATION-ONLY: it materializes via `x_inject` /
 *     `x_semantic` schema annotations — never a user-picked source.
 */

/** First non-`"null"` member of a (possibly union) `type` keyword. */
export function baseJsonType(schema: Record<string, unknown> | undefined): string | undefined {
  const raw = schema?.type;
  const types = Array.isArray(raw) ? raw.map(String) : raw !== undefined ? [String(raw)] : [];
  return types.find((t) => t !== "null");
}

/** The source's effective format — a `*.uuid` semantic slot IS a uuid. */
export function effectiveFormat(schema: Record<string, unknown> | undefined): string | undefined {
  const sem = schema?.["x_semantic"];
  if (typeof sem === "string" && (sem === "uuid" || sem.endsWith(".uuid"))) return "uuid";
  return typeof schema?.format === "string" ? schema.format : undefined;
}

/** Fallback clause — one nesting level, user-sourced kinds only. */
export type PayloadMapFallbackClause =
  | { kind: "const"; value: unknown }
  | { kind: "path"; path: string }
  | { kind: "meta"; meta?: PayloadMapMeta };

/** User-authored source for a single scalar value. `meta` is optional on
 *  the leaf too: the builder keeps the honest "kind picked, source not
 *  chosen yet" state (`{kind:"meta"}`) — conformance gates it to the wire. */
export type PayloadMapLeafEntry =
  | { kind: "const"; value: unknown; fallback?: PayloadMapFallbackClause[] }
  | { kind: "path"; path: string; fallback?: PayloadMapFallbackClause[] }
  | { kind: "meta"; meta?: PayloadMapMeta; fallback?: PayloadMapFallbackClause[] };

/** Value allowed inside `list` items / `map` entries — leaf kinds or a
 *  declared injector (the marker lands verbatim and the dispatcher
 *  resolves it per-fire). */
export type PayloadMapItemEntry =
  | PayloadMapLeafEntry
  | { kind: "inject"; inject: PayloadInjector };

/** Where one target field's value comes from. */
export type PayloadMapEntry =
  | PayloadMapLeafEntry
  /** Fire-time injection — declaration-only (`x_inject`/`x_semantic`),
   *  emits an `{$inject:name}` marker resolved per-dispatch. */
  | { kind: "inject"; inject: PayloadInjector; fallback?: PayloadMapFallbackClause[] }
  /** Array field built element-by-element — each item one element;
   *  items resolving to undefined are dropped. */
  | { kind: "list"; items: PayloadMapItemEntry[]; fallback?: PayloadMapFallbackClause[] }
  /** Object field built key-by-key (e.g. template `variables`). */
  | { kind: "map"; entries: Record<string, PayloadMapItemEntry>; fallback?: PayloadMapFallbackClause[] };

/** Entry `kind` vocabulary — declared once, consumed by the DST enum
 *  (`job.meta.ts`), the widget's kind pickers and the wire conformance.
 *  A new member enters the union AND this list in the same edit. */
export type PayloadMapEntryKind = PayloadMapEntry["kind"];
export const PAYLOAD_MAP_ENTRY_KINDS: readonly PayloadMapEntryKind[] = [
  "const",
  "path",
  "meta",
  "inject",
  "list",
  "map",
];

export type PayloadMapMeta =
  | "actor_uuid"
  | "actor_email"
  | "creator_email"
  | "trigger_id"
  | "fired_at"
  | "actor_locale";

export const PAYLOAD_MAP_META_KINDS: readonly PayloadMapMeta[] = [
  "actor_uuid",
  "actor_email",
  "creator_email",
  "trigger_id",
  "fired_at",
  "actor_locale",
];

/** Declared value domain per meta kind — the SAME vocabulary the form
 *  builder's compat filter and the resolver context share. `actor_*`
 *  kinds describe who fired the event (forwarded auth headers);
 *  `creator_email` describes who armed the rule (resolved via
 *  `auth.ctl.resolve_user` — lazily, only when the map references it). */
export const PAYLOAD_MAP_META_SCHEMAS: Record<PayloadMapMeta, Record<string, unknown>> = {
  actor_uuid: { type: "string", format: "uuid" },
  actor_email: { type: "string", format: "email" },
  creator_email: { type: "string", format: "email" },
  trigger_id: { type: "string", format: "uuid" },
  fired_at: { type: "integer" },
  actor_locale: { type: "string", format: "lang" },
};

/**
 * Fire-time injector vocabulary — values generated by the DISPATCHER at
 * republish time (never at arm: a scheduled payload would replay the same
 * value every fire otherwise). Declaration-only via `x_inject` /
 * `x_semantic` — not a user-picked source kind.
 *   - `uuid`          — fresh v4 uuid per dispatch (correlation ids)
 *   - `now_iso`       — dispatch instant, ISO 8601
 *   - `now_ms`        — dispatch instant, epoch ms
 *   - `session_actor` — actor uuid riding the forwarded auth headers
 */
export type PayloadInjector = "uuid" | "now_iso" | "now_ms" | "session_actor";

export const PAYLOAD_INJECTORS: readonly PayloadInjector[] = [
  "uuid",
  "now_iso",
  "now_ms",
  "session_actor",
];

/** Marker key emitted by `{kind:"inject"}` at arm time — the dispatcher
 *  replaces single-key `{$inject:name}` objects with the generated value. */
export const PAYLOAD_INJECT_MARK = "$inject";

/** Context the dispatcher reads injector values from. */
export interface PayloadInjectContext {
  /** Actor uuid riding the due message's forwarded auth headers
   *  (`x-user-id`). Absent on the system lane → `session_actor` resolves
   *  to undefined and the field is omitted (no invented identity). */
  session_actor?: string;
}

// ─── Callable payload_schema annotations (x_* vocabulary) ────────────────
//
// Closed extension keys a service MAY declare on `payload_schema`
// properties. They travel verbatim through the census to form builders;
// validation of their values lives in the sdk callables declaration.

/** Field whose value the dispatcher MAY generate — names a
 *  `PayloadInjector`. Seeded automatically; an explicitly authored
 *  entry wins over the declaration. */
export const PAYLOAD_X_INJECT = "x_inject";
/** Private setter — a platform-owned field that MUST NOT render
 *  as a form input (reserved traceability/correlation fields). */
export const PAYLOAD_X_NOT_EDITABLE = "x_not_editable";
/** Semantic derivation slot — declares what context the field wants so
 *  the mapping is a lookup, never a guess. */
export const PAYLOAD_X_SEMANTIC = "x_semantic";
/** Catalog-backed const value — the form renders a ComboSelect fed by
 *  the declared source instead of free text. */
export const PAYLOAD_X_OPTIONS = "x_options";
/** For `kind:"map"` fields — where the suggested entry keys come from:
 *  `{from: <other field>, prop: <row prop>}` reads the selected option's
 *  source row property (e.g. a template's `variables` schema). */
export const PAYLOAD_X_MAP_KEYS = "x_map_keys";
/** i18n key for the field's user-facing help (the label tooltip). The
 *  service ships the key's translations in the shared dictionary; the
 *  plain `description` stays as the documented English fallback. */
export const PAYLOAD_X_HELP_KEY = "x_help_key";

/** One declared key of an `x_map_keys` declaration (e.g. a template's
 *  `variables`): its synthesized schema drives icons, compat filtering
 *  and per-leaf target typing; `required` drives upfront rows + gating. */
export interface MapKeyDecl {
  schema: Record<string, unknown>;
  required: boolean;
  description?: string;
}

/**
 * Parse an `x_map_keys.prop` declaration row (the template's `variables`
 * jsonb). Two shapes, one contract — **required by default, nullable
 * explicitly** (a declared placeholder must be filled):
 *   - shorthand  `{"otp_code":"string"}` — a bare type name; required.
 *   - longhand   `{"x":{"type":"string","optional":true,"description":…}}`
 *     — `optional`/`required:false`/`nullable` or a `null` type union
 *     mark the key optional; the rest of the object IS the schema.
 */
export function parseMapKeysDeclaration(raw: unknown): Record<string, MapKeyDecl> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, MapKeyDecl> = {};
  for (const [key, decl] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof decl === "string") {
      out[key] = { schema: { type: decl }, required: true };
      continue;
    }
    if (decl !== null && typeof decl === "object" && !Array.isArray(decl)) {
      const { optional, required, nullable, description, ...schema } =
        decl as Record<string, unknown>;
      const types = Array.isArray(schema.type) ? schema.type : [schema.type];
      const isOptional =
        optional === true || required === false || nullable === true || types.includes("null");
      out[key] = {
        schema,
        required: !isOptional,
        ...(typeof description === "string" ? { description } : {}),
      };
    }
  }
  return out;
}

/** Semantic slots — declared on BOTH sides (event emits + callable
 *  schema) so derivation is a lookup, never a guess:
 *   - `entity.uuid`  — uuid of the event's declared entity snapshot
 *   - `entity.id`    — numeric id of the declared entity snapshot
 *   - `entity.table` — table name declared on the emit
 *   - `actor.uuid`   — the session actor riding the event headers
 */
export type PayloadSemanticSlot = "entity.uuid" | "entity.id" | "entity.table" | "actor.uuid";

export const PAYLOAD_SEMANTIC_SLOTS: readonly PayloadSemanticSlot[] = [
  "entity.uuid",
  "entity.id",
  "entity.table",
  "actor.uuid",
];

/** `x_options` shape — mirrors the `single_select` `type_config` source
 *  contract (api_url+verb+fields OR built-in values_source). */
export interface PayloadOptionsSource {
  api_url?: string;
  api_verb?: string;
  value_field?: string;
  label_field?: string;
  values_source?: string;
  /** Lucide icon name rendered on every resolved option (`_icon`). */
  icon?: string;
  /** Color token for the option icon (`_icon_color`). */
  icon_color?: string;
  /** Dashed-stroke rendering for the option icon (`_icon_dashed`). */
  icon_dashed?: boolean;
}

/** Built-in `values_source` vocabularies — closed registry. */
export const PAYLOAD_OPTIONS_VALUES_SOURCES: readonly string[] = ["locales"];

/** `x_map_keys` shape — `{from:"templateCode", prop:"variables"}`. */
export interface PayloadMapKeysHint {
  from: string;
  prop: string;
}

/** target field key → source declaration. `null`/`{}` = verbatim passthrough. */
export type PayloadMap = Record<string, PayloadMapEntry>;

/** Context the resolver reads meta values from. */
export interface PayloadMapContext {
  /** Who armed the rule (stored actor). */
  actor_uuid?: string;
  /** Email of the actor whose event triggered the arm — `x-user-email`
   *  header. Absent on the system lane / anonymous events. */
  actor_email?: string;
  /** Email of the user who armed the rule (`trigger.created_by`, resolved
   *  via `auth.ctl.resolve_user`). Absent when the creator no longer
   *  resolves — fallback clauses decide the field's fate. */
  creator_email?: string;
  /** The trigger the dispatch materialized from (job_trigger.uuid). */
  trigger_id?: string;
  /** Fire timestamp (epoch ms) — set by the engine at dispatch. */
  fired_at?: number;
  /** Locale (BCP-47, e.g. `it-IT`) of the actor whose event triggered the
   *  arm — read off the message's auth headers (`x-user-locale`). Absent
   *  on the system lane / anonymous events. */
  actor_locale?: string;
}

/** Minimal JSONPath resolver: `$` = root, `$.a.b.c` = nested lookup. */
export function resolvePath(payload: unknown, path: string): unknown {
  if (path === "$") return payload;
  if (!path.startsWith("$.")) return undefined;
  let cur: unknown = payload;
  for (const seg of path.slice(2).split(".")) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[seg];
  }
  return cur;
}

/** Resolve a fallback clause (leaf kinds only — never inject). */
function resolveClause(
  clause: PayloadMapFallbackClause,
  eventPayload: unknown,
  ctx: PayloadMapContext,
): unknown {
  switch (clause.kind) {
    case "const":
      return clause.value;
    case "path":
      return resolvePath(eventPayload, clause.path);
    case "meta":
      return clause.meta === undefined ? undefined : ctx[clause.meta];
  }
}

/** "Empty" per the fallback contract — null, undefined, empty string,
 *  empty array, empty object. `0` and `false` are legitimate values.
 *  Exported: the SAME predicate drives the wire conformance gate (an
 *  entry whose primary resolves empty and has no fallback delivers
 *  nothing — it is not a mapping). */
export function isEmptyValue(v: unknown): boolean {
  if (v === undefined || v === null || v === "") return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === "object") return Object.keys(v as object).length === 0;
  return false;
}

/** Primary value + declared fallback clauses — first non-empty wins.
 *  A primary/clause resolving to null, undefined, "", [] or {} lets the
 *  next clause try ("se il valore è nullo o vuoto o non definito…"). */
function resolveWithFallback(
  primary: unknown,
  fallback: PayloadMapFallbackClause[] | undefined,
  eventPayload: unknown,
  ctx: PayloadMapContext,
): unknown {
  if (!isEmptyValue(primary)) return primary;
  if (!fallback) return primary;
  for (const clause of fallback) {
    const v = resolveClause(clause, eventPayload, ctx);
    if (!isEmptyValue(v)) return v;
  }
  return primary;
}

function resolveItemEntry(
  entry: PayloadMapItemEntry,
  eventPayload: unknown,
  ctx: PayloadMapContext,
): unknown {
  if (entry.kind === "inject") {
    return { [PAYLOAD_INJECT_MARK]: entry.inject };
  }
  const primary = resolveClause(entry, eventPayload, ctx);
  return resolveWithFallback(primary, entry.fallback, eventPayload, ctx);
}

function resolveEntry(
  entry: PayloadMapEntry,
  eventPayload: unknown,
  ctx: PayloadMapContext,
): unknown {
  switch (entry.kind) {
    case "const":
    case "path":
    case "meta":
      return resolveItemEntry(entry, eventPayload, ctx);
    case "inject":
      return resolveWithFallback(
        { [PAYLOAD_INJECT_MARK]: entry.inject },
        entry.fallback,
        eventPayload,
        ctx,
      );
    case "list": {
      const items = entry.items
        .map((item) => resolveItemEntry(item, eventPayload, ctx))
        .filter((v) => v !== undefined);
      return resolveWithFallback(items, entry.fallback, eventPayload, ctx);
    }
    case "map": {
      const out: Record<string, unknown> = {};
      for (const [k, sub] of Object.entries(entry.entries)) {
        out[k] = resolveItemEntry(sub, eventPayload, ctx);
      }
      return resolveWithFallback(out, entry.fallback, eventPayload, ctx);
    }
  }
}

/**
 * Apply a payload map: for each declared target field, resolve its entry
 * against the source event payload + fire context. `null`/absent map →
 * the event payload verbatim (the default passthrough).
 *
 * `targetSchema` (the callable's `payload_schema`, when the caller has it)
 * enables the honest broadcast `pathCompatible` declares: a scalar source
 * mapped onto an `array` field resolves to `[v]` — without it the payload
 * would fail the destination's own `items` validation downstream.
 */
export function applyPayloadMap(
  map: PayloadMap | null | undefined,
  eventPayload: unknown,
  ctx: PayloadMapContext,
  targetSchema?: Record<string, unknown>,
): unknown {
  if (!map || Object.keys(map).length === 0) return eventPayload;
  const props = targetSchema?.["properties"] as Record<string, Record<string, unknown>> | undefined;
  const out: Record<string, unknown> = {};
  for (const [field, entry] of Object.entries(map)) {
    let v = resolveEntry(entry, eventPayload, ctx);
    const wantsArray = baseJsonType(props?.[field]) === "array";
    if (wantsArray && v !== undefined && !Array.isArray(v)) v = [v];
    out[field] = v;
  }
  return out;
}

function isInjectMarker(v: unknown): v is { [PAYLOAD_INJECT_MARK]: PayloadInjector } {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return false;
  const keys = Object.keys(v as Record<string, unknown>);
  return keys.length === 1 && keys[0] === PAYLOAD_INJECT_MARK;
}

function injectorValue(name: PayloadInjector, ctx: PayloadInjectContext): unknown {
  switch (name) {
    case "uuid":
      return crypto.randomUUID();
    case "now_iso":
      return new Date().toISOString();
    case "now_ms":
      return Date.now();
    case "session_actor":
      return ctx.session_actor;
  }
}

/**
 * Fire-time pass run by the dispatcher on the armed payload: deep-walks
 * and replaces every `{$inject:name}` marker with a freshly generated
 * value. Unresolvable injectors (`session_actor` with no session) resolve
 * to undefined — the field is omitted, never invented.
 */
export function applyPayloadInjectors(
  payload: unknown,
  ctx: PayloadInjectContext,
): unknown {
  if (isInjectMarker(payload)) {
    return injectorValue(payload[PAYLOAD_INJECT_MARK], ctx);
  }
  if (Array.isArray(payload)) {
    return payload.map((v) => applyPayloadInjectors(v, ctx));
  }
  if (payload !== null && typeof payload === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(payload as Record<string, unknown>)) {
      out[k] = applyPayloadInjectors(v, ctx);
    }
    return out;
  }
  return payload;
}

// ─── Declared seeding — materialization-time derivation ─────────────────

interface JsonSchemaLike {
  type?: string;
  properties?: Record<string, JsonSchemaLike>;
  required?: string[];
  [k: string]: unknown;
}

/** The entry a declared annotation produces for one field, or undefined
 *  when the source side cannot provide it (fail-obvious, never guessed). */
function semanticEntry(
  slot: PayloadSemanticSlot,
  sourceSchema: JsonSchemaLike | undefined,
  sourceEntity: { key: string; entity: string; table?: string } | undefined,
): PayloadMapEntry | undefined {
  switch (slot) {
    case "entity.uuid":
      return sourceEntity ? { kind: "path", path: "$.event.uuid" } : undefined;
    case "entity.id": {
      const sub = sourceSchema?.properties?.[sourceEntity?.key ?? ""];
      if (!sourceEntity || !sub?.properties?.id) return undefined;
      return { kind: "path", path: `$.${sourceEntity.key}.id` };
    }
    case "entity.table":
      return sourceEntity?.table ? { kind: "const", value: sourceEntity.table } : undefined;
    case "actor.uuid":
      return { kind: "inject", inject: "session_actor" };
  }
}

/**
 * Derive the DECLARED auto-entries for a callable's payload_schema —
 * `x_inject` and `x_semantic` fields materialize `{kind:"inject"}` /
 * the semantic suggestion when (and only when) the map doesn't already
 * declare an entry. Explicitly authored entries ALWAYS win.
 *
 * This is a pure data derivation: callers merge it into the form's
 * initial/baseline data (or the stored map) so machine-written values
 * never masquerade as user edits.
 */
export function seedPayloadMapEntries(
  targetSchema: Record<string, unknown> | undefined,
  sourceSchema: Record<string, unknown> | undefined,
  sourceEntity: { key: string; entity: string; table?: string } | undefined,
  map: PayloadMap,
): PayloadMap {
  if (!targetSchema?.properties) return map;
  const next = { ...map };
  for (const [field, prop] of Object.entries(
    targetSchema.properties as Record<string, JsonSchemaLike>,
  )) {
    if (next[field] !== undefined) continue;
    const inject = prop[PAYLOAD_X_INJECT] as PayloadInjector | undefined;
    if (inject && PAYLOAD_INJECTORS.includes(inject)) {
      next[field] = { kind: "inject", inject };
      continue;
    }
    const slot = prop[PAYLOAD_X_SEMANTIC] as PayloadSemanticSlot | undefined;
    if (slot) {
      const entry = semanticEntry(slot, sourceSchema as JsonSchemaLike | undefined, sourceEntity);
      if (entry) next[field] = entry;
    }
  }
  return next;
}
