import { GlobeIcon, PanelTopIcon, XIcon } from "lucide-react";
import { createContext, use } from "react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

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

/**
 * One page as a row: its title opens it where it opens first (defaultPlace), the small button
 * beside it opens it the other way. Without the panel's opener: the title alone, opened by
 * `onOpen` or as a new tab.
 */
export function ArtifactRow(props: {
  readonly page: SlotPage;
  readonly onOpen?: ((url: string) => void) | undefined;
  readonly className?: string;
  readonly children?: React.ReactNode;
}) {
  const opener = use(ArtifactOpenContext);
  const { page } = props;
  const first = defaultPlace(page.href);
  const open = (place: "panel" | "browser") => {
    if (!opener) return props.onOpen?.(absolute(page.href));
    if (place === "panel") opener.inPanel(page);
    else opener.inBrowser(absolute(page.href));
  };
  const other = first === "panel" ? "browser" : "panel";
  return (
    <li className={cn("flex min-w-0 items-center gap-1.5 text-xs", props.className)}>
      <a
        href={absolute(page.href)}
        target="_blank"
        rel="noreferrer"
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
          if (!opener && !props.onOpen) return;
          event.preventDefault();
          open(first);
        }}
        className="min-w-0 flex-1 truncate py-0.5 text-info underline-offset-2 hover:underline"
      >
        {page.title}
      </a>
      {props.children}
      {opener ? (
        <Tip
          tip={other === "browser" ? "Open in the browser panel" : "Open in the Work Item panel"}
        >
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={`${page.title}: ${other === "browser" ? "open in the browser panel" : "open in the Work Item panel"}`}
            onClick={() => open(other)}
          >
            {other === "browser" ? <GlobeIcon /> : <PanelTopIcon />}
          </Button>
        </Tip>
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
        <Button size="xs" variant="outline" onClick={() => props.onBrowser(absolute(page.href))}>
          <GlobeIcon /> Open in the browser panel
        </Button>
        <Tip tip="Close the page">
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Close the page"
            onClick={props.onClose}
          >
            <XIcon />
          </Button>
        </Tip>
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
