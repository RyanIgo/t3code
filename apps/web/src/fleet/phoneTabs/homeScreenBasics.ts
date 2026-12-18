import { useEffect } from "react";

import { useReleaseFlag } from "../releaseFlags";
import { PHONE_FIXES_FLAG } from "./phoneFixes";

/** The light app's manifest (light colours, a maskable icon), read when Add to Home Screen is. */
const FLEET_MANIFEST = "/manifest.fleet.webmanifest";

/** Set on <html> while the flag is on: index.css's touch and overscroll rules for the phone. */
const BASICS_ATTRIBUTE = "data-fleet-phone-basics";

export function useHomeScreenBasics(): void {
  const on = useReleaseFlag(PHONE_FIXES_FLAG);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- turns on the page CSS's phone rules and points the manifest link at the light one while the flag is on
  useEffect(() => {
    if (!on) return;
    const root = document.documentElement;
    root.setAttribute(BASICS_ATTRIBUTE, "");
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    const before = link?.getAttribute("href") ?? null;
    link?.setAttribute("href", FLEET_MANIFEST);
    return () => {
      root.removeAttribute(BASICS_ATTRIBUTE);
      if (link && before !== null) link.setAttribute("href", before);
    };
  }, [on]);
}
