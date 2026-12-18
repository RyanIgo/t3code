import { useEffect } from "react";

/** The light app's manifest (light colours, a maskable icon), read when Add to Home Screen is. */
const FLEET_MANIFEST = "/manifest.fleet.webmanifest";

/** Set on <html>: index.css's touch and overscroll rules for the phone. */
const BASICS_ATTRIBUTE = "data-fleet-phone-basics";

export function useHomeScreenBasics(): void {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- turns on the page CSS's phone rules and points the manifest link at the light one
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute(BASICS_ATTRIBUTE, "");
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    const before = link?.getAttribute("href") ?? null;
    link?.setAttribute("href", FLEET_MANIFEST);
    return () => {
      root.removeAttribute(BASICS_ATTRIBUTE);
      if (link && before !== null) link.setAttribute("href", before);
    };
  }, []);
}
