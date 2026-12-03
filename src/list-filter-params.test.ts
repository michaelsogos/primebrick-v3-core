import { describe, expect, it } from "vitest";
import { appendListFilterParams } from "./list-filter-params.js";

describe("appendListFilterParams — null-test operators", () => {
  it("IS NULL serializes verbatim op with NO value param — never skipped as valueless", () => {
    const params = new URLSearchParams();
    const next = appendListFilterParams(params, {
      advancedFilters: [{ id: "f1", field: "deleted_at", operator: "IS NULL", value: undefined }],
    });
    expect(next).toBe(1);
    expect(params.get("filters[0][field]")).toBe("deleted_at");
    expect(params.get("filters[0][op]")).toBe("IS NULL");
    expect(params.get("filters[0][value]")).toBeNull();
  });

  it("IS NOT NULL serializes verbatim op with NO value param", () => {
    const params = new URLSearchParams();
    appendListFilterParams(params, {
      advancedFilters: [{ id: "f1", field: "deleted_at", operator: "IS NOT NULL", value: undefined }],
    });
    expect(params.get("filters[0][op]")).toBe("IS NOT NULL");
    expect(params.get("filters[0][value]")).toBeNull();
  });

  it("null tests survive even when a stray value is present (the wire never carries it)", () => {
    const params = new URLSearchParams();
    appendListFilterParams(params, {
      advancedFilters: [{ id: "f1", field: "deleted_at", operator: "IS NULL", value: "noise" }],
    });
    expect(params.get("filters[0][op]")).toBe("IS NULL");
    expect(params.get("filters[0][value]")).toBeNull();
  });

  it("other valueless operators are still skipped (unchanged behavior)", () => {
    const params = new URLSearchParams();
    const next = appendListFilterParams(params, {
      advancedFilters: [{ id: "f1", field: "name", operator: "contains", value: "" }],
    });
    expect(next).toBe(0);
    expect(params.get("filters[0][op]")).toBeNull();
  });
});
