import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  hostSignInOffer,
  openSignIn,
  refusalToast,
  type SignInState,
  signInOffered,
  signInWanted,
} from "./signIn";

const signedOut: SignInState = { known: true, passwordSet: true, signedIn: false };
const signedIn: SignInState = { known: true, passwordSet: true, signedIn: true };
const noPassword: SignInState = { known: true, passwordSet: false, signedIn: false };
const unknown: SignInState = { known: false, passwordSet: false, signedIn: false };
// What the hub says when an unsigned phone's answer reaches it as an agent's.
const REFUSED = "Only Rigo answers a question on his list. Never answer for Rigo.";

describe("phone sign-in", () => {
  let stop: (() => void) | null = null;
  afterEach(() => {
    stop?.();
    stop = null;
  });

  it("asks for a sign-in only when a password is set and this device holds no session", () => {
    expect(signInWanted(signedOut)).toBe(true);
    expect(signInWanted(signedIn)).toBe(false);
    expect(signInWanted(noPassword)).toBe(false);
    expect(signInWanted(unknown)).toBe(false);
  });

  it("a refused answer while signed out says why and offers Sign in on the toast", () => {
    const toast = refusalToast(REFUSED, signedOut, true);
    expect(toast.offerSignIn).toBe(true);
    expect(toast.title).toBe("Sign in to answer as Rigo");
    expect(toast.description).toContain(REFUSED);
  });

  it("signed in, or with the flag off, a refusal stays the plain error", () => {
    expect(refusalToast(REFUSED, signedIn, true)).toEqual({
      title: "Couldn't send that",
      description: REFUSED,
      offerSignIn: false,
    });
    expect(refusalToast(REFUSED, signedOut, false).offerSignIn).toBe(false);
  });

  it("the toast's Sign in opens the mounted dialog, and nothing once it is gone", () => {
    let opened = 0;
    stop = hostSignInOffer(() => {
      opened += 1;
    });
    expect(signInOffered()).toBe(true);
    expect(openSignIn()).toBe(true);
    expect(opened).toBe(1);
    stop();
    stop = null;
    expect(signInOffered()).toBe(false);
    expect(openSignIn()).toBe(false);
  });
});
