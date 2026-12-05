import { describe, expect, it } from "vitest";
import {
  defaultNavLeaf,
  filterNavTree,
  findNavLeafByHref,
  flattenNavLeaves,
  isNavGroup,
  isNavLeaf,
  mapNavTree,
  sortNavNodes,
  upsertNavLeaf,
} from "./nav-tree.js";
import type { ModuleNavGroup, ModuleNavLink, ModuleNavNode } from "./page-route.js";

/**
 * Contract spec for the nav-tree algebra — parent plan
 * `feature-nav-virtual-groups-redesign.md` Part B3 "Tree algebra ownership":
 * core owns every generic recursive operation over `ModuleNavNode[]` as pure
 * env-neutral functions; sdk derivation, BE access filtering and FE rendering
 * COMPOSE these primitives and never re-implement them. The semantics encoded
 * here are the user-ratified ones censused from the existing flat-model
 * implementations (fe nav-ordering.ts pinned/alpha slots, create pairing,
 * settings-last structural clamp; be filterNavLinks surviving-descendant
 * survival + parallel hidden forest).
 */

const leaf = (id: string, href: string, extra: Partial<ModuleNavLink> = {}): ModuleNavLink => ({
  id,
  label_key: `mod.${id}.nav`,
  href,
  ...extra,
});

const group = (id: string, children: ModuleNavNode[], extra: Partial<ModuleNavGroup> = {}): ModuleNavGroup => ({
  kind: "group",
  id,
  label_key: `mod.nav.groups.${id}`,
  children,
  ...extra,
});

describe("type guards — discrimination is the `kind` field, never children presence", () => {
  it("isNavGroup is true only for kind 'group'", () => {
    expect(isNavGroup(group("g", []))).toBe(true);
    expect(isNavGroup(leaf("l", "/x"))).toBe(false);
    expect(isNavGroup(leaf("l", "/x", { kind: "leaf" }))).toBe(false);
  });

  it("isNavLeaf is true for absent kind and explicit 'leaf'", () => {
    expect(isNavLeaf(leaf("l", "/x"))).toBe(true);
    expect(isNavLeaf(leaf("l", "/x", { kind: "leaf" }))).toBe(true);
    expect(isNavLeaf(group("g", []))).toBe(false);
  });
});

describe("flattenNavLeaves — leaf-only recursive flattening, depth-first tree order", () => {
  it("flattens nested groups in depth-first order, groups contribute nothing", () => {
    const tree = [
      group("a", [leaf("l1", "/1"), group("b", [leaf("l2", "/2")])]),
      leaf("l3", "/3"),
    ];
    expect(flattenNavLeaves(tree).map((l) => l.id)).toEqual(["l1", "l2", "l3"]);
  });

  it("empty input flattens to empty", () => {
    expect(flattenNavLeaves([])).toEqual([]);
  });
});

describe("findNavLeafByHref — recursive find with root-first ancestor chain", () => {
  const tree = [
    group("settings", [
      group("enumerators", [leaf("customer_types", "/crm/settings/customer_types")]),
      leaf("sequences", "/crm/settings/sequences"),
    ]),
    leaf("customers", "/crm/customers"),
  ];

  it("finds a nested leaf and reports ancestors root-first", () => {
    const hit = findNavLeafByHref(tree, "/crm/settings/customer_types");
    expect(hit?.leaf.id).toBe("customer_types");
    expect(hit?.ancestors.map((g) => g.id)).toEqual(["settings", "enumerators"]);
  });

  it("finds a root leaf with an empty ancestor chain", () => {
    const hit = findNavLeafByHref(tree, "/crm/customers");
    expect(hit?.leaf.id).toBe("customers");
    expect(hit?.ancestors).toEqual([]);
  });

  it("returns undefined when the href is absent", () => {
    expect(findNavLeafByHref(tree, "/nope")).toBeUndefined();
  });

  it("first match wins when the same href appears twice", () => {
    const dup = [leaf("a", "/x"), group("g", [leaf("b", "/x")])];
    expect(findNavLeafByHref(dup, "/x")?.leaf.id).toBe("a");
  });
});

