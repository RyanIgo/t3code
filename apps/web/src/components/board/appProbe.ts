import { useEffect, useEffectEvent, useState } from "react";

export type AppReach = "unknown" | "up" | "down";

/**
 * Whether the app at `url` answers, checked from this browser every `everyMs` while the tab is
 * visible; `onReach` hears each answer. An opaque no-cors answer counts as up, a network error as
 * down. An http address from this https page can't be checked (the browser blocks it).
 */
export function useAppReach(
  url: string,
  everyMs: number,
  onReach?: (reach: AppReach) => void,
): AppReach {
  const [reach, setReach] = useState<AppReach>("unknown");
  const heard = useEffectEvent((next: AppReach) => {
    setReach(next);
    onReach?.(next);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the app's address from this browser
  useEffect(() => {
    if (window.location.protocol === "https:" && url.startsWith("http:")) return;
    let live = true;
    const probe = () => {
      if (document.visibilityState !== "visible") return;
      void fetch(url, { mode: "no-cors", cache: "no-store", signal: AbortSignal.timeout(4_000) })
        .then(
          () => "up" as const,
          () => "down" as const,
        )
        .then((next) => {
          if (live) heard(next);
        });
    };
    probe();
    const timer = window.setInterval(probe, everyMs);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [url, everyMs]);
  return reach;
}
