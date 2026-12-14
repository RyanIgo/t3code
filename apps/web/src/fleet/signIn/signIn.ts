/**
 * Fleet fork (#70): Rigo's password sign-in on the hub. Agents share his Tailscale login, so only
 * this browser session counts as Rigo (fleet/hub/rigoSignIn.mjs). The hub page is the only place
 * a password is typed.
 */
import { createHubResource } from "../hubResource";

export interface SignInState {
  /** False off the hub, until /fleet/signin answers. */
  readonly known: boolean;
  readonly passwordSet: boolean;
  readonly signedIn: boolean;
}

const UNKNOWN: SignInState = { known: false, passwordSet: false, signedIn: false };

function parseSignIn(body: unknown): SignInState {
  const entry = body as Record<string, unknown> | null;
  if (!entry || typeof entry.passwordSet !== "boolean") return UNKNOWN;
  return { known: true, passwordSet: entry.passwordSet, signedIn: entry.signedIn === true };
}

export const signInState = createHubResource("/fleet/signin", parseSignIn, UNKNOWN);

export type SignInMode = "set" | "signin" | "change";

/** What the dialog asks for: a first password, the password, or a change of it. */
export function signInMode(state: SignInState, changing: boolean): SignInMode {
  if (!state.passwordSet) return "set";
  return state.signedIn && changing ? "change" : "signin";
}

/** Posts to the hub; answers null when it worked, else what to show. */
export async function postSignIn(
  path: "/fleet/signin" | "/fleet/signin/password" | "/fleet/signout",
  body: Record<string, string> = {},
): Promise<string | null> {
  try {
    const response = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (response.ok) return null;
    const answer = (await response.json().catch(() => ({}))) as { error?: unknown };
    return typeof answer.error === "string" ? answer.error : `The hub answered ${response.status}.`;
  } catch {
    return "Couldn't reach the hub.";
  } finally {
    void signInState.refresh();
  }
}

/**
 * Whether this browser should sign in before its writes count as Rigo's: a password is set
 * and this browser holds no session. Before the first password, the hub page already counts.
 */
export const signInWanted = (state: SignInState): boolean =>
  state.known && state.passwordSet && !state.signedIn;

/** The sign-in offer, on (behind its release flag) while a host is mounted to show it. */
let offerHost: (() => void) | null = null;

/** Registers the one dialog host; answers the unregister. */
export function hostSignInOffer(open: () => void): () => void {
  offerHost = open;
  return () => {
    if (offerHost === open) offerHost = null;
  };
}

/** Opens the sign-in dialog where a host is mounted; false when there is none. */
export function openSignIn(): boolean {
  if (!offerHost) return false;
  offerHost();
  return true;
}

export interface RefusalToast {
  readonly title: string;
  readonly description: string;
  /** Show a Sign in button on the toast. */
  readonly offerSignIn: boolean;
}

/**
 * What a refused write shows. Signed out with a password set, the hub took the write for an
 * agent's ("Only Rigo answers…"), so the toast says why and offers Sign in right there.
 */
export function refusalToast(message: string, state: SignInState, offered: boolean): RefusalToast {
  if (offered && signInWanted(state))
    return {
      title: "Sign in to answer as Rigo",
      description: `The hub counts this as yours only once you're signed in on this device. (${message})`,
      offerSignIn: true,
    };
  return { title: "Couldn't send that", description: message, offerSignIn: false };
}

/** Whether a host is offering sign-in now. */
export const signInOffered = (): boolean => offerHost !== null;
