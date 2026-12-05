/**
 * nav-tree — the pure tree algebra over `ModuleNavNode[]` (parent plan
 * `feature-nav-virtual-groups-redesign.md` Part B3 "Tree algebra ownership").
 *
 * Core owns EVERY generic recursive operation on the nav tree because three
 * independent systems need the same semantics — sdk derivation/merge, BE
 * access filtering/census, FE launcher/breadcrumb/sidebar rendering. What is
 * vertical to each system (facet recognition, access predicates, label
 * resolution, icon policy) is injected by the caller; what is generic tree
 * algebra lives here exactly once. Copy-paste re-implementation in a consumer
 * is the drift vector this module exists to make impossible.
 *
 * Every function is pure and env-neutral: inputs are never mutated, new
 * arrays/nodes are returned along changed paths, and no translation, access
 * or routing policy is hardcoded — the caller injects it.
 *
 * Ordering doctrine (user-ratified 2026-11-27, censused from the flat-model
 * implementations): the wire payload stays language-neutral — sorting is a
 * render-time composition of `sortNavNodes` with the caller's `labelOf`.
 * Structural rules are NOT presentation: the settings clamp, the
 * create-before-list pairing and the pinned-slot algorithm are contract
 * semantics shared byte-for-byte by every surface (launcher cascade,
 * breadcrumb sibling menus, sidebar links).
 */

import type { ModuleNavGroup, ModuleNavLink, ModuleNavNode } from "./page-route.js";

// ── type guards ─────────────────────────────────────────────────────────────

/** Discrimination is the `kind` field, never children sniffing:
 *  `"group"` is required on groups; leaves carry absent or `"leaf"`. */
export function isNavGroup(node: ModuleNavNode): node is ModuleNavGroup {
  return node.kind === "group";
}

/** A leaf is any node that is not a group — absent kind or explicit `"leaf"`. */
export function isNavLeaf(node: ModuleNavNode): node is ModuleNavLink {
  return node.kind !== "group";
}

// ── traversal ───────────────────────────────────────────────────────────────

/** Every nav leaf in depth-first tree order — groups contribute structure,
 *  never leaves. Route/access/census logic consumes leaves only, so this is
 *  THE canonical flattening: a group must never leak into leaf consumers. */
export function flattenNavLeaves(nodes: readonly ModuleNavNode[]): ModuleNavLink[] {
  const out: ModuleNavLink[] = [];
  for (const node of nodes) {
    if (isNavGroup(node)) out.push(...flattenNavLeaves(node.children));
    else out.push(node);
  }
  return out;
}

/** Find a leaf by href anywhere in the recursive tree — depth-first, first
 *  match wins. Returns the leaf and its ancestor group chain root-first:
 *  the pairing the breadcrumb path resolution, favorites source-path
 *  synthesis and the derivation cosmetic merge all need. */
export function findNavLeafByHref(
  nodes: readonly ModuleNavNode[],
  href: string,
): { leaf: ModuleNavLink; ancestors: ModuleNavGroup[] } | undefined {
  const walk = (
    scope: readonly ModuleNavNode[],
    trail: readonly ModuleNavGroup[],
  ): { leaf: ModuleNavLink; ancestors: ModuleNavGroup[] } | undefined => {
    for (const node of scope) {
      if (isNavGroup(node)) {
        const hit = walk(node.children, [...trail, node]);
        if (hit) return hit;
      } else if (node.href === href) {
        return { leaf: node, ancestors: [...trail] };
      }
    }
    return undefined;
  };
  return walk(nodes, []);
}

/** Structure-preserving recursive map. Group children are mapped FIRST and
 *  the mapper sees the group with already-mapped children — the mapper never
 *  recurses itself. Input tree is never mutated. */
export function mapNavTree(
  nodes: readonly ModuleNavNode[],
  fn: (node: ModuleNavNode) => ModuleNavNode,
): ModuleNavNode[] {
  return nodes.map((node) => {
    if (isNavGroup(node)) {
      return fn({ ...node, children: mapNavTree(node.children, fn) });
    }
    return fn(node);
  });
}

// ── access filtering ────────────────────────────────────────────────────────

/** Filter the tree by leaf visibility into TWO parallel forests (parent B4):
 *
 *  - `visible` — leaves passing the predicate in place; a group shell
 *    survives exactly while at least one visible descendant survives;
 *  - `hidden` — denied leaves reconstructed at their REAL nested position,
 *    each carrying the minimum ancestor group shells needed to rebuild its
 *    path. The reveal-mode merge never flattens hierarchy away.
 *
 *  A group with both visible and hidden descendants appears in BOTH forests
 *  as a shell, each holding only that forest's surviving children. Order is
 *  preserved. Group identity (id/label_key/icon/order) is carried verbatim —
 *  shells never gain href/access semantics because groups never had any. */
