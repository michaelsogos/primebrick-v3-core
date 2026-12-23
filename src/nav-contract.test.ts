import { describe, expect, it } from "vitest";
import {
  SYSTEM_ROOT,
  SYSTEM_SETTINGS_GROUP_ID,
  SYSTEM_SETTINGS_GROUP_LABEL_KEY,
  RESERVED_NAV_GROUP_IDS,
} from "./page-route.js";
import type {
  ModuleNavContribution,
  ModuleNavDeclaration,
  ModuleNavGroup,
  ModuleNavLink,
  ModuleNavNode,
} from "./page-route.js";
import type { EntityMeta } from "./entity-meta.js";

/**
 * Contract spec for the recursive nav vocabulary — parent plan
 * `feature-nav-virtual-groups-redesign.md` Part B1. Core is types+constants:
 * the runtime evidence is the constant surface; the type evidence is
 * compile-time and is enforced by the typecheck gate that includes test
 * files — every negative probe carries a runtime anchor so the spec is
 * executable and repeatable, never a comment pretending to be a test.
 */

const leaf = (extra: Partial<ModuleNavLink> = {}): ModuleNavLink => ({
  id: "schedules",
  label_key: "job.schedules.nav",
  href: "/system/job/job-schedules",
  ...extra,
});

const group = (children: ModuleNavNode[], extra: Partial<ModuleNavGroup> = {}): ModuleNavGroup => ({
  kind: "group",
  id: "operations",
  label_key: "job.operations.nav",
  children,
  ...extra,
});

describe("structural constants — the platform-root vocabulary core owns", () => {
  it("SYSTEM_ROOT is the closed system root id", () => {
    expect(SYSTEM_ROOT).toBe("system");
  });

  it("SYSTEM_SETTINGS_GROUP_ID is the reserved global settings group", () => {
    expect(SYSTEM_SETTINGS_GROUP_ID).toBe("global_settings");
  });

  it("SYSTEM_SETTINGS_GROUP_LABEL_KEY is the shared structural label key", () => {
    expect(SYSTEM_SETTINGS_GROUP_LABEL_KEY).toBe("app.nav.global_settings");
  });

  it("RESERVED_NAV_GROUP_IDS is exactly settings/enumerators/operational_area", () => {
    expect([...RESERVED_NAV_GROUP_IDS]).toEqual(["settings", "enumerators", "operational_area"]);
  });

  it("RESERVED_NAV_GROUP_IDS is frozen — structural vocabulary is immutable", () => {
    expect(Object.isFrozen(RESERVED_NAV_GROUP_IDS)).toBe(true);
  });
});

describe("ModuleNavGroup / ModuleNavLink discrimination", () => {
  it("a leaf with href is a valid ModuleNavLink", () => {
    const l = leaf({ order: 1, default: true });
    expect(l.href).toBe("/system/job/job-schedules");
  });

  it("a group without href is a valid ModuleNavGroup and nests groups recursively", () => {
    const inner = group([leaf()]);
    const outer = group([inner, leaf()]);
    expect(outer.kind).toBe("group");
    expect(outer.children).toHaveLength(2);
  });

  it("groups accept pin order — ordering metadata is shared with leaves", () => {
    const g = group([leaf()], { order: 2, icon: "folder" });
    expect(g.order).toBe(2);
  });

  it("a leaf without href is rejected by the type contract", () => {
    // @ts-expect-error -- leaves REQUIRE href; a hrefless leaf is not a leaf
    const bad: ModuleNavLink = { id: "x", label_key: "x.y" };
    expect(bad.id).toBe("x");
  });

  it("a group carrying href is rejected — groups are virtual, never navigable", () => {
    const bad = {
      kind: "group",
      id: "operations",
      label_key: "job.operations.nav",
      children: [leaf()],
      // @ts-expect-error -- groups never carry href
      href: "/system/job",
    } satisfies ModuleNavGroup;
    expect(bad.id).toBe("operations");
  });

  it("a group carrying default is rejected — default is a leaf-only concept", () => {
    const bad = {
      kind: "group",
      id: "operations",
      label_key: "job.operations.nav",
      children: [leaf()],
      // @ts-expect-error -- groups never carry default
      default: true,
    } satisfies ModuleNavGroup;
    expect(bad.id).toBe("operations");
  });

  it("a group carrying sidebar is rejected — visibility is a leaf-only concept", () => {
    const bad = {
      kind: "group",
      id: "operations",
      label_key: "job.operations.nav",
      children: [leaf()],
      // @ts-expect-error -- groups never carry sidebar
      sidebar: false,
    } satisfies ModuleNavGroup;
    expect(bad.id).toBe("operations");
  });

  it("leaf nesting through children is retired — only groups nest", () => {
    const bad: ModuleNavLink = {
      id: "schedules",
      label_key: "job.schedules.nav",
      href: "/system/job/job-schedules",
      // @ts-expect-error -- ModuleNavLink no longer carries children
      children: [],
    };
    expect(bad.id).toBe("schedules");
  });

  it("ModuleNavNode is the closed union of leaf and group", () => {
    const nodes: ModuleNavNode[] = [leaf(), group([leaf()])];
    expect(nodes).toHaveLength(2);
  });
});

