import type { ScopedThreadRef } from "@t3tools/contracts";
import { ChevronLeftIcon, LockIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { cn } from "~/lib/utils";

import { signInState } from "../signIn/signIn";
import { TipButton } from "../TipButton";
import { artifactSections } from "./chatArtifacts.logic";
import { reloadMyNotes, useChatArtifacts, useMyNotes } from "./chatArtifactsData";
import { NOTES_TAB, PAGES_TAB, unseenTabs } from "./chatDoc.logic";
import { readDocTab, showDocPanel, useDocPanelTab, useDocSeen } from "./chatDocStore";
import { ArtifactsList } from "./ArtifactsPopup";
import { useReleaseFlag } from "../releaseFlags";

/** The chat's doc beside the chat, while its button has it open. */
export function ChatDocPane(props: { readonly threadRef: ScopedThreadRef }) {
  const tab = useDocPanelTab(props.threadRef.threadId);
  if (tab === null) return null;
  return (
    <div
      data-chat-doc-pane=""
      className="flex min-h-0 min-w-0 flex-1 flex-col border-l bg-background"
    >
      <ChatDocPanel
        threadRef={props.threadRef}
        tab={tab}
        onTab={(next) => showDocPanel(props.threadRef.threadId, next)}
        onClose={() => showDocPanel(props.threadRef.threadId, null)}
        phone={false}
      />
    </div>
  );
}

/**
 * The doc's parts as tabs (Charter, Plan, Sketches, Notes…), then Pages (the chat's other pages)
 * and My notes. The doc's tabs show its own hub page, whose tab strip this one replaces; My notes
 * are read with Rigo's sign-in only and are never part of the doc agents read.
 */
export function ChatDocPanel(props: {
  readonly threadRef: ScopedThreadRef;
  readonly tab: string;
  readonly onTab: (tab: string) => void;
  readonly onClose: () => void;
  readonly phone: boolean;
}) {
  const { threadRef, tab, onTab } = props;
  const diagrams = useReleaseFlag("8fe0e8c6ce7d-ok");
  // A diagram tab the doc page just added: shown here once the doc lists it.
  const wanted = useRef<string | null>(null);
  const artifacts = useChatArtifacts(threadRef.threadId);
  const signedIn = signInState.useSelect((state) => state.signedIn);
  const mine = useMyNotes(threadRef.threadId, signedIn);
  const doc = artifacts.doc ?? null;
  const seen = useDocSeen(doc?.id ?? null);
  const unseen = doc ? unseenTabs(doc, seen) : new Set<string>();
  const onDocTab = doc?.tabs.some((entry) => entry.key === tab) === true;
  const shown = onDocTab || tab === NOTES_TAB ? tab : PAGES_TAB;
  // The doc's page opens on the tab picked first (its first tab when that was Pages); later picks
  // are told to it, so it stays live.
  const [firstTab] = useState(tab);
  const frame = useRef<HTMLIFrameElement>(null);
  const pages = artifactSections(artifacts, [], true).reduce(
    (total, section) => total + section.rows.length,
    0,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records on this device that the shown tab was read, also when an agent changes it while it's open
  useEffect(() => {
    if (doc && onDocTab) readDocTab(doc, tab);
  }, [doc, onDocTab, tab]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens to the doc page's window (the iframe) for a diagram tab it added
  useEffect(() => {
    if (!diagrams) return;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      const data = event.data as { type?: unknown; key?: unknown } | null;
      if (data?.type === "t3-doc:shown" && typeof data.key === "string") wanted.current = data.key;
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [diagrams]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the panel's tab lives in the doc panel store; it moves once the hub's doc lists the added tab
  useEffect(() => {
    const key = wanted.current;
    if (key === null || !doc?.tabs.some((entry) => entry.key === key)) return;
    wanted.current = null;
    onTab(key);
  }, [doc, onTab]);

  const pick = (next: string) => {
    if (doc?.tabs.some((entry) => entry.key === next))
      frame.current?.contentWindow?.postMessage({ type: "t3-doc:tab", key: next }, "*");
    if (next === NOTES_TAB) void reloadMyNotes(threadRef.threadId);
    props.onTab(next);
  };

  const tabs = [
    ...(doc?.tabs.map((entry) => ({
      key: entry.key,
      label: entry.title,
      dot: unseen.has(entry.key),
      count: null as number | null,
      lock: false,
    })) ?? []),
    { key: PAGES_TAB, label: "Pages", dot: false, count: pages, lock: false },
    { key: NOTES_TAB, label: "My notes", dot: false, count: null, lock: true },
  ];

  return (
    <section
      aria-label={doc ? doc.title : "Pages"}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <div className="flex shrink-0 items-center gap-1 border-b ps-1 pe-1.5">
        {props.phone ? (
          <TipButton
            size="icon-sm"
            variant="ghost"
            label="Back to the chat"
            onClick={props.onClose}
          >
            <ChevronLeftIcon />
          </TipButton>
        ) : null}
        <div
          role="tablist"
          aria-label="The doc's parts"
          className="flex min-w-0 flex-1 gap-0.5 overflow-x-auto [scrollbar-width:none]"
        >
          {tabs.map((entry) => (
            <button
              key={entry.key}
              type="button"
              role="tab"
              aria-selected={shown === entry.key}
              onClick={() => pick(entry.key)}
              className={cn(
                "flex shrink-0 cursor-pointer items-center gap-1 border-b-2 px-2.5 py-2 text-xs whitespace-nowrap ipad:min-h-11",
                shown === entry.key
                  ? "border-primary font-semibold text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {entry.label}
              {entry.count ? (
                <span className="min-w-4 rounded-full bg-muted-foreground/15 px-1 text-center text-2xs leading-4 tabular-nums">
                  {entry.count}
                </span>
              ) : null}
              {entry.lock ? <LockIcon aria-label="Only you" className="size-3" /> : null}
              {entry.dot ? (
                <span aria-label="Changed" className="size-1.5 rounded-full bg-success" />
              ) : null}
            </button>
          ))}
        </div>
        {props.phone ? null : (
          <TipButton size="icon-sm" variant="ghost" label="Close" onClick={props.onClose}>
            <XIcon />
          </TipButton>
        )}
      </div>
      {doc ? (
        <iframe
          key={doc.id}
          ref={frame}
          title={doc.title}
          src={`/a/${doc.id}?embed&tab=${encodeURIComponent(firstTab)}`}
          sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals"
          className={cn("min-h-0 w-full flex-1 bg-background", !onDocTab && "hidden")}
        />
      ) : null}
      {onDocTab ? null : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <ArtifactsList
            scope={shown === NOTES_TAB ? "notes" : "pages"}
            threadRef={threadRef}
            artifacts={artifacts}
            notes={mine.notes}
            notesRefused={mine.refused}
            onNotesChanged={() => void reloadMyNotes(threadRef.threadId)}
          />
        </div>
      )}
    </section>
  );
}
