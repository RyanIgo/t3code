import { expect, it } from "vite-plus/test";

import { isTailnetUrl, pingApp } from "./appPing.mjs";

it("only pings tailnet app addresses", () => {
  expect(isTailnetUrl("https://rigo-hp.tail0392d7.ts.net:5173/")).toBe(true);
  expect(isTailnetUrl("http://100.101.2.3:3000")).toBe(true);
  expect(isTailnetUrl("http://localhost:2000")).toBe(false);
  expect(isTailnetUrl("http://100.20.2.3")).toBe(false);
  expect(isTailnetUrl("https://example.com")).toBe(false);
  expect(isTailnetUrl("file:///etc/passwd")).toBe(false);
});

it("counts any answer as online and a failed fetch as offline", async () => {
  const up = await pingApp("http://x.ts.net", {
    fetchImpl: async () => new Response("", { status: 500 }),
  });
  expect(up).toEqual({ online: true, status: 500 });
  const down = await pingApp("http://x.ts.net", {
    fetchImpl: async () => {
      throw new Error("ECONNREFUSED");
    },
  });
  expect(down).toEqual({ online: false });
});

// regression: Tailscale serve answers 502 for an app that is not running; the bar said Online.
it("counts a proxy's gateway error as offline", async () => {
  for (const status of [502, 503, 504]) {
    const result = await pingApp("https://x.ts.net:8471", {
      fetchImpl: async () => new Response("", { status }),
    });
    expect(result).toEqual({ online: false, status });
  }
});
