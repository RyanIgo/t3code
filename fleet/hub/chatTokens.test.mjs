// #88: per-machine hub keys and per-chat tokens, the rules on their own. Fake keys only.
import * as NodeCrypto from "node:crypto";

import { describe, expect, it } from "vite-plus/test";

import {
  allowMachine,
  chatToken,
  chatTokenError,
  chatTokenOf,
  chatTokensOn,
  declineMachine,
  emptyKeys,
  enrollMachine,
  FLAG,
  machineKeyNeeds,
  machineKeyOf,
  pinChats,
} from "./chatTokens.mjs";

const KEY_A = "fake-key-machine-a-000000000000000000000000000";
const KEY_B = "fake-key-machine-b-000000000000000000000000000";
const AT = "2026-12-14T12:00:00.000Z";
const enrolled = (store, environmentId, key, policy = "first") =>
  enrollMachine(store, { environmentId, key, machine: environmentId, at: AT, policy });

describe("chatTokensOn (release flag 647b3619f620)", () => {
  const stage = (value) => ({ flags: { [FLAG]: { stage: value } } });
  it("is off at dev, on at me and everyone, off on a preview hub unless overridden", () => {
    expect(chatTokensOn({ flags: stage("dev") })).toBe(false);
    expect(chatTokensOn({ flags: stage("me") })).toBe(true);
    expect(chatTokensOn({ flags: stage("everyone") })).toBe(true);
    expect(chatTokensOn({ flags: null })).toBe(false);
    expect(chatTokensOn({ environment: "preview", flags: stage("everyone") })).toBe(false);
    expect(chatTokensOn({ environment: "preview", override: "on" })).toBe(true);
    expect(chatTokensOn({ flags: stage("everyone"), override: "off" })).toBe(false);
  });
});

describe("a chat's token", () => {
  it("is the HMAC-SHA256 of the chat id under its machine's key (as T3 computes it)", () => {
    const expected = NodeCrypto.createHmac("sha256", KEY_A)
      .update("t3-fleet-chat:v1:thread-1")
      .digest("base64url");
    expect(chatToken(KEY_A, "thread-1")).toBe(expected);
  });

  it("is read from x-t3-chat-token, and a machine key from a bearer header", () => {
    const token = chatToken(KEY_A, "thread-1");
    expect(chatTokenOf({ "x-t3-chat-token": ` ${token} ` })).toBe(token);
    expect(chatTokenOf({ "x-t3-chat-token": "short" })).toBeNull();
    expect(chatTokenOf({})).toBeNull();
    expect(machineKeyOf({ authorization: `Bearer ${KEY_A}` })).toBe(KEY_A);
    expect(machineKeyOf({ authorization: "Bearer short" })).toBeNull();
    expect(machineKeyOf({})).toBeNull();
  });
});

describe("enrolling a machine's key", () => {
  it("accepts a machine's first key on its own (policy first)", () => {
    const first = enrolled(emptyKeys(), "env-a", KEY_A);
    expect(first.status).toBe("enrolled");
    expect(enrolled(first.store, "env-a", KEY_A).status).toBe("known");
  });

  it("holds a changed key for Rigo's Allow, then takes it", () => {
    const { store } = enrolled(emptyKeys(), "env-a", KEY_A);
    const changed = enrolled(store, "env-a", KEY_B);
    expect(changed.status).toBe("pending");
    expect(changed.store.machines["env-a"].key).toBe(KEY_A);
    const needs = machineKeyNeeds(changed.store);
    expect(needs).toHaveLength(1);
    expect(needs[0]).toMatchObject({ machineKey: "env-a", options: ["Allow", "Decline"] });
    expect(JSON.stringify(needs)).not.toContain(KEY_B);
    const allowed = allowMachine(changed.store, "env-a", AT);
    expect(allowed.error).toBeUndefined();
    expect(enrolled(allowed.store, "env-a", KEY_B).status).toBe("known");
    expect(enrolled(allowed.store, "env-a", KEY_A).status).toBe("pending");
  });

  it("drops a declined key and keeps the old one", () => {
    const { store } = enrolled(emptyKeys(), "env-a", KEY_A);
    const declined = declineMachine(enrolled(store, "env-a", KEY_B).store, "env-a");
    expect(machineKeyNeeds(declined.store)).toEqual([]);
    expect(enrolled(declined.store, "env-a", KEY_A).status).toBe("known");
    expect(declineMachine(declined.store, "env-a").error).toBeTruthy();
    expect(allowMachine(declined.store, "env-a", AT).error).toBeTruthy();
  });

  it("reports a missing key, and follows the allow and any policies", () => {
    expect(enrolled(emptyKeys(), "env-a", null).status).toBe("missing");
    expect(enrolled(emptyKeys(), "env-a", KEY_A, "allow").status).toBe("pending");
    const { store } = enrolled(emptyKeys(), "env-a", KEY_A, "any");
    expect(enrolled(store, "env-a", KEY_B, "any").status).toBe("enrolled");
  });
});

describe("checking a chat's write", () => {
  const keyed = () => {
    const { store } = enrolled(emptyKeys(), "env-a", KEY_A);
    return pinChats(store, "env-a", ["thread-1"]).store;
  };

  it("takes the chat's own token", () => {
    expect(
      chatTokenError(keyed(), { sender: "thread-1", token: chatToken(KEY_A, "thread-1") }),
    ).toBeNull();
  });

  it("refuses a token for another chat or another key", () => {
    expect(
      chatTokenError(keyed(), { sender: "thread-1", token: chatToken(KEY_A, "thread-2") }),
    ).toMatch(/doesn't match/);
    expect(
      chatTokenError(keyed(), { sender: "thread-1", token: chatToken(KEY_B, "thread-1") }),
    ).toMatch(/doesn't match/);
  });

  it("refuses a missing token, an unknown chat and a write that names no chat", () => {
    expect(chatTokenError(keyed(), { sender: "thread-1", token: null })).toMatch(/no chat token/);
    expect(
      chatTokenError(keyed(), { sender: "thread-9", token: chatToken(KEY_A, "thread-9") }),
    ).toMatch(/no machine with a hub key/);
    expect(chatTokenError(keyed(), { sender: null, token: null })).toMatch(/names no T3 chat/);
  });

  it("keeps a chat on the machine that reported it first", () => {
    const { store } = enrolled(keyed(), "env-b", KEY_B);
    const pinned = pinChats(store, "env-b", ["thread-1", "thread-2"]);
    expect(pinned.conflicts).toEqual(["thread-1"]);
    expect(pinned.added).toEqual(["thread-2"]);
    expect(
      chatTokenError(pinned.store, { sender: "thread-1", token: chatToken(KEY_B, "thread-1") }),
    ).toMatch(/doesn't match/);
  });
});
