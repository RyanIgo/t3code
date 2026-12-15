import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterAll, describe, expect, it } from "vite-plus/test";

// fleet/hub-host.sh with a stand-in ssh: the alias answers, or it doesn't (HP-ENVY).
const bin = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-host-"));
NodeFS.writeFileSync(
  NodePath.join(bin, "ssh"),
  '#!/usr/bin/env bash\n[[ "$*" == *" t3hub true" && "$ALIAS" == yes ]]\n',
  { mode: 0o755 },
);
const script = NodePath.join(import.meta.dirname, "hub-host.sh");
const hostFor = (given, alias) =>
  NodeChildProcess.execFileSync("bash", ["-c", `source "$0"; hub_ssh_host "$1"`, script, given], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, ALIAS: alias },
  }).trim();

afterAll(() => NodeFS.rmSync(bin, { recursive: true, force: true }));

describe("the hub's SSH address", () => {
  it.each([
    { name: "no t3hub alias here", given: "", alias: "no", host: "root@t3-hub" },
    { name: "the t3hub alias answers", given: "", alias: "yes", host: "t3hub" },
    { name: "an address given wins", given: "me@elsewhere", alias: "yes", host: "me@elsewhere" },
  ])("$name: $host", ({ given, alias, host }) => {
    expect(hostFor(given, alias)).toBe(host);
  });

  it("every fleet script that copies to or from the hub takes its default from hub-host.sh", () => {
    for (const name of ["build-server.sh", "dev-review.sh"]) {
      const text = NodeFS.readFileSync(NodePath.join(import.meta.dirname, name), "utf8");
      expect(text).toContain("hub_ssh_host");
      expect(text).not.toMatch(/(host|from)="t3hub"/);
    }
  });
});