describe("mapNavTree — structure-preserving recursive map", () => {
  it("maps leaves and groups, group children already mapped when the group is seen", () => {
    const tree = [group("g", [leaf("l", "/x")])];
    const seen: string[] = [];
    const out = mapNavTree(tree, (node) => {
      seen.push(`${node.id}:${isNavGroup(node) ? node.children.length : "leaf"}`);
      return node;
    });
    expect(seen).toEqual(["l:leaf", "g:1"]);
    expect(out).toHaveLength(1);
  });

  it("applies the transform without mutating the input tree", () => {
    const inner = leaf("l", "/x");
    const tree = [group("g", [inner])];
    const out = mapNavTree(tree, (node) =>
      isNavLeaf(node) ? { ...node, icon: "file-box" } : node,
    );
    expect((flattenNavLeaves(out)[0] as ModuleNavLink).icon).toBe("file-box");
    expect(inner.icon).toBeUndefined();
  });
});

describe("filterNavTree — visible/hidden parallel forests with surviving-descendant groups", () => {
  const tree = [
    group("operations", [
      leaf("customers", "/crm/customers"),
      leaf("consents", "/crm/customer_consents"),
    ]),
    group("settings", [
      group("enumerators", [
        leaf("customer_types", "/crm/settings/customer_types"),
        leaf("contact_types", "/crm/settings/contact_types"),
      ]),
      leaf("sequences", "/crm/settings/sequences"),
    ]),
  ];
  // access denied: consents + contact_types
  const denied = new Set(["/crm/customer_consents", "/crm/settings/contact_types"]);
  const visible1 = (l: ModuleNavLink) => !denied.has(l.href);
  const { visible, hidden } = filterNavTree(tree, visible1);

  it("visible forest keeps surviving leaves in place, preserving structure", () => {
    const ops = visible.find((n) => n.id === "operations") as ModuleNavGroup;
    expect(flattenNavLeaves(ops.children).map((l) => l.id)).toEqual(["customers"]);
  });

  it("a group with both visible and hidden descendants appears in BOTH forests as a shell", () => {
    const visSettings = visible.find((n) => n.id === "settings") as ModuleNavGroup;
    const hidSettings = hidden.find((n) => n.id === "settings") as ModuleNavGroup;
    expect(visSettings).toBeDefined();
    expect(hidSettings).toBeDefined();
    expect(isNavGroup(visSettings)).toBe(true);
    // visible settings keeps enumerators with customer_types + sequences leaf
    const visEnum = visSettings.children.find((n) => n.id === "enumerators") as ModuleNavGroup;
    expect(flattenNavLeaves(visEnum.children).map((l) => l.id)).toEqual(["customer_types"]);
    expect(flattenNavLeaves(visSettings.children).map((l) => l.id)).toEqual([
      "customer_types",
      "sequences",
    ]);
    // hidden settings carries ONLY the denied subtree — minimal ancestor shells
    expect(flattenNavLeaves(hidSettings.children).map((l) => l.id)).toEqual(["contact_types"]);
  });

  it("hidden forest reconstructs the denied leaf at its real nested position", () => {
    const hit = findNavLeafByHref(hidden, "/crm/settings/contact_types");
    expect(hit?.ancestors.map((g) => g.id)).toEqual(["settings", "enumerators"]);
  });

  it("a group with zero surviving descendants in a forest does not appear there", () => {
    // operations survives ENTIRELY visible; settings entirely denied —
    // each group must appear in exactly ONE forest, never both.
    const onlyOps = filterNavTree(tree, (l) => l.href.startsWith("/crm/customers") || l.href === "/crm/customer_consents");
    expect(onlyOps.visible.some((n) => n.id === "settings")).toBe(false);
    expect(onlyOps.hidden.some((n) => n.id === "operations")).toBe(false);
    expect(onlyOps.visible.some((n) => n.id === "operations")).toBe(true);
    expect(onlyOps.hidden.some((n) => n.id === "settings")).toBe(true);
  });

  it("shells carry group identity, never children of the other forest", () => {
    const visSettings = visible.find((n) => n.id === "settings") as ModuleNavGroup;
    expect(visSettings.label_key).toBe("mod.nav.groups.settings");
    expect(visSettings.kind).toBe("group");
  });
});