export function filterNavTree(
  nodes: readonly ModuleNavNode[],
  isLeafVisible: (leaf: ModuleNavLink) => boolean,
): { visible: ModuleNavNode[]; hidden: ModuleNavNode[] } {
  const visible: ModuleNavNode[] = [];
  const hidden: ModuleNavNode[] = [];
  for (const node of nodes) {
    if (isNavGroup(node)) {
      const sub = filterNavTree(node.children, isLeafVisible);
      if (sub.visible.length > 0) {
        const { children: _c, ...shell } = node;
        visible.push({ ...shell, children: sub.visible });
      }
      if (sub.hidden.length > 0) {
        const { children: _c, ...shell } = node;
        hidden.push({ ...shell, children: sub.hidden });
      }
    } else if (isLeafVisible(node)) {
      visible.push(node);
    } else {
      hidden.push(node);
    }
  }
  return { visible, hidden };
}

// ── ordering ────────────────────────────────────────────────────────────────

/** The recursive render-ordering contract (user-ratified 2026-11-27, extended
 *  node-aware in the 2026-12 contract wave):
 *
 *  1. pinned nodes occupy their 1-based `order` position — clamped to the
 *     array length, colliding pins shifting forward, ties broken
 *     alphabetically; every unpinned node fills the remaining slots
 *     alphabetically by translated label (`labelOf` is injected — the wire
 *     payload stays language-neutral);
 *  2. CREATE PAIRING: a popover-only leaf (`sidebar:false`) whose href is
 *     exactly `<listHref>/create` with the list leaf in the same scope sits
 *     immediately BEFORE its list leaf; the pair keeps the list leaf's
 *     sorted position. Orphaned popover-only leaves (no list sibling in
 *     scope) append last — visibility beats hiding;
 *  3. SETTINGS CLAMP: nodes with the reserved `settings` id are structurally
 *     clamped last in their scope (parent A4) — never label-dependent, so
 *     a translation can never float settings above operational groups;
 *  4. groups recurse under the same rule at every depth.
 *
 *  The input tree is never mutated; ordering is a pure re-arrangement. */
export function sortNavNodes(
  nodes: readonly ModuleNavNode[],
  labelOf: (labelKey: string) => string,
): ModuleNavNode[] {
  const alpha = (a: ModuleNavNode, b: ModuleNavNode) =>
    labelOf(a.label_key).localeCompare(labelOf(b.label_key), undefined, { sensitivity: "base" });

  // The ext-json wire codec is bigint-safe: integer contract fields may
  // arrive as BigInt. `order` is a small positional int by contract —
  // coerce at this shared boundary instead of every consumer re-coercing.
  const ord = (n: ModuleNavNode): number | null => (n.order != null ? Number(n.order) : null);

  const pinned = nodes.filter((n) => ord(n) != null).sort((a, b) => (ord(a) ?? 0) - (ord(b) ?? 0) || alpha(a, b));
  const unpinned = nodes.filter((n) => ord(n) == null).sort(alpha);

  const len = nodes.length;
  const slots: (ModuleNavNode | undefined)[] = new Array(len);
  for (const p of pinned) {
    let pos = Math.min(Math.max(ord(p) ?? 1, 1), len) - 1;
    while (slots[pos] !== undefined && pos < len - 1) pos++;
    if (slots[pos] !== undefined) pos = slots.findIndex((s) => s === undefined);
    slots[pos] = p;
  }
  let u = 0;
  for (let i = 0; i < len; i++) {
    if (slots[i] === undefined) slots[i] = unpinned[u++];
  }
  let ordered = slots as ModuleNavNode[];

  // Create pairing — structural by href, never by label or id shape.
  // Extraction does NOT require the list sibling in scope (user-ratified
  // nav-ordering doctrine: "orphaned popover-only leaves append last —
  // visibility beats hiding, but they carry no pairing anchor"): the
  // legacy flat implementation silently contradicted that ratified comment
  // by extracting only anchored creates; this contract encodes the
  // documented intent — orphans are extracted too and close the scope.
  const creates = new Map<string, ModuleNavLink>();
  const rest: ModuleNavNode[] = [];
  for (const node of ordered) {
    if (isNavLeaf(node) && node.sidebar === false && node.href.endsWith("/create")) {
      creates.set(node.href.slice(0, -"/create".length), node);
    } else {
      rest.push(node);
    }
  }
  const paired: ModuleNavNode[] = [];
  for (const node of rest) {
    if (isNavLeaf(node)) {
      const c = creates.get(node.href);
      if (c) {
        paired.push(c);
        creates.delete(node.href);
      }
    }
    paired.push(node);
  }
  for (const orphan of creates.values()) paired.push(orphan);
  ordered = paired;

  // Settings clamp — structural invariant (parent A4): the reserved
  // settings node closes its scope regardless of pins or translations.
  ordered = [
    ...ordered.filter((n) => n.id !== "settings"),
    ...ordered.filter((n) => n.id === "settings"),
  ];

  return ordered.map((node) =>
    isNavGroup(node) ? { ...node, children: sortNavNodes(node.children, labelOf) } : node,
  );
}

