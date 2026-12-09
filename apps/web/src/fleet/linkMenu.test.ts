import { expect, it } from "vite-plus/test";

import { menuLinkUrl } from "./linkMenu";

it("offers the link menu on this app's own links only (#34)", () => {
  const origin = "https://hub.example.ts.net";
  expect(menuLinkUrl("/hub/repos?path=%2Ffleet%2Fproject%3Fapp%3DA", origin)).toBe(
    `${origin}/hub/repos?path=%2Ffleet%2Fproject%3Fapp%3DA`,
  );
  expect(menuLinkUrl(`${origin}/a/b3f2df8e99e0`, origin)).toBe(`${origin}/a/b3f2df8e99e0`);
  expect(menuLinkUrl("https://github.com/x/y", origin)).toBeNull();
  expect(menuLinkUrl("#top", origin)).toBeNull();
  expect(menuLinkUrl("mailto:a@b.c", origin)).toBeNull();
  expect(menuLinkUrl(null, origin)).toBeNull();
});
