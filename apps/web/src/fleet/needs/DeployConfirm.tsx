import { RocketIcon } from "lucide-react";
import { useState } from "react";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Button } from "~/components/ui/button";

import { useReleaseFlag } from "../releaseFlags";
import { IPAD_FLAG } from "../touch/ipad";

export interface DeployRelease {
  readonly number: number;
  readonly items: ReadonlyArray<{ readonly number: number; readonly title: string }>;
}

/**
 * Deploy sits in a list scrolled with a thumb, and a release can't be called back, so its
 * press asks first: what goes out, then Confirm or Cancel. `ask(go)` runs `go` straight away
 * without a release to confirm, or with the flag off.
 */
export function useDeployConfirm(release: DeployRelease | undefined) {
  const on = useReleaseFlag(IPAD_FLAG);
  const [pending, setPending] = useState<(() => void) | null>(null);
  const ask = (go: () => void) => {
    if (on && release) setPending(() => go);
    else go();
  };
  const dialog =
    on && release ? (
      <AlertDialog open={pending !== null} onOpenChange={(open) => !open && setPending(null)}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>Deploy Release {release.number}?</AlertDialogTitle>
            <AlertDialogDescription>
              {release.items.length === 1
                ? "This goes out to everyone once it starts:"
                : `These ${release.items.length} go out to everyone once it starts:`}
            </AlertDialogDescription>
            <ul aria-label="What goes out" className="flex flex-col gap-1 text-sm leading-snug">
              {release.items.map((item) => (
                <li key={item.number}>
                  #{item.number} {item.title}
                </li>
              ))}
            </ul>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" className="ipad:h-11" />}>
              Cancel
            </AlertDialogClose>
            <Button
              className="ipad:h-11"
              onClick={() => {
                const go = pending;
                setPending(null);
                go?.();
              }}
            >
              <RocketIcon /> Confirm
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    ) : null;
  return { ask, dialog };
}
