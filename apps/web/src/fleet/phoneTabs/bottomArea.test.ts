import { describe, expect, it } from "vite-plus/test";

import { claimBottom } from "./bottomArea";

function fakeRoot() {
  const attributes = new Map<string, string>();
  const properties = new Map<string, string>();
  return {
    attributes,
    properties,
    getAttribute: (name: string) => attributes.get(name) ?? null,
    setAttribute: (name: string, value: string) => void attributes.set(name, value),
    removeAttribute: (name: string) => void attributes.delete(name),
    style: {
      setProperty: (name: string, value: string | null) => void properties.set(name, value ?? ""),
      removeProperty: (name: string) => {
        properties.delete(name);
        return "";
      },
    },
  };
}

describe("claimBottom", () => {
  it("names the owner and its height, and takes both back on release", () => {
    const root = fakeRoot();
    const release = claimBottom("tabbar", "var(--fleet-tabbar-height)", root);
    expect(root.attributes.get("data-fleet-bottom")).toBe("tabbar");
    expect(root.properties.get("--fleet-bottom-height")).toBe("var(--fleet-tabbar-height)");
    release();
    expect(root.attributes.size).toBe(0);
    expect(root.properties.size).toBe(0);
  });

  it("leaves a newer owner's claim alone when an older one lets go", () => {
    const root = fakeRoot();
    const tabbar = claimBottom("tabbar", "56px", root);
    claimBottom("composer", "120px", root);
    tabbar();
    expect(root.attributes.get("data-fleet-bottom")).toBe("composer");
    expect(root.properties.get("--fleet-bottom-height")).toBe("120px");
  });
});