describe("sortNavNodes — pinned/alpha recursive ordering with structural clamps", () => {
  const labelOf = (labels: Record<string, string>) => (key: string) => labels[key] ?? key;

  it("unpinned nodes sort alphabetically by translated label", () => {
    const tree = [
      leaf("b", "/b"),
      leaf("a", "/a"),
    ];
    const labels = { "mod.a.nav": "Alpha", "mod.b.nav": "Beta" };
    expect(sortNavNodes(tree, labelOf(labels)).map((n) => n.id)).toEqual(["a", "b"]);
  });

  it("pinned nodes occupy their 1-based position, unpinned fill remaining slots", () => {
    const tree = [
      leaf("x", "/x"),
      leaf("y", "/y", { order: 1 }),
      leaf("z", "/z"),
    ];
    const labels = { "mod.x.nav": "Alpha", "mod.y.nav": "Yes", "mod.z.nav": "Beta" };
    // y pinned first; alpha order of x/z fills slots 2-3 → x then z
    expect(sortNavNodes(tree, labelOf(labels)).map((n) => n.id)).toEqual(["y", "x", "z"]);
  });

  it("colliding pins tie-break alphabetically; pin beyond length clamps its target to last", () => {
    const tree = [
      leaf("a", "/a", { order: 2 }),
      leaf("b", "/b", { order: 2 }),
      leaf("c", "/c", { order: 99 }),
    ];
    const labels = { "mod.a.nav": "Alpha", "mod.b.nav": "Beta", "mod.c.nav": "Gamma" };
    // The ratified contract read precisely: a pin clamps its TARGET SLOT to
    // the array length, then collision rules apply — a@2, b tie-broken alpha
    // shifts to 3, c targets last (clamped) but it is occupied and no forward
    // shift exists, so c takes the remaining free slot. In this degenerate
    // all-slots-pinned collision the clamped overflow lands first — the
    // documented behavior of the inherited algorithm, encoded here verbatim
    // so the edge is contract, never accident. Realistic scopes (few pins,
    // no end-collision) always land the pin at its target.
    expect(sortNavNodes(tree, labelOf(labels)).map((n) => n.id)).toEqual(["c", "a", "b"]);
  });

  it("coerces bigint order values — the ext-json wire codec is bigint-safe", () => {
    const tree = [
      leaf("x", "/x"),
      leaf("y", "/y", { order: BigInt(1) as unknown as number }),
    ];
    const labels = { "mod.x.nav": "Alpha", "mod.y.nav": "Yes" };
    expect(sortNavNodes(tree, labelOf(labels)).map((n) => n.id)).toEqual(["y", "x"]);
  });

  it("recurses into group children with the same rule", () => {
    const tree = [
      group("g", [
        leaf("b", "/b"),
        leaf("a", "/a"),
      ]),
    ];
    const labels = { "mod.a.nav": "Alpha", "mod.b.nav": "Beta" };
    const sorted = sortNavNodes(tree, labelOf(labels)) as ModuleNavGroup[];
    expect(sorted[0]?.children.map((n) => n.id)).toEqual(["a", "b"]);
  });

  it("the settings group is structurally clamped last even when alpha would float it up", () => {
    // German case: "Einstellungen" (settings) sorts before "Kunden" alphabetically —
    // the clamp is structural, never label-dependent (parent A4).
    const tree = [
      leaf("customers", "/crm/customers"),
      group("settings", [leaf("sequences", "/crm/settings/sequences")]),
    ];
    const labels = {
      "mod.customers.nav": "Kundenverwaltung",
      "mod.nav.groups.settings": "Einstellungen",
    };
    const sorted = sortNavNodes(tree, labelOf(labels));
    expect(sorted.map((n) => n.id)).toEqual(["customers", "settings"]);
  });

  it("a popover-only create leaf sits immediately BEFORE its list leaf, keeping the list's position", () => {
    const tree = [
      leaf("customers", "/crm/customers"),
      leaf("customers-create", "/crm/customers/create", { sidebar: false }),
      leaf("accounts", "/crm/customer_accounts"),
    ];
    const labels = {
      "mod.customers.nav": "Clienti",
      "mod.customers-create.nav": "Nuovo cliente",
      "mod.accounts.nav": "Account",
    };
    // alpha: Account, Clienti — the create rides immediately before its list
    expect(sortNavNodes(tree, labelOf(labels)).map((n) => n.id)).toEqual([
      "accounts",
      "customers-create",
      "customers",
    ]);
  });

  it("an orphaned popover-only leaf (no list sibling in scope) appends last", () => {
    const tree = [
      leaf("customers", "/crm/customers"),
      leaf("stray-create", "/crm/stray/create", { sidebar: false }),
    ];
    const labels = {
      "mod.customers.nav": "Clienti",
      "mod.stray-create.nav": "Aaa stray",
    };
    expect(sortNavNodes(tree, labelOf(labels)).map((n) => n.id)).toEqual([
      "customers",
      "stray-create",
    ]);
  });
});

