import { createContext, use } from "react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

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

/** The two ways to open a page, always in this order. */
const PLACES = [
  { label: "Open here", here: true },
  { label: "Open in browser", here: false },
] as const;

/**
 * One page as a row: its name, then two labelled buttons: Open here (the Work Item panel) and
 * Open in browser (the browser panel); `stacked` puts them one under the other, full width, for the
 * narrow side bar. Without the panel's opener (the phone, the hub's item page): one Open button.
 */
export function ArtifactRow(props: {
  readonly page: SlotPage;
  readonly onOpen?: ((url: string) => void) | undefined;
  readonly className?: string;
  readonly stacked?: boolean;
  readonly children?: React.ReactNode;
}) {
  const opener = use(ArtifactOpenContext);
  const { page } = props;
  const url = absolute(page.href);
  return (
    <li className={cn("flex min-w-0 flex-col gap-1 py-1 text-xs", props.className)}>
      <span className="flex min-w-0 items-baseline gap-1.5">
        <span className="min-w-0 flex-1 truncate font-medium">{page.title}</span>
        {props.children}
      </span>
      <span className={props.stacked ? "grid gap-1" : "flex flex-wrap gap-1.5"}>
        {opener ? (
          PLACES.map((place) => (
            <Button
              key={place.label}
              size="sm"
              variant="outline"
              aria-label={`${page.title}: ${place.label}`}
              onClick={() => (place.here ? opener.inPanel(page) : opener.inBrowser(url))}
            >
              {place.label}
            </Button>
          ))
        ) : (
          <Button
            size="sm"
            variant="outline"
            aria-label={`${page.title}: Open`}
            onClick={() =>
              props.onOpen ? props.onOpen(url) : window.open(url, "_blank", "noopener")
            }
          >
            Open
          </Button>
        )}
      </span>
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
