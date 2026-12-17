// A preview hub never opens the production database, and the release step migrates only before
// the switch. The preview here has HUB_STORE=pg and a database address: a local
// listener that counts connection attempts, which must stay at zero.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterAll, describe, expect, it } from "vite-plus/test";

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = NodeNet.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

const LOGIN = { "tailscale-user-login": "rigo@example.com" };
const cleanup = [];
afterAll(() => {
  for (const step of cleanup) step();
});

describe("a preview hub with HUB_STORE=pg and a database address", () => {
  it("runs SQLite and never connects to the database", async () => {
    let attempts = 0;
    const database = NodeNet.createServer((socket) => {
      attempts += 1;
      socket.destroy();
    });
    await new Promise((resolve) => database.listen(0, "127.0.0.1", resolve));
    cleanup.push(() => database.close());
    const data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-172-"));
    cleanup.push(() => NodeFS.rmSync(data, { recursive: true, force: true }));
    const port = await freePort();
    const hub = NodeChildProcess.spawn(
      process.execPath,
      [new URL("./server.mjs", import.meta.url).pathname],
      {
        env: {
          ...process.env,
          HUB_ENV: "preview",
          HUB_PORT: String(port),
          HUB_CONNECTOR_PORT: String(await freePort()),
          HUB_DATA: data,
          HUB_WEB: data,
          HUB_OWNERS: "rigo@example.com",
          HUB_GITHUB_TOKEN: "",
          HUB_CHAT_TOKENS: "off",
          HUB_STORE: "pg",
          HUB_DATABASE_URL: `postgres://fleet_hub@127.0.0.1:${database.address().port}/fleet_hub`,
          HUB_PG_SSL: "off",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    cleanup.push(() => hub.kill());
    let output = "";
    await new Promise((resolve, reject) => {
      const take = (chunk) => {
        output += chunk;
        if (output.includes("hub listening")) resolve();
      };
      hub.stdout.on("data", take);
      hub.stderr.on("data", take);
      hub.once("exit", (code) => reject(new Error(`hub exited (${code}):\n${output}`)));
    });
    const status = await (
      await fetch(`http://127.0.0.1:${port}/fleet/status`, { headers: LOGIN })
    ).json();
    expect(status.store).toMatchObject({ mode: "sqlite", readOnly: false });
    expect(output).toContain('"message":"notes store","mode":"sqlite"');
    expect(attempts).toBe(0);
  });
});

describe("the release step", () => {
  const script = NodeFS.readFileSync(new URL("../deploy-hub.sh", import.meta.url), "utf8");
  const at = (text) => {
    const index = script.indexOf(text);
    expect(index, text).toBeGreaterThan(-1);
    return index;
  };

  it("installs packages and migrates (only when needed) before switching, stopping on a failure", () => {
    const install = at("npm ci --omit=dev");
    const migrate = at("node migrate.mjs up-if-needed");
    const switching = at('echo "Switching to the new release…"');
    expect(install).toBeLessThan(migrate);
    expect(migrate).toBeLessThan(switching);
    // A failed migration exits before the switch: the running release keeps serving.
    expect(script.slice(migrate, switching)).toMatch(
      /\|\| \{ echo "Migrations failed on \$host; the running release is unchanged\." >&2; exit 1; \}/,
    );
    // With the hub's Doppler config, which holds HUB_DATABASE_URL and HUB_DATABASE_CA_CERT.
    expect(script.slice(install, switching)).toContain(
      "doppler run -- node migrate.mjs up-if-needed",
    );
    expect(script).toContain('cp "$repo_root"/fleet/hub/migrations/*.sql "$out_dir/migrations/"');
  });

  it("sets the service's limits before the restart: no core dump, no swapping", () => {
    const limits = at("t3-fleet-hub.service.d/limits.conf");
    const restart = at("systemctl --user restart t3-fleet-hub");
    expect(limits).toBeLessThan(restart);
    expect(script.slice(limits, restart)).toContain("systemctl --user daemon-reload");
    const conf = NodeFS.readFileSync(new URL("./service-limits.conf", import.meta.url), "utf8");
    // 0 doesn't stop a core piped to a crash reporter; exactly 1 does.
    expect(conf).toMatch(/^LimitCORE=1$/m);
    expect(conf).toMatch(/^MemorySwapMax=0$/m);
  });

  it("the migrations verify TLS against HUB_DATABASE_CA_CERT", async () => {
    const { parseEnv } = await import("./migrate.mjs");
    const ca = "-----BEGIN CERTIFICATE-----\nMIIBmadeup\n-----END CERTIFICATE-----";
    const remote = "postgresql://fleet_hub:pw@db.example.com:25060/fleet_hub?sslmode=require";
    expect(() => parseEnv({ HUB_DATABASE_URL: remote })).toThrow(/HUB_DATABASE_CA_CERT/);
    expect(parseEnv({ HUB_DATABASE_URL: remote, HUB_DATABASE_CA_CERT: ca }).ssl).toEqual({
      ca,
      rejectUnauthorized: true,
    });
  });
});

describe("the preview script", () => {
  const script = NodeFS.readFileSync(new URL("../dev-review.sh", import.meta.url), "utf8");
  it("takes the store export into SQLite and gives the preview hub no database settings", () => {
    expect(script).toContain('"$hub_url/fleet/store-export"');
    expect(script).toContain('storeRestore.mjs" sqlite "$export" "$into/hub.sqlite.incoming"');
    expect(script).toMatch(
      /HUB_ENV=preview HUB_STORE=sqlite HUB_DATABASE_URL= HUB_DATABASE_CA_CERT= /,
    );
  });
});
