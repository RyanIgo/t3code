import { LockIcon, ShieldCheckIcon } from "lucide-react";
import { useId, useState } from "react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";

import { postSignIn, type SignInMode, signInMode, signInState } from "./signIn";

const COPY: Record<SignInMode, { title: string; description: string; submit: string }> = {
  set: {
    title: "Set your password",
    description:
      "Approvals, passes and overrides count as yours only when you're signed in here. Agents never get this password. The setup code is in the hub's server log on t3-hub (journalctl --user -u t3-fleet-hub | grep setupCode).",
    submit: "Set password",
  },
  signin: {
    title: "Sign in",
    description: "Approvals, passes and overrides count as yours only when you're signed in.",
    submit: "Sign in",
  },
  change: {
    title: "Change your password",
    description: "Signs out every other browser.",
    submit: "Change password",
  },
};

/** #70: the lock in the hub's top bar; a shield once Rigo is signed in. */
export function SignInButton() {
  const state = signInState.useValue();
  const [open, setOpen] = useState(false);
  if (!state.known) return null;
  const label = state.signedIn
    ? "Signed in as Rigo"
    : state.passwordSet
      ? "Sign in"
      : "Set your password";
  return (
    <>
      <SharedTooltipTrigger
        side="bottom"
        label={label}
        render={
          <button
            type="button"
            aria-label={label}
            onClick={() => setOpen(true)}
            className="relative z-10 flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-sidebar-foreground/70 outline-hidden hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&_svg]:size-3.5"
          />
        }
      >
        {state.signedIn ? <ShieldCheckIcon className="text-success-foreground" /> : <LockIcon />}
      </SharedTooltipTrigger>
      {open ? <SignInDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}

export function SignInDialog(props: { readonly onClose: () => void }) {
  const state = signInState.useValue();
  const [changing, setChanging] = useState(false);
  const [current, setCurrent] = useState("");
  const [setupCode, setSetupCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mode = signInMode(state, changing);
  const signedInView = state.signedIn && !changing;
  const copy = COPY[mode];

  const run = async (action: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    const failure = await action();
    setBusy(false);
    if (failure) setError(failure);
    else props.onClose();
  };

  const submit = () => {
    if (mode !== "signin" && password !== confirm) return setError("The two passwords differ.");
    void run(() =>
      mode === "signin"
        ? postSignIn("/fleet/signin", { password })
        : postSignIn(
            "/fleet/signin/password",
            mode === "change" ? { current, password } : { setupCode, password },
          ),
    );
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) props.onClose();
      }}
    >
      <DialogPopup className="sm:max-w-sm">
        {signedInView ? (
          <>
            <DialogHeader>
              <DialogTitle>Signed in as Rigo</DialogTitle>
              <DialogDescription>
                Your approvals, passes and overrides from this browser count as yours.
              </DialogDescription>
            </DialogHeader>
            {error ? <p className="px-6 text-sm text-destructive">{error}</p> : null}
            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => setChanging(true)}
              >
                Change password
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void run(() => postSignIn("/fleet/signout"))}
              >
                Sign out
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form
            className="flex min-h-0 flex-col"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <DialogHeader>
              <DialogTitle>{copy.title}</DialogTitle>
              <DialogDescription>{copy.description}</DialogDescription>
            </DialogHeader>
            <DialogPanel>
              {mode === "change" ? (
                <PasswordField
                  label="Current password"
                  value={current}
                  onChange={setCurrent}
                  autoComplete="current-password"
                />
              ) : null}
              {mode === "set" ? (
                <PasswordField
                  label="Setup code"
                  value={setupCode}
                  onChange={setSetupCode}
                  autoComplete="one-time-code"
                />
              ) : null}
              <PasswordField
                label={mode === "signin" ? "Password" : "New password"}
                value={password}
                onChange={setPassword}
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
              />
              {mode !== "signin" ? (
                <PasswordField
                  label="Again"
                  value={confirm}
                  onChange={setConfirm}
                  autoComplete="new-password"
                />
              ) : null}
              {error ? <p className="text-sm text-destructive">{error}</p> : null}
            </DialogPanel>
            <DialogFooter>
              <Button type="button" variant="ghost" disabled={busy} onClick={props.onClose}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={busy || password === "" || (mode === "set" && setupCode.trim() === "")}
              >
                {copy.submit}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogPopup>
    </Dialog>
  );
}

function PasswordField(props: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly autoComplete: string;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{props.label}</Label>
      <Input
        id={id}
        type="password"
        autoComplete={props.autoComplete}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
      />
    </div>
  );
}
