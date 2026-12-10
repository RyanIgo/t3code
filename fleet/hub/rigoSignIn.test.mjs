import { describe, expect, it } from "vite-plus/test";

import { writeStamp } from "./activity.mjs";
import {
  clearedCookie,
  createLimiter,
  createSetupCode,
  SETUP_CODE_MISSING,
  endSession,
  hashPassword,
  sessionCookie,
  sessionToken,
  sessionValid,
  setPassword,
  startSession,
  verifyPassword,
} from "./rigoSignIn.mjs";

describe("Rigo's password sign-in (#70)", () => {
  it("keeps only a salted hash and verifies against it", () => {
    const one = hashPassword("correct horse");
    const two = hashPassword("correct horse");
    expect(one).not.toContain("correct horse");
    expect(one).not.toBe(two);
    expect(verifyPassword("correct horse", one)).toBe(true);
    expect(verifyPassword("correct hors", one)).toBe(false);
    expect(verifyPassword("anything", undefined)).toBe(false);
    expect(verifyPassword("anything", "plain$text")).toBe(false);
  });

  it("sets the password once; changing it needs the current one and ends other sessions", () => {
    const auth = {};
    const setup = createSetupCode();
    const code = setup.issue();
    expect(setPassword(auth, { password: "short" }, setup).status).toBe(400);
    expect(setPassword(auth, { password: "first password", setupCode: code }, setup)).toEqual({
      ok: true,
    });
    const old = startSession(auth).token;
    expect(setPassword(auth, { password: "agent's choice" })).toMatchObject({
      status: 403,
      failed: true,
    });
    expect(setPassword(auth, { current: "nope", password: "agent's choice" }).failed).toBe(true);
    expect(verifyPassword("first password", auth.hash)).toBe(true);
    expect(setPassword(auth, { current: "first password", password: "second password" })).toEqual({
      ok: true,
    });
    expect(verifyPassword("second password", auth.hash)).toBe(true);
    expect(sessionValid(auth, old)).toBe(false);
  });

  it("counts a write as Rigo only with a live session cookie", () => {
    const auth = {};
    const setup = createSetupCode();
    setPassword(auth, { password: "first password", setupCode: setup.issue() }, setup);
    const { token, expires } = startSession(auth, Date.parse("2026-12-10T00:00:00Z"));
    const cookie = sessionCookie(token, expires);
    expect(cookie).toMatch(/HttpOnly; Secure; SameSite=Strict/);
    expect(JSON.stringify(auth)).not.toContain(token);
    const rigo = (header, now) => sessionValid(auth, sessionToken(header), now);
    const stamp = (header, now) =>
      writeStamp({ by: "Rigo" }, { rigo: rigo(header, now), environment: "live" }).actor;
    const inside = Date.parse("2026-12-20T00:00:00Z");
    expect(stamp(`theme=x; ${cookie.split(";")[0]}`, inside)).toBe("rigo");
    expect(stamp(undefined, inside)).toBe("unattributed");
    expect(stamp("hub_rigo=forged", inside)).toBe("unattributed");
    expect(stamp(cookie.split(";")[0], Date.parse("2027-01-10T00:00:00Z"))).toBe("unattributed");
    endSession(auth, token);
    expect(stamp(cookie.split(";")[0], inside)).toBe("unattributed");
    expect(clearedCookie()).toMatch(/Max-Age=0/);
  });

  it("#81: the first password needs the one-time setup code; it works once", () => {
    const setup = createSetupCode();
    const auth = {};
    // No code issued yet, or none sent: refused, and no hash is written.
    expect(setPassword(auth, { password: "agent's choice" }, setup)).toMatchObject({
      status: 403,
      error: SETUP_CODE_MISSING,
    });
    const code = setup.issue();
    expect(setPassword(auth, { password: "agent's choice" }, setup)).toMatchObject({
      status: 403,
      error: SETUP_CODE_MISSING,
      failed: false,
    });
    expect(setPassword(auth, { password: "agent's choice" })).toMatchObject({ status: 403 });
    // A wrong code counts toward the rate limit.
    expect(
      setPassword(auth, { password: "agent's choice", setupCode: "guess" }, setup),
    ).toMatchObject({ status: 403, failed: true });
    expect(auth.hash).toBeUndefined();
    // The right code (surrounding spaces from a paste are fine) sets it once.
    expect(setPassword(auth, { password: "rigo's choice", setupCode: ` ${code} ` }, setup)).toEqual(
      {
        ok: true,
      },
    );
    expect(setup.live()).toBe(false);
    expect(setup.matches(code)).toBe(false);
    // Single use: with the hash gone (file wiped), the old code no longer sets one.
    const wiped = {};
    expect(
      setPassword(wiped, { password: "agent's choice", setupCode: code }, setup),
    ).toMatchObject({ status: 403, failed: true });
    expect(wiped.hash).toBeUndefined();
  });

  it("refuses every try after five failures until the window passes", () => {
    const limit = createLimiter({ max: 5, windowMs: 60_000 });
    for (let i = 0; i < 4; i += 1) limit.fail(1000 + i);
    expect(limit.blockedFor(2000)).toBe(0);
    limit.fail(2000);
    expect(limit.blockedFor(2000)).toBe(59);
    expect(limit.blockedFor(61_500)).toBe(0);
    limit.fail(70_000);
    limit.reset();
    expect(limit.blockedFor(70_000)).toBe(0);
  });
});
