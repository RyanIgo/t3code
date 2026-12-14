import type { ScopedThreadRef } from "@t3tools/contracts";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  ExternalLinkIcon,
  MonitorIcon,
  SmartphoneIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

import { resolveBrowserDefaults } from "~/browser/browserDefaults";
import { ServerBrowserSurface } from "~/browser/ServerBrowserSurface";
import { Spinner } from "~/components/ui/spinner";
import { updatePreviewServerSnapshot } from "~/previewStateStore";
import { previewEnvironment } from "~/state/preview";
import { useAtomCommand } from "~/state/use-atom-command";

import { appPaneTarget } from "../review/appLinks";
import { useAppLight } from "../review/useAppOnline";
import { useMachineStatus } from "../review/useMachineStatus";
import { TipButton } from "../TipButton";
import { cn } from "~/lib/utils";

/** How wide the preview draws the app: the whole pane, or a phone's width. */
export type PreviewSize = "desktop" | "phone";
/** A common phone's CSS width; the app below it lays out as on a phone. */
const PHONE_WIDTH_PX = 390;

/**
 * Fleet fork: a link from a Work Item shown beside it where the chat itself isn't open (the hub
 * home). A localhost link opens in T3's browser on the chat's machine, so it works from any
 * computer; without that browser it is framed at the machine's own address, or the panel says
 * why it can't show.
 */
export function ItemsBrowserPane(props: {
  readonly threadRef: ScopedThreadRef;
  readonly url: string;
  readonly onClose: () => void;
  /** With `onSize`, a Desktop / Phone switch in the header. */
  readonly size?: PreviewSize;
  readonly onSize?: (size: PreviewSize) => void;
}) {
  const phone = props.size === "phone";
  const status = useMachineStatus(props.threadRef.environmentId);
  const target = appPaneTarget({ ...props, ...status, machineBaseUrl: status.baseUrl });
  return (
    <section
      aria-label="App"
      className="flex min-h-0 min-w-0 flex-[3] flex-col border-l bg-background"
    >
      <header className="flex h-9 shrink-0 items-center gap-1 border-b px-2">
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {target.kind === "machine-browser" ? `${status.machine} · ` : null}
          {props.url}
        </span>
        {props.onSize ? <SizeSwitch size={props.size ?? "desktop"} onSize={props.onSize} /> : null}
        {target.kind === "frame" ? (
          <TipButton
            size="icon-xs"
            variant="ghost"
            label="Open in a new tab"
            onClick={() => window.open(target.url, "_blank", "noopener")}
          >
            <ExternalLinkIcon />
          </TipButton>
        ) : null}
        <TipButton size="icon-xs" variant="ghost" label="Close" onClick={props.onClose}>
          <XIcon />
        </TipButton>
      </header>
      <div
        className={cn("flex min-h-0 flex-1 flex-col", phone && "bg-muted/40 py-2")}
        data-preview-size={props.size}
      >
        <div
          className={cn(
            "flex min-h-0 w-full flex-1 flex-col",
            phone && "mx-auto max-w-full border bg-background shadow-sm",
          )}
          style={phone ? { width: PHONE_WIDTH_PX } : undefined}
        >
          {target.kind === "machine-browser" ? (
            <MachineBrowser
              key={target.url}
              threadRef={props.threadRef}
              url={target.url}
              machine={status.machine}
            />
          ) : target.kind === "frame" ? (
            <FramedApp key={target.url} url={target.url} machine={status.machine} />
          ) : (
            <PaneReason text={target.reason} />
          )}
        </div>
      </div>
    </section>
  );
}

/** Desktop (the whole pane) or Phone (a phone's width): the app re-lays itself out to fit. */
function SizeSwitch(props: {
  readonly size: PreviewSize;
  readonly onSize: (size: PreviewSize) => void;
}) {
  return (
    <div role="group" aria-label="Preview size" className="flex items-center rounded-md border">
      {(
        [
          { size: "desktop", label: "Desktop: the full width", Icon: MonitorIcon },
          { size: "phone", label: `Phone: ${PHONE_WIDTH_PX}px wide`, Icon: SmartphoneIcon },
        ] as const
      ).map(({ size, label, Icon }) => (
        <TipButton
          key={size}
          size="icon-xs"
          variant={props.size === size ? "secondary" : "ghost"}
          label={label}
          aria-pressed={props.size === size}
          onClick={() => props.onSize(size)}
        >
          <Icon />
        </TipButton>
      ))}
    </div>
  );
}

function PaneReason(props: { readonly text: string }) {
  return (
    <p role="status" className="flex flex-1 items-start gap-2 p-6 text-sm text-muted-foreground">
      <TriangleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
      {props.text}
    </p>
  );
}

/** The link in T3's browser on the chat's machine, streamed here. */
function MachineBrowser(props: {
  readonly threadRef: ScopedThreadRef;
  readonly url: string;
  readonly machine: string;
}) {
  const { environmentId, threadId } = props.threadRef;
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  const [tab, setTab] = useState<{ readonly tabId: string } | { readonly error: string } | null>(
    null,
  );
  const open = useEffectEvent(async () => {
    const defaults = await resolveBrowserDefaults().catch(() => null);
    const result = await openPreview({
      environmentId,
      input: {
        threadId,
        url: props.url,
        runtime: "server",
        ...(defaults === null
          ? {}
          : {
              viewport: defaults.viewport,
              profileId: defaults.profileId,
              zoomFactor: defaults.zoomFactor,
              colorScheme: defaults.appearance,
            }),
      },
    });
    if (result._tag === "Success") {
      updatePreviewServerSnapshot(props.threadRef, result.value);
      return { tabId: result.value.tabId };
    }
    const error = squashAtomCommandFailure(result);
    return {
      error: `${props.machine} couldn't open ${props.url}${error instanceof Error ? `: ${error.message}` : "."}`,
    };
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens the link in the browser on the chat's machine (another system) once per link
  useEffect(() => {
    let cancelled = false;
    void open().then((next) => {
      if (!cancelled) setTab(next);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  if (tab === null)
    return (
      <p className="flex flex-1 items-center justify-center gap-2 text-xs text-muted-foreground">
        <Spinner className="size-3" /> Opening on {props.machine}…
      </p>
    );
  if ("error" in tab) return <PaneReason text={tab.error} />;
  return (
    <div className="relative min-h-0 flex-1">
      <ServerBrowserSurface
        environmentId={environmentId}
        threadId={threadId}
        tabId={tab.tabId}
        visible
        className="absolute inset-0"
      />
    </div>
  );
}

/** The page at an address this computer reaches, unless the hub finds nothing answering there. */
function FramedApp(props: { readonly url: string; readonly machine: string }) {
  const { state } = useAppLight(props.url, null);
  if (state === "offline") {
    const port = new URL(props.url).port;
    return (
      <PaneReason
        text={`Nothing answers at ${props.url}: the app isn't running${port ? `, or port ${port} isn't exposed on ${props.machine} (tailscale serve)` : ""}.`}
      />
    );
  }
  return (
    // oxlint-disable-next-line react/iframe-missing-sandbox -- the app under review needs its own scripts and sign-in
    <iframe src={props.url} title={props.url} className="min-h-0 w-full flex-1 border-0" />
  );
}
