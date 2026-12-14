// @effect-diagnostics nodeBuiltinImport:off - read synchronously where chats are spawned (plain env builders), and HMAC needs node:crypto.
/**
 * Fleet fork (#88): each chat gets T3CODE_HUB_TOKEN, an HMAC of its id under this machine's hub
 * key (~/.config/t3-fleet/machine-key, mode 0600), so the hub can tell which chat wrote. The key
 * itself never goes into a chat's environment or a log.
 */
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

/** The token a chat gets, beside its T3CODE_THREAD_ID. */
export const HUB_TOKEN_ENV = "T3CODE_HUB_TOKEN";
/** Overrides where the machine key lives (tests). */
export const MACHINE_KEY_FILE_ENV = "T3_FLEET_MACHINE_KEY_FILE";

const KEY = /^[A-Za-z0-9_-]{43,128}$/;

export function machineKeyPath(environment: NodeJS.ProcessEnv = process.env): string {
  const override = environment[MACHINE_KEY_FILE_ENV]?.trim();
  return override
    ? override
    : NodePath.join(NodeOS.homedir(), ".config", "t3-fleet", "machine-key");
}

let cached: { readonly path: string; readonly key: string } | null = null;

/** This machine's hub key, or null when it has none (yet) or the file is unreadable. */
export function readMachineKey(path: string = machineKeyPath()): string | null {
  if (cached?.path === path) return cached.key;
  try {
    const key = NodeFS.readFileSync(path, "utf8").trim();
    if (!KEY.test(key)) return null;
    cached = { path, key };
    return key;
  } catch {
    return null;
  }
}

/** Makes this machine's key once (32 random bytes, file mode 0600); keeps an existing one. */
export function ensureMachineKey(path: string = machineKeyPath()): string {
  const existing = readMachineKey(path);
  if (existing !== null) return existing;
  NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true, mode: 0o700 });
  const key = NodeCrypto.randomBytes(32).toString("base64url");
  try {
    NodeFS.writeFileSync(path, `${key}\n`, { mode: 0o600, flag: "wx" });
  } catch (error) {
    // Another process made it first: use theirs.
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const theirs = readMachineKey(path);
    if (theirs === null)
      throw new Error("The fleet machine key file is not a valid key.", { cause: error });
    return theirs;
  }
  cached = { path, key };
  return key;
}

/** Forgets the cached key (tests, or after the file was replaced). */
export function resetMachineKeyCache(): void {
  cached = null;
}

/** A chat's token: HMAC-SHA256 of its id under the machine key. The hub computes the same. */
export function chatHubToken(key: string, threadId: string): string {
  return NodeCrypto.createHmac("sha256", key)
    .update(`t3-fleet-chat:v1:${threadId}`)
    .digest("base64url");
}

/** The variables that give a chat its token; empty on a machine without a hub key. */
export function hubTokenEnvironment(
  threadId: string,
  path: string = machineKeyPath(),
): Record<string, string> {
  const key = readMachineKey(path);
  return key === null ? {} : { [HUB_TOKEN_ENV]: chatHubToken(key, threadId) };
}

/**
 * `environment` for a chat's processes: any token inherited from elsewhere (T3 started from
 * another chat) removed, and this chat's own added when the machine has a key.
 */
export function withHubToken<E extends Record<string, string | undefined>>(
  environment: E,
  threadId: string,
  path: string = machineKeyPath(),
): E {
  const { [HUB_TOKEN_ENV]: _inherited, ...rest } = environment;
  return { ...rest, ...hubTokenEnvironment(threadId, path) } as E;
}