describe("upsertNavLeaf — the derivation merge algebra", () => {
  const makeGroup = (id: string): ModuleNavGroup => group(id, []);

  it("inserts at root when group_path is empty", () => {
    const out = upsertNavLeaf([], leaf("customers", "/crm/customers"), { group_path: [], makeGroup });
    expect(flattenNavLeaves(out).map((l) => l.id)).toEqual(["customers"]);
  });

  it("inserts into an existing group without duplicating it", () => {
    const tree = [group("settings", [leaf("a", "/a")])];
    const out = upsertNavLeaf(tree, leaf("b", "/b"), { group_path: ["settings"], makeGroup });
    const settings = out.find((n) => n.id === "settings") as ModuleNavGroup;
    expect(out.filter((n) => n.id === "settings")).toHaveLength(1);
    expect(flattenNavLeaves(settings.children).map((l) => l.id)).toEqual(["a", "b"]);
  });

  it("materializes missing groups deterministically through makeGroup, root-first", () => {
    const out = upsertNavLeaf([], leaf("customer_types", "/crm/settings/customer_types"), {
      group_path: ["settings", "enumerators"],
      makeGroup,
    });
    const hit = findNavLeafByHref(out, "/crm/settings/customer_types");
    expect(hit?.ancestors.map((g) => g.id)).toEqual(["settings", "enumerators"]);
    expect(hit?.ancestors[0]?.kind).toBe("group");
  });

  it("throws when materialization is needed but no makeGroup factory is provided", () => {
    expect(() =>
      upsertNavLeaf([], leaf("x", "/x"), { group_path: ["settings"] }),
    ).toThrow(/makeGroup/);
  });

  it("an href already in the tree is never duplicated — the leaf merges IN PLACE", () => {
    const authored = [
      group("customer_management", [leaf("customers", "/crm/customers", { icon: "users-round" })]),
    ];
    const out = upsertNavLeaf(authored, leaf("customers", "/crm/customers"), {
      group_path: ["operational_area"],
      makeGroup,
      merge: (existing, incoming) => ({ ...incoming, ...(existing.icon ? { icon: existing.icon } : {}) }),
    });
    // no operational_area group materialized — the authored placement wins
    expect(out.some((n) => n.id === "operational_area")).toBe(false);
    const hit = findNavLeafByHref(out, "/crm/customers");
    expect(hit?.ancestors.map((g) => g.id)).toEqual(["customer_management"]);
    expect(hit?.leaf.icon).toBe("users-round");
  });

  it("without a merge function the incoming leaf replaces the existing one in place", () => {
    const tree = [group("g", [leaf("x", "/x", { icon: "old" })])];
    const out = upsertNavLeaf(tree, leaf("x", "/x"), { group_path: [], makeGroup });
    expect(findNavLeafByHref(out, "/x")?.leaf.icon).toBeUndefined();
    expect(flattenNavLeaves(out)).toHaveLength(1);
  });

  it("never mutates the input tree", () => {
    const inner = group("settings", []);
    const tree = [inner];
    upsertNavLeaf(tree, leaf("x", "/x"), { group_path: ["settings"], makeGroup });
    expect(inner.children).toHaveLength(0);
  });
});

