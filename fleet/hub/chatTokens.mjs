// #88: a chat's write counts only when its token matches the key of the machine that reported
// it first. On unless HUB_CHAT_TOKENS=off; while off, keys are still enrolled and chats pinned,
// refusals only logged. Accepted limit: an agent on the same computer
// that reads the key file or another chat's environment can fake that chat.

import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export const KEYS_FILE = "machine-keys.json";
/** How a new or changed machine key is accepted; see `enrollMachine`. */
export const POLICIES = ["first", "allow", "any"];

const KEY = /^[A-Za-z0-9_-]{43,128}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/**
 * Whether the hub refuses writes on a bad token: always, unless HUB_CHAT_TOKENS=off. A preview
 * hub only mirrors the live hub's chat reports and never gets a machine's key, so it would
 * refuse every chat; it logs instead unless HUB_CHAT_TOKENS=on.
 */
export function chatTokensOn({ environment, override } = {}) {
  if (override === "on") return true;
  if (override === "off") return false;
  return environment !== "preview";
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

export const emptyKeys = () => ({ machines: {}, pending: {}, chats: {}, declined: {} });

function normalized(store) {
  const declined = {};
  for (const [environmentId, list] of Object.entries(store?.declined ?? {}))
    if (Array.isArray(list)) declined[environmentId] = [...list];
  return {
    machines: { ...store?.machines },
    pending: { ...store?.pending },
    chats: { ...store?.chats },
    declined,
  };
}

/** What the hub keeps of a declined key: its SHA-256, never the key. */
export const keyPrint = (key) =>
  NodeCrypto.createHash("sha256").update(`t3-fleet-declined:v1:${key}`).digest("base64url");

/**
 * A report's key under `policy` ("first" | "allow" | "any"). Never enrols or holds a key from a
 * machine the hub doesn't know (`knownMachine`), never re-raises a declined key, and never lets a
 * later key replace a pending one (`dropped`). Status: known|enrolled|pending|declined|unknown|missing.
 */
export function enrollMachine(
  store,
  { environmentId, key, machine = null, at, policy = "first", knownMachine = true },
) {
  const next = normalized(store);
  if (!key) return { status: "missing", store: next };
  const known = next.machines[environmentId];
  if (known && sameSecret(known.key, key)) {
    if (next.pending[environmentId]) delete next.pending[environmentId];
    return { status: "known", store: next };
  }
  if (next.declined[environmentId]?.includes(keyPrint(key)))
    return { status: "declined", store: next };
  if (!known && !knownMachine) return { status: "unknown", store: next };
  const waiting = next.pending[environmentId];
  if (waiting && policy !== "any") {
    // Rigo decides on the first waiting key; a later, different one is dropped until he does.
    return { status: "pending", dropped: !sameSecret(waiting.key, key), store: next };
  }
  const take = policy === "any" || (policy === "first" && !known);
  if (take) {
    next.machines[environmentId] = { key, machine, at };
    delete next.pending[environmentId];
    return { status: "enrolled", store: next };
  }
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

/**
 * Rigo's Decline: the waiting key is dropped and remembered for that machine, so it never comes
 * back as a card; the machine's reports stay untrusted until it sends its old key.
 */
export function declineMachine(store, environmentId) {
  const next = normalized(store);
  const waiting = next.pending[environmentId];
  if (!waiting) return { error: "No key is waiting for that machine.", store: next };
  const print = keyPrint(waiting.key);
  const list = next.declined[environmentId] ?? [];
  if (!list.includes(print)) next.declined[environmentId] = [...list, print].slice(-20);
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

const isMap = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * The saved keys and pins; empty only when there is no file yet. A file that can't be read or
 * isn't a keys document throws: the caller must fail closed and never treat it as empty.
 */
export function loadKeys(dataRoot) {
  let raw;
  try {
    raw = NodeFS.readFileSync(NodePath.join(dataRoot, KEYS_FILE), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return emptyKeys();
    throw error;
  }
  const parsed = JSON.parse(raw);
  if (
    !isMap(parsed) ||
    ["machines", "pending", "chats", "declined"].some(
      (field) => parsed[field] !== undefined && !isMap(parsed[field]),
    )
  )
    throw new Error(`${KEYS_FILE} is not a machine keys document`);
  return normalized(parsed);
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

/** Why a machine's own report isn't trusted, or null: it needs the key the hub knows it by. */
export function machineKeyError(store, { environmentId, key }) {
  const machine = store?.machines?.[environmentId];
  return machine && key && sameSecret(machine.key, key)
    ? null
    : "This machine's hub key isn't accepted.";
}

/**
 * Why a machine's report of what Rigo did in a chat isn't trusted, or null: it needs the machine's
 * own key (a chat's token never counts) and a chat pinned to that machine. Always enforced.
 */
export function machineChatError(store, { environmentId, key, threadId }) {
  const refused = machineKeyError(store, { environmentId, key });
  if (refused) return refused;
  if (store.chats?.[threadId] !== environmentId) return "That chat isn't this machine's.";
  return null;
}
