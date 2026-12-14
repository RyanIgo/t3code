// @effect-diagnostics nodeBuiltinImport:off - writes real key files in a temp folder.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  chatHubToken,
  ensureMachineKey,
  HUB_TOKEN_ENV,
  hubTokenEnvironment,
  machineKeyPath,
  MACHINE_KEY_FILE_ENV,
  readMachineKey,
  resetMachineKeyCache,
  withHubToken,
} from "./fleetChatToken.ts";
import * as HostProcess from "./HostProcess.ts";

const FAKE_KEY = "fake-machine-key-for-tests-only-000000000000000";
const tempKeyFile = () =>
  NodePath.join(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "fleet-key-")),
    "dir",
    "machine-key",
  );

afterEach(() => resetMachineKeyCache());

describe("fleet chat tokens (#88)", () => {
  it("derives the same token as the hub (HMAC-SHA256 of the chat id, base64url)", () => {
    const expected = NodeCrypto.createHmac("sha256", FAKE_KEY)
      .update("t3-fleet-chat:v1:thread-1")
      .digest("base64url");
    expect(chatHubToken(FAKE_KEY, "thread-1")).toBe(expected);
    expect(chatHubToken(FAKE_KEY, "thread-1")).toHaveLength(43);
    expect(chatHubToken(FAKE_KEY, "thread-2")).not.toBe(expected);
  });

  it("makes the key once, readable by its user only, and keeps it", () => {
    const file = tempKeyFile();
    expect(readMachineKey(file)).toBeNull();
    const key = ensureMachineKey(file);
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    resetMachineKeyCache();
    expect(ensureMachineKey(file)).toBe(key);
  });

  it.skipIf(HostProcess.Platform.defaultValue() === "win32")(
    "writes the key readable by its user only",
    () => {
      const file = tempKeyFile();
      ensureMachineKey(file);
      expect(NodeFS.statSync(file).mode & 0o777).toBe(0o600);
    },
  );

  it("ignores a file that is not a key", () => {
    const file = tempKeyFile();
    NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
    NodeFS.writeFileSync(file, "short\n");
    expect(readMachineKey(file)).toBeNull();
    expect(hubTokenEnvironment("thread-1", file)).toEqual({});
  });

  it("gives a chat its own token and drops one inherited from another chat", () => {
    const file = tempKeyFile();
    NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
    NodeFS.writeFileSync(file, `${FAKE_KEY}\n`);
    const environment = withHubToken(
      { PATH: "/bin", [HUB_TOKEN_ENV]: "someone-elses" },
      "thread-1",
      file,
    );
    expect(environment).toEqual({
      PATH: "/bin",
      [HUB_TOKEN_ENV]: chatHubToken(FAKE_KEY, "thread-1"),
    });
  });

  it("adds no token on a machine without a key, and still drops an inherited one", () => {
    const file = tempKeyFile();
    expect(
      withHubToken({ PATH: "/bin", [HUB_TOKEN_ENV]: "someone-elses" }, "thread-1", file),
    ).toEqual({
      PATH: "/bin",
    });
  });

  it("reads the key file location from T3_FLEET_MACHINE_KEY_FILE", () => {
    expect(machineKeyPath({ [MACHINE_KEY_FILE_ENV]: "/tmp/x/machine-key" })).toBe(
      "/tmp/x/machine-key",
    );
    expect(machineKeyPath({})).toMatch(/\.config[\\/]t3-fleet[\\/]machine-key$/);
  });
});