// ── derivation merge algebra ────────────────────────────────────────────────

export interface UpsertNavLeafOpts {
  /** Fallback placement: snake_case group ids root-first, relative to the
   *  tree root. Used ONLY when the leaf's href is not already in the tree —
   *  authored placement always wins over derivation placement. */
  group_path: readonly string[];
  /** Factory materializing a missing virtual group — receives the group id
   *  and the root-first path slice up to and including it. Required whenever
   *  a path segment is missing: core cannot invent label conventions, the
   *  caller owns them. */
  makeGroup?: (id: string, path: readonly string[]) => ModuleNavGroup;
  /** Merge applied when the href already exists anywhere in the tree —
   *  receives (existing, incoming) and returns the surviving leaf, placed
   *  exactly where the existing one was. Without it the incoming leaf
   *  replaces the existing one in place. The cosmetic-field policy is the
   *  caller's vertical concern and never hardcoded here. */
  merge?: (existing: ModuleNavLink, incoming: ModuleNavLink) => ModuleNavLink;
}

/** Insert-or-merge a leaf into the recursive tree — THE merge algebra of the
 *  derivation (parent B3):
 *
 *  1. the leaf's href already exists ANYWHERE in the tree → the leaf merges
 *     IN PLACE through `merge` (or is replaced), preserving the authored
 *     placement — a derived leaf NEVER duplicates because an authored
 *     override exists and never pulls the leaf back to the fallback path;
 *  2. otherwise the leaf inserts into the group at `group_path` (empty =
 *     root), materializing missing virtual groups deterministically through
 *     `makeGroup` — appended in insertion order, since final ordering is
 *     the render-time `sortNavNodes` composition;
 *  3. a path segment colliding with a LEAF id is a structural conflict and
 *     throws — a leaf can never become a container.
 *
 *  Pure: the input tree is never mutated. */
export function upsertNavLeaf(
  nodes: readonly ModuleNavNode[],
  leaf: ModuleNavLink,
  opts: UpsertNavLeafOpts,
): ModuleNavNode[] {
  // 1 — in-place merge anywhere in the tree.
  let found = false;
  const replaceIn = (scope: readonly ModuleNavNode[]): ModuleNavNode[] =>
    scope.map((node) => {
      if (found) return node;
      if (isNavGroup(node)) {
        const children = replaceIn(node.children);
        return children === node.children ? node : { ...node, children };
      }
      if (node.href === leaf.href) {
        found = true;
        return opts.merge ? opts.merge(node, leaf) : leaf;
      }
      return node;
    });
  // `replaceIn` as written above always rebuilds — acceptable for nav-sized
  // trees; purity beats structural sharing here.
  const replaced = replaceIn(nodes);
  if (found) return replaced;

  // 2 — insert at the fallback path, materializing missing groups.
  const insertAt = (
    scope: readonly ModuleNavNode[],
    depth: number,
  ): ModuleNavNode[] => {
    if (depth >= opts.group_path.length) {
      return [...scope, leaf];
    }
    const id = opts.group_path[depth] as string;
    const idx = scope.findIndex((n) => n.id === id);
    if (idx >= 0) {
      const node = scope[idx] as ModuleNavNode;
      if (isNavLeaf(node)) {
        throw new Error(
          `upsertNavLeaf: group path segment "${id}" collides with a LEAF — ` +
            `a leaf can never become a container`,
        );
      }
      const next = [...scope];
      next[idx] = { ...node, children: insertAt(node.children, depth + 1) };
      return next;
    }
    if (!opts.makeGroup) {
      throw new Error(
        `upsertNavLeaf: group "${id}" missing at path "${opts.group_path.join("/")}" and no makeGroup ` +
          `factory provided — core never invents label conventions, the caller owns them`,
      );
    }
    const pathSlice = opts.group_path.slice(0, depth + 1);
    const materialized = opts.makeGroup(id, pathSlice);
    const withChildren: ModuleNavGroup = {
      ...materialized,
      children: insertAt(materialized.children ?? [], depth + 1),
    };
    return [...scope, withChildren];
  };
  return insertAt([...nodes], 0);
}

// ── default resolution ──────────────────────────────────────────────────────

/** The go-to target of a tree scope: the leaf carrying `default:true`
 *  (depth-first) when present, otherwise the first leaf in tree order.
 *  Operates on the tree AS ORDERED BY THE CALLER — resolution after ordering
 *  composes as `defaultNavLeaf(sortNavNodes(tree, labelOf))`. Access-filtered
 *  input yields the first visible leaf by construction. */
export function defaultNavLeaf(nodes: readonly ModuleNavNode[]): ModuleNavLink | undefined {
  const leaves = flattenNavLeaves(nodes);
  return leaves.find((l) => l.default === true) ?? leaves[0];
}
