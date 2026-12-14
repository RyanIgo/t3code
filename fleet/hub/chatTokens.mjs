// Fleet hub (#88, Rigo 2026-12-10): each machine has its own hub key, made at install, and T3
// hands each chat it starts a token derived from that key. A chat's write counts only when its
// token matches the key of the machine that reported the chat first. Behind release flag
// 647b3619f620: on a preview hub, on live once a batch turns it on; while off the hub still
// enrolls keys and pins chats, and only logs what it would refuse. HUB_CHAT_TOKENS=on|off
// overrides (tests). Known limit (decided): an agent that reads the key file or another chat's
// environment on the same computer can still fake that chat. Pure, except `loadKeys`/`saveKeys`.

import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export const FLAG = "647b3619f620";
export const KEYS_FILE = "machine-keys.json";
/** How a new or changed machine key is accepted; see `enrollMachine`. */
export const POLICIES = ["first", "allow", "any"];

const KEY = /^[A-Za-z0-9_-]{43,128}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/**
 * Whether the hub refuses writes on a bad token: on live once a batch turned the flag on. A
 * preview hub only mirrors the live hub's chat reports and never gets a machine's key, so it
 * would refuse every chat; it logs instead unless HUB_CHAT_TOKENS=on.
 */
export function chatTokensOn({ environment, flags, override } = {}) {
  if (override === "on") return true;
  if (override === "off") return false;
  if (environment === "preview") return false;
  const stage = flags?.flags?.[FLAG]?.stage;
  return stage === "everyone" || stage === "me";
}

/** The token a chat gets: HMAC of its id under its machine's key. T3 computes the same. */
export function chatToken(key, threadId) {
  return NodeCrypto.createHmac("sha256", key)
    .update(`t3-fleet-chat:v1:${threadId}`)
    .digest("base64url");
}

/** The machine key a chat report carries (`authorization: Bearer <key>`), or null. */
export function machineKeyOf(headers) {
  const raw = String(headers?.authorization ?? "");
  const key = raw.startsWith("Bearer ") ? raw.slice(7).trim() : "";
  return KEY.test(key) ? key : null;
}

/** The token the desk sends (`x-t3-chat-token`), or null. */
export function chatTokenOf(headers) {
  const raw = headers?.["x-t3-chat-token"];
  const token = typeof raw === "string" ? raw.trim() : "";
  return TOKEN.test(token) ? token : null;
}

const sameSecret = (a, b) => {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && NodeCrypto.timingSafeEqual(left, right);
};

export const emptyKeys = () => ({ machines: {}, pending: {}, chats: {} });

function normalized(store) {
  return {
    machines: { ...store?.machines },
    pending: { ...store?.pending },
    chats: { ...store?.chats },
  };
}

/**
 * A chat report's key, under `policy`: "first" (the first key a machine sends is accepted; a
 * different one later waits for Rigo's Allow), "allow" (every new or changed key waits for his
 * Allow) or "any" (any key is taken, replacing the old). Returns { status, store }: "known"
 * (the key on file), "enrolled", "pending" (waiting for Allow; the report is not trusted) or
 * "missing" (no key sent).
 */
export function enrollMachine(store, { environmentId, key, machine = null, at, policy = "first" }) {
  const next = normalized(store);
  if (!key) return { status: "missing", store: next };
  const known = next.machines[environmentId];
  if (known && sameSecret(known.key, key)) {
    if (next.pending[environmentId]) delete next.pending[environmentId];
    return { status: "known", store: next };
  }
  const take = policy === "any" || (policy === "first" && !known);
  if (take) {
    next.machines[environmentId] = { key, machine, at };
    delete next.pending[environmentId];
    return { status: "enrolled", store: next };
  }
  const waiting = next.pending[environmentId];
  if (!waiting || !sameSecret(waiting.key, key))
    next.pending[environmentId] = { key, machine, at, replaces: Boolean(known) };
  return { status: "pending", store: next };
}

