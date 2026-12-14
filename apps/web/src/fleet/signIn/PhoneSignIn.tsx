import { LockIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "~/components/ui/button";

import { useReleaseFlag } from "../releaseFlags";
import { hostSignInOffer, openSignIn, signInState, signInWanted } from "./signIn";
import { SignInDialog } from "./SignInButton";

/** The release flag for phone sign-in. */
export const PHONE_SIGN_IN_FLAG = "56128829e1c4";

/**
 * The one sign-in dialog any screen can open (a refused answer's toast, the phone's card).
 * Mounted once in the app layout; does nothing while the flag is off.
 */
export function SignInOfferHost() {
  const on = useReleaseFlag(PHONE_SIGN_IN_FLAG);
  const [open, setOpen] = useState(false);
  // Read once so the hub's answer is known before the first refusal.
  signInState.useValue();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the one sign-in offer registration while mounted
  useEffect(() => (on ? hostSignInOffer(() => setOpen(true)) : undefined), [on]);
  return on && open ? <SignInDialog onClose={() => setOpen(false)} /> : null;
}

/**
 * "Sign in so your answers count", where Rigo answers on the phone; only while this device
 * isn't signed in and a password is set.
 */
export function PhoneSignInCard(props: { readonly className?: string }) {
  const on = useReleaseFlag(PHONE_SIGN_IN_FLAG);
  const wanted = signInState.useSelect(signInWanted);
  if (!on || !wanted) return null;
  return (
    <div
      className={`flex items-center gap-3 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2.5 ${props.className ?? ""}`}
    >
      <LockIcon aria-hidden className="size-4 shrink-0 text-warning-foreground" />
      <span className="min-w-0 flex-1 text-sm">
        <span className="font-semibold">Sign in so your answers count.</span>{" "}
        <span className="text-muted-foreground">
          Until then the hub can't tell you from an agent.
        </span>
      </span>
      <Button size="sm" onClick={() => void openSignIn()}>
        Sign in
      </Button>
    </div>
  );
}
