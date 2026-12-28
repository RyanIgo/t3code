import { createContext, use, useState } from "react";

import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator } from "~/components/ui/menu";
import { toastManager } from "~/components/ui/toast";

import { Tip } from "../TipButton";

import { defaultPlace, type SlotPage } from "./workSlots.logic";

/**
 * Fleet fork: opening a charter's or item's page from the Work Items panel, either in the panel
 * itself (beside the list, where the item shows) or in the chat's browser panel. Only the panel
 * provides it; elsewhere (the phone, the hub's item page) a page has its one open action.
 */
export interface ArtifactOpener {
  readonly inPanel: (page: SlotPage) => void;
  readonly inBrowser: (url: string) => void;
}

export const ArtifactOpenContext = createContext<ArtifactOpener | null>(null);

const absolute = (href: string) => new URL(href, window.location.origin).href;

type MenuAnchor = Element | { readonly getBoundingClientRect: () => DOMRect };

/**
 * One page as one button showing its name: a click opens it in the Work Item panel; a right-click
 * (or Shift+F10 / the menu key) offers the other ways: here, the browser panel, a new tab, its
 * link. Without the panel's opener (the phone, the hub's item page) a click opens it through
 * `onOpen`, or in a new tab, and there is no menu.
 */
export function ArtifactRow(props: {
  readonly page: SlotPage;
  readonly onOpen?: ((url: string) => void) | undefined;
  readonly children?: React.ReactNode;
}) {
  const opener = use(ArtifactOpenContext);
  const { page } = props;
  const url = absolute(page.href);
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null);
  const newTab = () => window.open(url, "_blank", "noopener");
  const open = () => {
    if (opener) opener.inPanel(page);
    else if (props.onOpen) props.onOpen(url);
    else newTab();
  };
  const copy = () =>
    void navigator.clipboard.writeText(url).then(
      () => toastManager.add({ type: "success", title: "Link copied" }),
      () => toastManager.add({ type: "error", title: "Couldn't copy the link" }),
    );
  const button = (
    <button
      type="button"
      aria-haspopup={opener ? "menu" : undefined}
      onClick={open}
      onContextMenu={(event) => {
        if (!opener) return;
        event.preventDefault();
        const { clientX: x, clientY: y } = event;
        // From the keyboard the event has no pointer position: open it under the row.
        setAnchor(
          x === 0 && y === 0
            ? event.currentTarget
            : { getBoundingClientRect: () => new DOMRect(x, y, 0, 0) },
        );
      }}
      className="flex min-h-8 w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-start text-xs hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none"
    >
      <span className="min-w-0 flex-1 truncate font-medium text-info">{page.title}</span>
      {props.children}
    </button>
  );
  return (
    <li className="flex min-w-0">
      {opener ? (
        <Tip tip="Opens here. Right-click for other ways to open it.">{button}</Tip>
      ) : (
        button
      )}
      {opener ? (
        <Menu open={anchor !== null} onOpenChange={(next) => (next ? null : setAnchor(null))}>
          <MenuPopup anchor={anchor} align="start" side="bottom" sideOffset={2}>
            <MenuItem onClick={() => opener.inPanel(page)}>Open here</MenuItem>
            <MenuItem onClick={() => opener.inBrowser(url)}>Open in the browser panel</MenuItem>
            <MenuItem onClick={newTab}>Open in a new tab</MenuItem>
            <MenuSeparator />
            <MenuItem onClick={copy}>Copy link</MenuItem>
          </MenuPopup>
        </Menu>
      ) : null}
    </li>
  );
}

/** A page opened in the Work Item panel, with the way to the browser panel and back out. */
export function ArtifactFrame(props: {
  readonly page: SlotPage;
  readonly onBrowser: (url: string) => void;
  readonly onClose: () => void;
}) {
  const { page } = props;
  const hub = defaultPlace(page.href) === "panel";
  return (
    <section
      aria-label={page.title}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border bg-background shadow-sm"
    >
      <header className="flex shrink-0 items-center gap-2 border-b px-3.5 py-2">
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">{page.title}</h2>
        <Button size="sm" variant="outline" onClick={() => props.onBrowser(absolute(page.href))}>
          Open in browser
        </Button>
        <Button size="sm" variant="outline" onClick={props.onClose}>
          Close
        </Button>
      </header>
      {hub ? null : (
        <p className="shrink-0 border-b px-3.5 py-1.5 text-xs text-muted-foreground">
          This page signs in on its own site; if it stays blank here, open it in the browser panel.
        </p>
      )}
      <iframe
        title={page.title}
        src={absolute(page.href)}
        sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals"
        className="min-h-0 w-full flex-1 bg-background"
      />
    </section>
  );
}