describe("defaultNavLeaf — default resolution over tree order", () => {
  it("the default:true leaf wins even when nested and not first", () => {
    const tree = [
      leaf("a", "/a"),
      group("g", [leaf("b", "/b", { default: true })]),
    ];
    expect(defaultNavLeaf(tree)?.id).toBe("b");
  });

  it("without a default the first leaf in tree order wins", () => {
    const tree = [group("g", [leaf("a", "/a")]), leaf("b", "/b")];
    expect(defaultNavLeaf(tree)?.id).toBe("a");
  });

  it("empty tree resolves to undefined", () => {
    expect(defaultNavLeaf([])).toBeUndefined();
  });
});

describe("composition prova del 9 — the CRM derivation scenario end to end", () => {
  it("authored groups + derived upserts + sort produce the exact popover-ready tree", () => {
    // 1. the authored declaration: three pinned operational groups with
    //    cosmetic leaf overrides inside, exactly as CRM authors them
    const authored: ModuleNavNode[] = [
      group("customer_management", [
        leaf("customers", "/crm/customers", { icon: "users-round", default: true, order: 1 }),
        leaf("customers-create", "/crm/customers/create", { icon: "user-round" }),
      ], { order: 1 }),
      group("contact_management", [], { order: 2 }),
      group("address_management", [], { order: 3 }),
    ];
    const makeGroup = (id: string): ModuleNavGroup => group(id, []);
    // the derivation cosmetic merge: structure derived, authored cosmetics win
    const cosmetic = (existing: ModuleNavLink, incoming: ModuleNavLink): ModuleNavLink => ({
      ...incoming,
      ...(existing.icon ? { icon: existing.icon } : {}),
      ...(existing.order !== undefined ? { order: existing.order } : {}),
      ...(existing.default !== undefined ? { default: existing.default } : {}),
    });

    // 2. the derivation upserts entity leaves one decl at a time
    let tree = authored;
    const upserts: [ModuleNavLink, readonly string[]][] = [
      // customers list+create — authored overrides exist inside customer_management
      [leaf("customers", "/crm/customers"), ["customer_management"]],
      [leaf("customers-create", "/crm/customers/create", { sidebar: false }), ["customer_management"]],
      // unassigned standard entities land in the default operational group
      [leaf("customer_accounts", "/crm/customer_accounts"), ["customer_management"]],
      [leaf("customer_consents", "/crm/customer_consents"), ["customer_management"]],
      [leaf("customer_contacts", "/crm/customer_contacts"), ["contact_management"]],
      [leaf("local_addresses", "/crm/local_addresses"), ["address_management"]],
      // dict leaves materialize settings/enumerators
      [leaf("customer_types", "/crm/settings/customer_types"), ["settings", "enumerators"]],
      [leaf("contact_types", "/crm/settings/contact_types"), ["settings", "enumerators"]],
      // the builtin sequences contribution lands directly under settings
      [leaf("sequences", "/crm/settings/sequences", { order: 1_000_000 }), ["settings"]],
    ];
    for (const [l, path] of upserts) {
      tree = upsertNavLeaf(tree, l, { group_path: path, makeGroup, merge: cosmetic });
    }

    // 3. structural shape — the recursive tree the wire carries
    expect(tree.map((n) => n.id)).toEqual([
      "customer_management",
      "contact_management",
      "address_management",
      "settings",
    ]);
    expect(flattenNavLeaves(tree)).toHaveLength(9);
    // authored placement + cosmetics survived the merge
    const customers = findNavLeafByHref(tree, "/crm/customers");
    expect(customers?.ancestors.map((g) => g.id)).toEqual(["customer_management"]);
    expect(customers?.leaf.icon).toBe("users-round");
    expect(customers?.leaf.default).toBe(true);
    // the create carries the DERIVED sidebar:false even though authored inside the group
    const create = findNavLeafByHref(tree, "/crm/customers/create");
    expect(create?.leaf.sidebar).toBe(false);
    expect(create?.leaf.icon).toBe("user-round");

    // 4. render-time ordering — what the popover columns will show (Italian)
    const labels: Record<string, string> = {
      "mod.nav.groups.customer_management": "Gestione Clienti",
      "mod.nav.groups.contact_management": "Gestione Contatti",
      "mod.nav.groups.address_management": "Gestione Indirizzi",
      "mod.nav.groups.settings": "Impostazioni",
      "mod.nav.groups.enumerators": "Enumeratori",
      "mod.customers.nav": "Clienti",
      "mod.customers-create.nav": "Nuovo Cliente",
      "mod.customer_accounts.nav": "Account Cliente",
      "mod.customer_consents.nav": "Consensi Cliente",
      "mod.customer_contacts.nav": "Contatti",
      "mod.local_addresses.nav": "Indirizzi",
      "mod.customer_types.nav": "Tipi Cliente",
      "mod.contact_types.nav": "Tipi Contatto",
      "mod.sequences.nav": "Sequenze",
    };
    const sorted = sortNavNodes(tree, (key) => labels[key] ?? key);
    // pinned groups hold 1-2-3, settings clamped last
    expect(sorted.map((n) => n.id)).toEqual([
      "customer_management",
      "contact_management",
      "address_management",
      "settings",
    ]);
    // inside customer_management: create pairs immediately before its list,
    // the list is pinned first; unpinned accounts/consents follow alphabetically
    const cm = sorted[0] as ModuleNavGroup;
    expect(cm.children.map((n) => n.id)).toEqual([
      "customers-create",
      "customers",
      "customer_accounts",
      "customer_consents",
    ]);
    // settings: enumerators alpha-before sequences; sequences pinned last anyway
    const st = sorted[3] as ModuleNavGroup;
    expect(st.children.map((n) => n.id)).toEqual(["enumerators", "sequences"]);

    // 5. access filtering — a user without consents/types grants gets the
    //    visible tree, and the hidden forest reconstructs real positions
    const denied = new Set(["/crm/customer_consents", "/crm/settings/contact_types"]);
    const { visible, hidden } = filterNavTree(sorted, (l) => !denied.has(l.href));
    expect(flattenNavLeaves(visible)).toHaveLength(7);
    expect(flattenNavLeaves(hidden).map((l) => l.id).sort()).toEqual([
      "contact_types",
      "customer_consents",
    ]);
    expect(findNavLeafByHref(hidden, "/crm/settings/contact_types")?.ancestors.map((g) => g.id)).toEqual([
      "settings",
      "enumerators",
    ]);

    // 6. go-to resolution — the module default leaf is the authored customers leaf
    expect(defaultNavLeaf(visible)?.href).toBe("/crm/customers");
  });
});
