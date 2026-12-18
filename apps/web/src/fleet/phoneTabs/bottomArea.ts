import { useEffect } from "react";

import { observeResize } from "~/lib/observeResize";

/**
 * One bottom area on the phone. Whatever owns the bottom (the tab bar, or a chat's composer)
 * names its height here, and what floats (toasts) sits above it (index.css). Order, bottom up:
 * page < bottom area (z-40) < sheets and dialogs (z-50) < toasts (z-100).
 */
const OWNER = "data-fleet-bottom";
const HEIGHT = "--fleet-bottom-height";

type Root = Pick<HTMLElement, "getAttribute" | "setAttribute" | "removeAttribute"> & {
  readonly style: Pick<CSSStyleDeclaration, "setProperty" | "removeProperty">;
};

export function claimBottom(
  owner: "tabbar" | "composer",
  height: string,
  root: Root = document.documentElement,
): () => void {
  root.setAttribute(OWNER, owner);
  root.style.setProperty(HEIGHT, height);
  return () => {
    if (root.getAttribute(OWNER) !== owner) return;
    root.removeAttribute(OWNER);
    root.style.removeProperty(HEIGHT);
  };
}

/** The chat's composer owns the bottom while it shows: its measured height, keyboard or not. */
export function useComposerOwnsBottom(composer: HTMLElement | null, on: boolean): void {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the page CSS how tall the composer is, so toasts sit above it
  useEffect(() => {
    if (!on || !composer) return;
    const release = claimBottom("composer", `${composer.getBoundingClientRect().height}px`);
    const stop = observeResize(composer, () =>
      document.documentElement.style.setProperty(
        HEIGHT,
        `${composer.getBoundingClientRect().height}px`,
      ),
    );
    return () => {
      stop();
      release();
    };
  }, [composer, on]);
}