/** Rigo's Allow on a waiting key: it becomes the machine's key. */
export function allowMachine(store, environmentId, at) {
  const next = normalized(store);
  const waiting = next.pending[environmentId];
  if (!waiting) return { error: "No key is waiting for that machine.", store: next };
  next.machines[environmentId] = { key: waiting.key, machine: waiting.machine, at };
  delete next.pending[environmentId];
  return { store: next };
}

/** Rigo's Decline: the waiting key is dropped; that machine's reports stay untrusted until it sends its old key. */
export function declineMachine(store, environmentId) {
  const next = normalized(store);
  if (!next.pending[environmentId])
    return { error: "No key is waiting for that machine.", store: next };
  delete next.pending[environmentId];
  return { store: next };
}

/** Keys waiting for Rigo, for Needs you: never the key itself. */
export function waitingMachines(store) {
  return Object.entries(store?.pending ?? {}).map(([environmentId, entry]) => ({
    environmentId,
    machine: entry.machine ?? environmentId,
    at: entry.at ?? null,
    replaces: Boolean(entry.replaces),
  }));
}

/**
 * Pins each chat to the keyed machine that reported it first; a chat already pinned to another
 * machine stays there. Returns { store, added, conflicts }.
 */
export function pinChats(store, environmentId, threadIds) {
  const next = normalized(store);
  const added = [];
  const conflicts = [];
  for (const id of threadIds) {
    if (typeof id !== "string" || id === "") continue;
    const owner = next.chats[id];
    if (owner === undefined) {
      next.chats[id] = environmentId;
      added.push(id);
    } else if (owner !== environmentId) conflicts.push(id);
  }
  return { store: next, added, conflicts };
}

/**
 * Why a chat's write isn't trusted, or null. `sender` is the chat T3 ran the command in
 * (x-t3-thread), `token` its x-t3-chat-token.
 */
export function chatTokenError(store, { sender, token }) {
  if (!sender)
    return "Refused: this names no T3 chat. Run it from a T3 chat on a machine with its hub key (#88).";
  const environmentId = store?.chats?.[sender];
  const machine = environmentId ? store?.machines?.[environmentId] : null;
  if (!machine)
    return `Refused: no machine with a hub key has reported chat ${sender} yet. Update T3 on this machine (#88).`;
  if (!token)
    return `Refused: chat ${sender} sent no chat token. Restart the chat after T3's update (#88).`;
  if (!sameSecret(chatToken(machine.key, sender), token))
    return `Refused: the chat token doesn't match chat ${sender}. A chat acts only as itself (#88).`;
  return null;
}

/** The saved keys and pins; empty when there are none yet. */
export function loadKeys(dataRoot) {
  try {
    return normalized(
      JSON.parse(NodeFS.readFileSync(NodePath.join(dataRoot, KEYS_FILE), "utf8")),
    );
  } catch (error) {
    if (error.code === "ENOENT") return emptyKeys();
    throw error;
  }
}

/** Writes the keys file readable by the hub's user only. */
export function saveKeys(dataRoot, store) {
  NodeFS.mkdirSync(dataRoot, { recursive: true, mode: 0o700 });
  const file = NodePath.join(dataRoot, KEYS_FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  NodeFS.writeFileSync(tmp, JSON.stringify(store), { mode: 0o600 });
  NodeFS.renameSync(tmp, file);
}

export const MACHINE_KEY_THREAD = "hub:machine-keys";

/** Needs you entries for keys waiting on Rigo's Allow (only while the flag is on). */
export function machineKeyNeeds(store) {
  return waitingMachines(store).map((entry) => ({
    id: `${MACHINE_KEY_THREAD}:${entry.environmentId}`,
    threadId: MACHINE_KEY_THREAD,
    machineKey: entry.environmentId,
    environmentId: null,
    chat: null,
    app: null,
    agent: "Hub",
    machine: entry.machine,
    item: null,
    kind: "approval",
    urgent: true,
    where: "computer",
    text: (entry.replaces
      ? `${entry.machine} sent a new hub key. Allow it if you reinstalled T3 there; until then its chats can't change Work Items.`
      : `${entry.machine} asks to join the fleet with its own hub key. Allow it if it's your machine.`
    ).slice(0, 200),
    options: ["Allow", "Decline"],
    at: entry.at,
  }));
}
