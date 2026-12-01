/**
 * Fleet fork: hub test sheets, for the Now tab and an item's Review tab. A sheet is matched to an
 * item by the story sheet the Desk made for it, a "#<n>" in its title that names the item or one
 * of its pull requests, or the chat recorded on the item having published it.
 */
import { type RefObject, useEffect, useEffectEvent, useState } from "react";

import type { CardChatState } from "./boardCards.logic";
import { useSendToChat } from "./deskSend";
import type { SheetDetail, SheetSummary } from "./deskSheets.logic";
import { hubPushConnected, onHubChange } from "./hubEvents";

export * from "./deskSheets.logic";

/** Closes a sheet (off the Board; its link still opens it), or reopens it. */
export async function closeSheet(id: string, closed: boolean): Promise<boolean> {
  const response = await fetch(`/fleet/artifacts/${encodeURIComponent(id)}/close`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ closed }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  return response?.ok === true;
}

const SHEET_POLL_MS = 60_000;

/** Every test sheet on the hub, refreshed each minute while the page is visible. */
export function useHubSheets(): SheetSummary[] {
  const [sheets, setSheets] = useState<SheetSummary[]>([]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the hub's artifact list for test sheets while open
  useEffect(() => {
    let live = true;
    const load = () =>
      fetch("/fleet/artifacts", { signal: AbortSignal.timeout(10_000) })
        .then((response) => (response.ok ? response.json() : null))
        .then(
          (body: { artifacts?: Array<SheetSummary & { kind: string }> } | null) => {
            if (live && body?.artifacts) {
              setSheets(body.artifacts.filter((artifact) => artifact.kind === "sheet"));
            }
          },
          () => undefined,
        );
    void load();
    const stopPush = onHubChange("sheets", () => void load());
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && !hubPushConnected()) void load();
    }, SHEET_POLL_MS);
    return () => {
      live = false;
      stopPush();
      clearInterval(timer);
    };
  }, []);
  return sheets;
}

/** One sheet's app block and rows, loaded when the Review tab shows it. */
export function useSheetDetail(id: string | null): SheetDetail | null {
  const [detail, setDetail] = useState<SheetDetail | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the sheet from the hub when the shown sheet changes
  useEffect(() => {
    if (!id) return;
    let live = true;
    fetch(`/fleet/artifacts/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(10_000) })
      .then((response) => (response.ok ? response.json() : null))
      .then(
        (body: (SheetDetail & { app?: SheetDetail["app"] }) | null) => {
          if (live && body) {
            const rows = (body as { state?: { rows?: Record<string, { status?: string }> } }).state
              ?.rows;
            setDetail({
              id,
              app: body.app ?? null,
              checklist: body.checklist === true,
              where: body.where?.env === "dev" || body.where?.env === "live" ? body.where : null,
              rows: body.rows ?? [],
              results: Object.fromEntries(
                Object.entries(rows ?? {}).flatMap(([rowId, row]) =>
                  row.status ? [[rowId, row.status]] : [],
                ),
              ),
            });
          }
        },
        () => undefined,
      );
    return () => {
      live = false;
    };
  }, [id]);
  return detail?.id === id ? detail : null;
}

/**
 * The sheet in `frame` hands its page its Submit (results go to the work chat) and, when
 * `onOpenLink` is given, its link clicks. Nothing else's messages are listened to.
 */
export function useSheetRelay(
  frame: RefObject<HTMLIFrameElement | null>,
  chat: CardChatState | null,
  title: string,
  onOpenLink?: (url: string) => void,
  /** After the chat got his submitted results. */
  onSubmitted?: () => void,
) {
  const sendToChat = useSendToChat();
  const openLink = useEffectEvent((url: string) => onOpenLink?.(url));
  const relaySubmit = useEffectEvent((id: string | undefined, submitted: string) => {
    const reply = (ok: boolean) =>
      frame.current?.contentWindow?.postMessage({ type: "t3-page:result", id, ok }, "*");
    if (!chat) {
      reply(false);
      return;
    }
    void sendToChat(
      chat,
      `Rigo submitted the test sheet "${title}":\n\n${submitted}\n\nRead the full results and his notes (t3-artifacts), fix what failed, tick the acceptance criteria that passed, then hand it back for a re-check or wrap up.`,
    ).then((ok) => {
      reply(ok);
      if (ok) onSubmitted?.();
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- relays the embedded sheet's link clicks and Submit
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      const message = event.data as { type?: string; id?: string; text?: string; url?: string };
      if (message?.type === "t3-page:open" && typeof message.url === "string") {
        openLink(message.url);
      } else if (message?.type === "t3-page:send" && typeof message.text === "string") {
        relaySubmit(message.id, message.text);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [frame]);
}
