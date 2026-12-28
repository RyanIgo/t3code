import type { ScopedThreadRef } from "@t3tools/contracts";
import { FileTextIcon } from "lucide-react";
import { useState } from "react";
import { createPortal } from "react-dom";

import { openUrlInPreview } from "~/browser/openFileInPreview";
import { recordVisitForThread } from "~/browserHistoryStore";
import { Menu, MenuItem, MenuPopup, MenuSeparator } from "~/components/ui/menu";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";
import { previewEnvironment } from "~/state/preview";
import { useAtomCommand } from "~/state/use-atom-command";

import { Tip } from "../TipButton";
import { artifactSections } from "./chatArtifacts.logic";
import { useChatArtifacts } from "./chatArtifactsData";
import { docButtonLabel, docChanged, openingTab, PAGES_TAB } from "./chatDoc.logic";
import { showDocPanel, useDocPanelTab, useDocSeen } from "./chatDocStore";
import { ChatDocPanel } from "./ChatDocPanel";

type MenuAnchor = Element | { readonly getBoundingClientRect: () => DOMRect };

/**
 * The chat's one button left of Work Items, named for its living doc ("Pages" in a chat
 * without one). A dot: the doc changed since it was read here. A click opens the doc beside the
 * chat (full screen on the phone); a right-click offers the work screen's other ways to open it.
 */
export function ChatDocButton(props: {
  readonly threadRef: ScopedThreadRef;
  readonly look?: "tab" | "outline";
  readonly onBeside?: (() => void) | undefined;
}) {
  const { threadRef } = props;
  const phone = props.look === "outline";
  const artifacts = useChatArtifacts(threadRef.threadId);
  const doc = artifacts.doc ?? null;
  const seen = useDocSeen(doc?.id ?? null);
  const beside = useDocPanelTab(threadRef.threadId);
  const [phoneTab, setPhoneTab] = useState<string | null>(null);
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null);
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  const open = phone ? phoneTab !== null : beside !== null;
  const changed = doc !== null && docChanged(doc, seen);
  const label = doc ? docButtonLabel(doc, artifacts.charters) : "Pages";
  const pages = doc
    ? 0
    : artifactSections(artifacts, [], true).reduce((sum, section) => sum + section.rows.length, 0);
  const url = doc ? new URL(`/a/${doc.id}`, window.location.origin).href : null;
  const firstTab = doc ? openingTab(doc, seen) : PAGES_TAB;

  const openHere = () => {
    if (phone) return setPhoneTab(firstTab);
    props.onBeside?.();
    showDocPanel(threadRef.threadId, firstTab);
  };
  const toggle = () =>
    open ? (phone ? setPhoneTab(null) : showDocPanel(threadRef.threadId, null)) : openHere();
  const inBrowser = async () => {
    if (!url) return;
    const result = await openUrlInPreview({ threadRef, url, openPreview }).catch(() => null);
    if (result?._tag === "Success") recordVisitForThread(threadRef, url);
    else window.open(url, "_blank", "noopener");
  };
  const copy = () => {
    if (!url) return;
    void navigator.clipboard.writeText(url).then(
      () => toastManager.add({ type: "success", title: "Link copied" }),
      () => toastManager.add({ type: "error", title: "Couldn't copy the link" }),
    );
  };

  const button = (
    <button
      type="button"
      aria-expanded={open}
      aria-haspopup={doc && !phone ? "menu" : undefined}
      aria-label={`${label}${changed ? ", changed since you read it" : ""}`}
      data-artifacts-button=""
      data-chat-doc-button=""
      onClick={toggle}
      onContextMenu={(event) => {
        if (!doc || phone) return;
        event.preventDefault();
        const { clientX: x, clientY: y } = event;
        // From the keyboard the event has no pointer position: open it under the button.
        setAnchor(
          x === 0 && y === 0
            ? event.currentTarget
            : { getBoundingClientRect: () => new DOMRect(x, y, 0, 0) },
        );
      }}
      className={cn(
        phone
          ? "relative inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2 text-xs font-medium after:absolute after:inset-x-0 after:-inset-y-2"
          : cn(
              "flex max-w-48 min-w-0 cursor-pointer items-center gap-1 rounded px-2 py-0.5 text-xs font-medium ipad:min-h-11 ipad:px-3 ipad:text-sm",
              open
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            ),
      )}
    >
      {phone ? (
        <>
          <FileTextIcon className="size-4" />
          {/* A phone keeps the chat's title readable: the icon and dot say it there. */}
          <span className="max-w-28 truncate max-sm:hidden">{label}</span>
        </>
      ) : (
        <span className="min-w-0 truncate">{label}</span>
      )}
      {pages > 0 ? (
        <span className="min-w-4 rounded-full bg-muted-foreground/15 px-1 text-center text-2xs leading-4 tabular-nums">
          {pages}
        </span>
      ) : null}
      {changed ? <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-success" /> : null}
    </button>
  );

  return (
    <>
      {doc && !phone ? (
        <Tip tip="Opens beside the chat. Right-click for other ways to open it.">{button}</Tip>
      ) : (
        button
      )}
      {doc && !phone ? (
        <Menu open={anchor !== null} onOpenChange={(next) => (next ? null : setAnchor(null))}>
          <MenuPopup anchor={anchor} align="start" side="bottom" sideOffset={2}>
            <MenuItem onClick={openHere}>Open beside the chat</MenuItem>
            <MenuItem onClick={() => void inBrowser()}>Open in the browser panel</MenuItem>
            <MenuItem onClick={() => url && window.open(url, "_blank", "noopener")}>
              Open in a new tab
            </MenuItem>
            <MenuSeparator />
            <MenuItem onClick={copy}>Copy link</MenuItem>
          </MenuPopup>
        </Menu>
      ) : null}
      {phone && phoneTab !== null
        ? createPortal(
            <div
              data-chat-doc-phone=""
              className="fixed inset-0 z-50 flex flex-col bg-background pt-safe pb-safe"
            >
              <ChatDocPanel
                threadRef={threadRef}
                tab={phoneTab}
                onTab={setPhoneTab}
                onClose={() => setPhoneTab(null)}
                phone
              />
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
