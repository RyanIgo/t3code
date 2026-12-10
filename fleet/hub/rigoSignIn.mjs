// Fleet hub (#70): Rigo's password sign-in. Agents share his Tailscale login, so a write counts as
// Rigo only with this session cookie. The password is set once on the hub page (changing it needs
// the current one; the first one needs the one-time setup code from the server log, #81); only a
// salted scrypt hash is kept. Sessions are stored as sha256 of the token.

import * as NodeCrypto from "node:crypto";

export const SESSION_COOKIE = "hub_rigo";
export const SESSION_DAYS = 30;
export const MIN_PASSWORD = 8;
const KEY_LENGTH = 32;
const SCRYPT = { N: 16384, r: 8, p: 1 };
const MAX_SESSIONS = 20;

/** "scrypt$N$r$p$<salt>$<hash>" (base64url); a fresh salt each time. */
export function hashPassword(password, salt = NodeCrypto.randomBytes(16)) {
  const hash = NodeCrypto.scryptSync(String(password), salt, KEY_LENGTH, SCRYPT);
  return [
    "scrypt",
    SCRYPT.N,
    SCRYPT.r,
    SCRYPT.p,
    salt.toString("base64url"),
    hash.toString("base64url"),
  ].join("$");
}

export function verifyPassword(password, stored) {
  const [kind, N, r, p, salt, hash] = String(stored ?? "").split("$");
  if (kind !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64url");
  const actual = NodeCrypto.scryptSync(
    String(password),
    Buffer.from(salt, "base64url"),
    expected.length,
    {
      N: Number(N),
      r: Number(r),
      p: Number(p),
    },
  );
  return actual.length === expected.length && NodeCrypto.timingSafeEqual(actual, expected);
}

const tokenId = (token) => NodeCrypto.createHash("sha256").update(String(token)).digest("hex");

/** Starts a session (in place); answers the token for the cookie. Expired sessions are dropped. */
export function startSession(auth, now = Date.now()) {
  const token = NodeCrypto.randomBytes(32).toString("base64url");
  const expires = new Date(now + SESSION_DAYS * 86_400_000).toISOString();
  auth.sessions = [
    ...(auth.sessions ?? []).filter((session) => Date.parse(session.expires) > now),
    { id: tokenId(token), expires },
  ].slice(-MAX_SESSIONS);
  return { token, expires };
}

export function endSession(auth, token) {
  if (!token) return;
  const id = tokenId(token);
  auth.sessions = (auth.sessions ?? []).filter((session) => session.id !== id);
}

/** Whether a cookie's token is a live session. */
export function sessionValid(auth, token, now = Date.now()) {
  if (!token || !auth?.hash) return false;
  const id = tokenId(token);
  return (auth.sessions ?? []).some(
    (session) => session.id === id && Date.parse(session.expires) > now,
  );
}

/** The session token from a Cookie header, or null. */
export function sessionToken(cookieHeader) {
  for (const part of String(cookieHeader ?? "").split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === SESSION_COOKIE) return value.join("=") || null;
  }
  return null;
}

export function sessionCookie(token, expires) {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Expires=${new Date(expires).toUTCString()}`;
}

export const clearedCookie = () =>
  `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;

export const SETUP_CODE_MISSING =
  "Enter the setup code. It is printed only in the hub's server log: on t3-hub, run `journalctl --user -u t3-fleet-hub | grep setupCode`.";

/**
 * #81: the one-time setup code for the first password. Page headers alone can be faked by an agent
 * sharing Rigo's login, so the first password also needs this code, which exists only in the hub's
 * memory and its server log. It is never returned by any API, and it is used up by one success.
 */
export function createSetupCode() {
  let code = null;
  return {
    /** A fresh code (replaces any earlier one); the caller logs it. */
    issue() {
      code = NodeCrypto.randomBytes(9).toString("base64url");
      return code;
    },
    /** Whether a code is waiting to be used. */
    live: () => code !== null,
    matches(given) {
      if (code === null || typeof given !== "string") return false;
      const a = NodeCrypto.createHash("sha256").update(given.trim()).digest();
      const b = NodeCrypto.createHash("sha256").update(code).digest();
      return NodeCrypto.timingSafeEqual(a, b);
    },
    clear() {
      code = null;
    },
  };
}

/**
 * Sets the password (in place): the first one only with the setup code (#81), later ones only with
 * the right current one. Ends every other session. Answers { ok } or { error, status, failed }
 * (`failed`: a wrong password or code, for the rate limit). A successful first set uses up the code.
 */
export function setPassword(auth, { current, password, setupCode }, setup) {
  if (typeof password !== "string" || password.length < MIN_PASSWORD)
    return { error: `Use at least ${MIN_PASSWORD} characters.`, status: 400 };
  if (password.length > 200) return { error: "That password is too long.", status: 400 };
  if (auth.hash) {
    if (!verifyPassword(current ?? "", auth.hash))
      return { error: "The current password is wrong.", status: 403, failed: true };
  } else if (!setup?.matches(setupCode)) {
    return {
      error: setupCode ? "That setup code is wrong or already used." : SETUP_CODE_MISSING,
      status: 403,
      failed: Boolean(setupCode),
    };
  }
  const first = !auth.hash;
  auth.hash = hashPassword(password);
  auth.sessions = [];
  if (first) setup.clear();
  return { ok: true };
}

/**
 * Failed-attempt limit for the one password: after `max` failures within `windowMs`, every attempt
 * is refused until the window passes. One counter for the hub (agents share Rigo's login).
 */
export function createLimiter({ max = 5, windowMs = 15 * 60_000 } = {}) {
  let failures = [];
  const recent = (now) => (failures = failures.filter((at) => now - at < windowMs));
  return {
    /** Seconds to wait before the next try, or 0. */
    blockedFor(now = Date.now()) {
      const list = recent(now);
      return list.length >= max ? Math.ceil((list[0] + windowMs - now) / 1000) : 0;
    },
    fail(now = Date.now()) {
      recent(now).push(now);
    },
    reset() {
      failures = [];
    },
  };
}
