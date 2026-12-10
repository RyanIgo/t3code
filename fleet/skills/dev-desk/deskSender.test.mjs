// #86: the desk command refuses to act as any chat but the one T3 runs it in.
import * as NodeChildProcess from "node:child_process";

import { describe, expect, it } from "vite-plus/test";

const DESK = new URL("./desk.mjs", import.meta.url).pathname;
const OWN = "thread:helper-chat-0002";

const run = (args) =>
  NodeChildProcess.spawnSync(process.execPath, [DESK, ...args], {
    encoding: "utf8",
    // An unreachable hub: a refusal must come before any call.
    env: { ...process.env, T3CODE_THREAD_ID: OWN, T3_FLEET_HUB_URL: "http://127.0.0.1:9" },
  });

describe("#86: the desk acts only as its own chat", () => {
  it("refuses --as naming another chat", () => {
    const result = run([
      "items",
      "note",
      "1",
      "x",
      "--chat",
      "thread:dev-thread-0001",
      "--as",
      "thread:dev-thread-0001",
    ]);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/A chat acts only as itself/);
  });

  it("still writes to another chat's items as itself (it gets as far as the hub)", () => {
    const result = run(["items", "note", "1", "x", "--chat", "thread:dev-thread-0001"]);
    expect(result.stderr).not.toMatch(/acts only as itself/);
    expect(result.stderr).toMatch(/Couldn't reach the fleet hub/);
  });

  it("takes --as naming itself", () => {
    const result = run([
      "items",
      "note",
      "1",
      "x",
      "--chat",
      "thread:dev-thread-0001",
      "--as",
      OWN,
    ]);
    expect(result.stderr).not.toMatch(/acts only as itself/);
  });
});