describe("ModuleNavDeclaration — recursive tree, no legacy siblings", () => {
  const decl = (extra: Partial<ModuleNavDeclaration> = {}): ModuleNavDeclaration => ({
    route_prefixes: ["/system/job"],
    access: "access.system.job",
    nav: [group([leaf({ default: true })])],
    ...extra,
  });

  it("nav is a recursive ModuleNavNode forest — groups at any depth", () => {
    const d = decl();
    expect(d.nav[0]?.kind).toBe("group");
  });

  it("default_operational_group is additive optional placement metadata", () => {
    const d = decl({ default_operational_group: "customer_management" });
    expect(d.default_operational_group).toBe("customer_management");
  });

  it("siblings is removed from the wire contract — the key does not exist on the type", () => {
    type NoSiblings = Extract<keyof ModuleNavDeclaration, "siblings"> extends never ? true : never;
    const assertion: NoSiblings = true;
    expect(assertion).toBe(true);
  });
});

describe("ModuleNavContribution — the core-owned relative builtin shape", () => {
  const contribution = (extra: Partial<ModuleNavContribution> = {}): ModuleNavContribution => ({
    group_path: ["settings"],
    leaf_id: "sequences",
    label_key: "crm.settings.nav.sequences",
    entity: "sequence",
    kind: "list",
    order: 1_000_000,
    ...extra,
  });

  it("carries group_path placement relative to the owner module tree", () => {
    const c = contribution();
    expect(c.group_path).toEqual(["settings"]);
    expect(c.leaf_id).toBe("sequences");
    expect(c.kind).toBe("list");
  });

  it("never carries the retired sibling_id side channel", () => {
    type NoSiblingId = Extract<keyof ModuleNavContribution, "sibling_id"> extends never ? true : never;
    const assertion: NoSiblingId = true;
    expect(assertion).toBe(true);
  });

  it("kind is the closed list|dict vocabulary", () => {
    const bad = {
      ...contribution(),
      // @ts-expect-error -- kind is closed: list | dict only
      kind: "tree",
    } satisfies ModuleNavContribution;
    expect(bad.leaf_id).toBe("sequences");
  });

  it("group_path is readonly — contributions are immutable wire values", () => {
    const c = contribution();
    const mutate = () => {
      // @ts-expect-error -- readonly arrays expose no mutating push
      c.group_path.push("enumerators");
    };
    expect(mutate).toBeTypeOf("function");
    expect(c.group_path).toEqual(["settings"]);
  });
});

describe("EntityMeta navigation placement metadata", () => {
  it("navigation.group_path is additive optional snake_case placement", () => {
    type Nav = NonNullable<EntityMeta["navigation"]>;
    const placement: Nav = { group_path: ["settings", "enumerators"] };
    expect(placement.group_path).toEqual(["settings", "enumerators"]);
  });
});
