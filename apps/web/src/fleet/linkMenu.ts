import { useEffect } from "react";

import { isElectron } from "~/env";

/**
 * Fleet fork (#34): right-click on a link in T3's desktop app only offers Copy Link, with no way to
 * open the page beside the one you're on. On fleet pages (the hub's screens and repo pages, and
 * the hub pages framed in them) a link's right-click shows a small menu instead: open it in your
 * browser (a new tab there) or copy it. T3's side browser has no menu at all, so it gets this too.
 */

/** The address a link's right-click acts on: this app's own pages only, absolute; else null. */
export function menuLinkUrl(href: string | null, origin: string): string | null {
  if (!href || href.startsWith("#") || /^(mailto|tel|javascript):/i.test(href)) return null;
  try {
    const url = new URL(href, origin);
    return url.origin === origin ? url.href : null;
  } catch {
    return null;
  }
}

const MENU_ID = "fleet-link-menu";

function closeMenu() {
  window.top?.document.getElementById(MENU_ID)?.remove();
}

function showMenu(url: string, x: number, y: number) {
  closeMenu();
  const doc = window.top?.document ?? document;
  const menu = doc.createElement("div");
  menu.id = MENU_ID;
  menu.setAttribute("role", "menu");
  menu.className =
    "fixed z-[100] min-w-48 rounded-lg border bg-popover p-1 text-sm text-popover-foreground shadow-lg";
  const item = (label: string, act: () => void) => {
    const button = doc.createElement("button");
    button.type = "button";
    button.setAttribute("role", "menuitem");
    button.textContent = label;
    button.className =
      "flex w-full cursor-pointer rounded-md px-2 py-1.5 text-left hover:bg-accent hover:text-accent-foreground";
    button.addEventListener("click", () => {
      closeMenu();
      act();
    });
    menu.append(button);
  };
  // The desktop app hands a new window to your browser, where it opens as a tab.
  item(isElectron ? "Open in your browser (new tab)" : "Open in new tab", () =>
    window.open(url, "_blank", "noopener"),
  );
  item("Copy link", () => void navigator.clipboard?.writeText(url));
  doc.body.append(menu);
  const width = menu.offsetWidth;
  const height = menu.offsetHeight;
  const view = doc.defaultView ?? window;
  menu.style.left = `${Math.max(4, Math.min(x, view.innerWidth - width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, view.innerHeight - height - 4))}px`;
  const dismiss = (event: Event) => {
    if (event.type === "keydown" && (event as KeyboardEvent).key !== "Escape") return;
    if (event.type === "pointerdown" && menu.contains(event.target as Node)) return;
    closeMenu();
    doc.removeEventListener("pointerdown", dismiss, true);
    doc.removeEventListener("keydown", dismiss, true);
    view.removeEventListener("blur", dismiss);
  };
  doc.addEventListener("pointerdown", dismiss, true);
  doc.addEventListener("keydown", dismiss, true);
  view.addEventListener("blur", dismiss);
}

const installed = new WeakSet<Document>();

/** Puts the link menu on a document: this window's, or a same-origin frame's (its `frame`). */
export function installLinkMenu(doc: Document | null | undefined, frame?: HTMLIFrameElement) {
  if (!doc || installed.has(doc) || !linkMenuOn()) return;
  installed.add(doc);
  doc.addEventListener("contextmenu", (event) => {
    const link = (event.target as Element | null)?.closest?.("a[href]");
    if (!link) return;
    const url = menuLinkUrl(link.getAttribute("href"), window.location.origin);
    if (!url) return;
    event.preventDefault();
    const box = frame?.getBoundingClientRect();
    showMenu(url, event.clientX + (box?.left ?? 0), event.clientY + (box?.top ?? 0));
  });
}

/**
 * On everywhere: T3's side browser shows no menu of its own (#34), and it can't be told apart
 * from a browser. `localStorage["fleet-link-menu"] = "0"` gives a browser its own menu back.
 */
function linkMenuOn(): boolean {
  try {
    return window.localStorage.getItem("fleet-link-menu") !== "0";
  } catch {
    return true;
  }
}

/** The link menu on this window's own pages. */
export function useLinkMenu() {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- installs a document listener once; nothing to sync
  useEffect(() => installLinkMenu(document), []);
}
