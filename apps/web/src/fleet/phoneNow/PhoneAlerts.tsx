import { BellIcon, BellRingIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

import { postHub } from "../hubPost";
import { usePhoneFixes } from "../phoneTabs/phoneFixes";

/**
 * Fleet fork (#55): phone alerts. One tap turns on a push to this phone whenever something new
 * lands on Rigo's Needs you list (the hub sends it; fleet-push-sw.js shows it). An iPhone only
 * gets web pushes from a page added to the Home Screen, so there it says how.
 */

type AlertsState = "checking" | "on" | "off" | "denied" | "add-to-home" | "unsupported" | "hidden";

const HIDE_KEY = "fleet-alerts-hidden";
const WORKER = "/fleet-push-sw.js";

/** An iPhone or iPad page that isn't the Home Screen app: no web push there. */
export function needsHomeScreen(userAgent: string, standalone: boolean): boolean {
  return /iPhone|iPad|iPod/.test(userAgent) && !standalone;
}

/** The VAPID public key (base64url) as the bytes `pushManager.subscribe` wants. */
export function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64url.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

const standalone = () =>
  window.matchMedia?.("(display-mode: standalone)").matches === true ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

const hidden = () => {
  try {
    return window.localStorage.getItem(HIDE_KEY) === "1";
  } catch {
    return false;
  }
};

async function currentState(): Promise<AlertsState> {
  if (needsHomeScreen(navigator.userAgent, standalone()))
    return hidden() ? "hidden" : "add-to-home";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window))
    return "unsupported";
  if (Notification.permission === "denied") return "denied";
  const registration = await navigator.serviceWorker.getRegistration(WORKER);
  const subscription = await registration?.pushManager.getSubscription();
  if (subscription && Notification.permission === "granted") return "on";
  return hidden() ? "hidden" : "off";
}

async function turnOn(): Promise<AlertsState> {
  const registration = await navigator.serviceWorker.register(WORKER);
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "denied" : "off";
  const keyResponse = await fetch("/fleet/push/key", { credentials: "same-origin" });
  if (!keyResponse.ok) throw new Error(`The hub answered ${keyResponse.status}`);
  const { publicKey } = (await keyResponse.json()) as { publicKey: string };
  await navigator.serviceWorker.ready;
  const subscription =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(publicKey),
    }));
  await postHub("/fleet/push/subscribe", subscription.toJSON());
  return "on";
}

/** A card at the top of Now until alerts are on (or Rigo says not now). */
export function PhoneAlertsCard() {
  const [state, setState] = useState<AlertsState>("checking");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const touch = usePhoneFixes();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the browser's push state once on mount; nothing to sync
  useEffect(() => {
    void currentState()
      .then(setState)
      .catch(() => setState("unsupported"));
  }, []);
  if (state === "checking" || state === "on" || state === "hidden" || state === "unsupported")
    return null;
  const hide = () => {
    try {
      window.localStorage.setItem(HIDE_KEY, "1");
    } catch {}
    setState("hidden");
  };
  return (
    <div className="flex items-start gap-3 rounded-xl border bg-card p-3 text-sm">
      <BellRingIcon className="mt-0.5 size-5 shrink-0 text-primary" />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <p className="font-semibold">Get a ping when something needs you</p>
        {state === "add-to-home" ? (
          <p className="text-muted-foreground">
            On iPhone, alerts need the Home Screen app: tap Share, then Add to Home Screen, open it
            from there and turn alerts on here.
          </p>
        ) : state === "denied" ? (
          <p className="text-muted-foreground">
            Notifications are blocked for this page. Allow them in the phone&apos;s settings for
            this site, then come back.
          </p>
        ) : (
          <p className="text-muted-foreground">
            A notification on this phone when an agent asks you something or needs a go-ahead.
          </p>
        )}
        {error ? <p className="text-destructive">{error}</p> : null}
        {state === "off" ? (
          <Button
            size="sm"
            className="self-start"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              setError(null);
              void turnOn()
                .then(setState)
                .catch((cause: unknown) =>
                  setError(
                    `Couldn't turn alerts on: ${String((cause as Error)?.message ?? cause)}`,
                  ),
                )
                .finally(() => setBusy(false));
            }}
          >
            <BellIcon /> Turn on alerts
          </Button>
        ) : null}
      </div>
      <button
        type="button"
        aria-label="Not now"
        onClick={hide}
        className={cn(
          "flex shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-muted",
          touch ? "-me-2 -mt-2 size-11" : "size-8",
        )}
      >
        <XIcon className="size-4" />
      </button>
    </div>
  );
}
