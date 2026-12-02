import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";

import { isTailnetUrl, pingApp } from "./appPing.mjs";

NodeTest.test("only tailnet app addresses are pinged", () => {
  NodeAssert.equal(isTailnetUrl("https://rigo-hp.tail0392d7.ts.net:5173/"), true);
  NodeAssert.equal(isTailnetUrl("http://100.101.2.3:3000"), true);
  NodeAssert.equal(isTailnetUrl("http://localhost:2000"), false);
  NodeAssert.equal(isTailnetUrl("http://100.20.2.3"), false);
  NodeAssert.equal(isTailnetUrl("https://example.com"), false);
  NodeAssert.equal(isTailnetUrl("file:///etc/passwd"), false);
});

NodeTest.test("any answer is online; a failed fetch is offline", async () => {
  const up = await pingApp("http://x.ts.net", {
    fetchImpl: async () => new Response("", { status: 500 }),
  });
  NodeAssert.deepEqual(up, { online: true, status: 500 });
  const down = await pingApp("http://x.ts.net", {
    fetchImpl: async () => {
      throw new Error("ECONNREFUSED");
    },
  });
  NodeAssert.deepEqual(down, { online: false });
});
