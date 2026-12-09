import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import {
  ALERT_GAP_MS,
  cleanSubscription,
  loadVapid,
  planAlert,
  vapidAuthorization,
} from "./push.mjs";

describe("phone alerts (#55)", () => {
  it("alerts on a new need, at most once per gap, never on what it already showed", () => {
    let plan = planAlert(null, ["a"], 0);
    expect(plan.send).toBe(false);
    plan = planAlert(plan.state, ["a"], 1000);
    expect(plan.send).toBe(false);
    plan = planAlert(plan.state, ["a", "b"], ALERT_GAP_MS + 1000);
    expect(plan.send).toBe(true);
    plan = planAlert(plan.state, ["a", "b", "c"], ALERT_GAP_MS + 2000);
    expect(plan.send).toBe(false);
    expect(plan.state.pending).toBe(true);
    plan = planAlert(plan.state, ["a", "b", "c"], 2 * ALERT_GAP_MS + 2000);
    expect(plan.send).toBe(true);
  });

  it("signs a VAPID header the push service can check", () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "push-"));
    const vapid = loadVapid(dir);
    expect(loadVapid(dir).publicKey).toBe(vapid.publicKey);
    const header = vapidAuthorization(vapid, "https://push.example.com/abc", "https://hub.example");
    const [, token, key] = /^vapid t=(\S+), k=(\S+)$/.exec(header);
    expect(key).toBe(vapid.publicKey);
    const [head, claims, signature] = token.split(".");
    expect(JSON.parse(Buffer.from(claims, "base64url").toString())).toMatchObject({
      aud: "https://push.example.com",
      sub: "https://hub.example",
    });
    const raw = Buffer.from(vapid.publicKey, "base64url");
    const publicKey = NodeCrypto.createPublicKey({
      key: {
        kty: "EC",
        crv: "P-256",
        x: raw.subarray(1, 33).toString("base64url"),
        y: raw.subarray(33).toString("base64url"),
      },
      format: "jwk",
    });
    expect(
      NodeCrypto.verify(
        "sha256",
        Buffer.from(`${head}.${claims}`),
        { key: publicKey, dsaEncoding: "ieee-p1363" },
        Buffer.from(signature, "base64url"),
      ),
    ).toBe(true);
  });

  it("keeps only https subscriptions", () => {
    expect(cleanSubscription({ endpoint: "https://web.push.apple.com/x" })?.endpoint).toBe(
      "https://web.push.apple.com/x",
    );
    expect(cleanSubscription({ endpoint: "http://x" })).toBeNull();
  });
});
