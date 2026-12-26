import type { ScopedThreadRef } from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { ExternalLinkIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { cn } from "~/lib/utils";

import { itemHref, linkClick } from "../fleetLinks";
import { MILESTONE_LABELS, type ArtifactPage, type CharterSet } from "./chatArtifacts.logic";
import { linkMenuFrom } from "./linkMenuMessage";

type LinkMenu = (href: string, at: { x: number; y: number }) => void;

const TABS = ["charter", "plan", "schedule", "definitions"] as const;
const TAB_LABELS: Record<(typeof TABS)[number], string> = {
  charter: "Charter",
  plan: "Plan",
  schedule: "Schedule",
  definitions: "Definitions",
};

/** Opens the page beside: a click shows the chat's link menu right there, as ⋯ does. */
function PageLink(props: {
  readonly href: string;
  readonly linkMenu: LinkMenu;
  readonly children: ReactNode;
}) {
  return (
    <a
      href={props.href}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        props.linkMenu(props.href, { x: event.clientX, y: event.clientY });
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        props.linkMenu(props.href, { x: event.clientX, y: event.clientY });
      }}
      className="inline-flex items-center gap-1 text-xs underline hover:text-foreground"
    >
      {props.children}
    </a>
  );
}

function Bullets(props: { readonly title: string; readonly entries: ReadonlyArray<string> }) {
  if (props.entries.length === 0) return null;
  return (
    <section className="flex flex-col gap-1">
      <h4 className="text-xs font-semibold text-muted-foreground">{props.title}</h4>
      <ul className="list-disc ps-5 text-sm">
        {props.entries.map((entry) => (
          <li key={entry}>{entry}</li>
        ))}
      </ul>
    </section>
  );
}

/** A charter set: Charter › Plan › Schedule › Definitions, from its Work Items on the hub. */
export function CharterView(props: {
  readonly charter: CharterSet;
  readonly threadRef: ScopedThreadRef;
  readonly linkMenu: LinkMenu;
  readonly strip: ReactNode;
}) {
  const { charter, threadRef } = props;
  const router = useRouter();
  const [tab, setTab] = useState<(typeof TABS)[number]>("charter");
  const item = (number: number) => {
    const href = itemHref(threadRef.threadId, threadRef.environmentId, number);
    return (
      <a
        href={router.history.createHref(href)}
        onClick={linkClick(() => router.history.push(href))}
        className="underline hover:text-foreground"
      >
        #{number}
      </a>
    );
  };
  const hours = charter.milestones.reduce(
    (total, m) => total + (Number(m.estimate?.replace(/[^\d.]/g, "")) || 0),
    0,
  );
  return (
    <div className="flex flex-col gap-3 pb-4">
      <div className="flex flex-col gap-1 px-3 pt-3">
        <h3 className="text-base font-semibold">Charter: {charter.title}</h3>
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <span>Work Item {item(charter.number)}</span>
          {charter.page ? (
            <PageLink href={`/a/${charter.page}`} linkMenu={props.linkMenu}>
              The charter page <ExternalLinkIcon className="size-3" />
            </PageLink>
          ) : null}
        </p>
      </div>
      {props.strip}
      <div role="tablist" aria-label="Charter set" className="flex items-center gap-1 px-3">
        {TABS.map((value, index) => (
          <span key={value} className="flex items-center gap-1">
            {index > 0 ? <span className="text-xs text-muted-foreground/60">›</span> : null}
            <button
              type="button"
              role="tab"
              aria-selected={tab === value}
              onClick={() => setTab(value)}
              className={cn(
                "cursor-pointer rounded px-1.5 py-0.5 text-xs font-medium",
                tab === value
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {TAB_LABELS[value]}
            </button>
          </span>
        ))}
      </div>
      <div className="flex flex-col gap-3 px-3">
        {tab === "charter" ? (
          <>
            {charter.outcome ? (
              <section className="flex flex-col gap-1">
                <h4 className="text-xs font-semibold text-muted-foreground">Outcome</h4>
                <p className="text-sm">{charter.outcome}</p>
              </section>
            ) : null}
            <Bullets title="In scope" entries={charter.inScope} />
            <Bullets title="Out of scope" entries={charter.outOfScope} />
            <Bullets title="Risks and concerns" entries={charter.risks} />
          </>
        ) : tab === "plan" ? (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-1 pe-2 font-medium">#</th>
                <th className="py-1 pe-2 font-medium">Milestone</th>
                <th className="py-1 text-right font-medium">Est.</th>
              </tr>
            </thead>
            <tbody>
              {charter.milestones.map((m) => (
                <tr key={`${m.label}:${m.title}`} className="border-t">
                  <td className="py-1 pe-2 align-top text-xs whitespace-nowrap text-muted-foreground">
                    {m.label}
                    {m.number !== null ? <> · {item(m.number)}</> : null}
                  </td>
                  <td className="py-1 pe-2">{m.title}</td>
                  <td className="py-1 text-right text-xs whitespace-nowrap">{m.estimate ?? ""}</td>
                </tr>
              ))}
              {hours ? (
                <tr className="border-t font-medium">
                  <td />
                  <td className="py-1">Total</td>
                  <td className="py-1 text-right text-xs">~{hours}h</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        ) : tab === "schedule" ? (
          <>
            <p className="text-xs text-muted-foreground">
              Milestones land on your three daily check-ins: 9:00, 12:30 and 4:00.
            </p>
            <ul className="flex flex-col text-sm">
              {charter.milestones.map((m) => (
                <li
                  key={`${m.label}:${m.title}`}
                  className="flex items-baseline gap-2 border-t py-1"
                >
                  <span className="min-w-0 flex-1">
                    {m.label ? `${m.label} · ` : ""}
                    {m.title}
                  </span>
                  <span
                    className={cn(
                      "shrink-0 text-xs",
                      m.state === "next" || m.state === "at-your-test"
                        ? "font-medium text-foreground"
                        : "text-muted-foreground",
                    )}
                  >
                    {MILESTONE_LABELS[m.state]}
                  </span>
                </li>
              ))}
            </ul>
          </>
        ) : charter.definitions.length ? (
          <>
            <p className="text-xs text-muted-foreground">
              The terms and rules every agent on this charter works by.
            </p>
            <dl className="flex flex-col gap-2 text-sm">
              {charter.definitions.map((d) => (
                <div key={d.term}>
                  <dt className="font-medium">{d.term}</dt>
                  {d.meaning ? <dd className="text-muted-foreground">{d.meaning}</dd> : null}
                </div>
              ))}
            </dl>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            No definitions written on this charter yet. Its agent adds them as a "Definitions:"
            line.
          </p>
        )}
      </div>
    </div>
  );
}

/** A page published from the chat, shown here; a right-click on a link in it gives the link menu. */
export function PageView(props: {
  readonly page: ArtifactPage;
  readonly linkMenu: LinkMenu;
  readonly strip: ReactNode;
}) {
  const { page } = props;
  const href = `/a/${page.id}`;
  const frameRef = (frame: HTMLIFrameElement | null) => {
    if (!frame) return;
    // The page turns its link menu on only when told, so a page framed elsewhere keeps its own.
    const turnOn = () => frame.contentWindow?.postMessage({ type: "t3-page:link-menu-on" }, "*");
    frame.addEventListener("load", turnOn);
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow) return;
      const asked = linkMenuFrom(event.data);
      if (!asked) return;
      const box = frame.getBoundingClientRect();
      props.linkMenu(asked.url, { x: box.left + asked.x, y: box.top + asked.y });
    };
    window.addEventListener("message", onMessage);
    return () => {
      frame.removeEventListener("load", turnOn);
      window.removeEventListener("message", onMessage);
    };
  };
  return (
    <div className="flex h-full flex-col gap-2">
      <div className="flex flex-col gap-1 px-3 pt-3">
        <h3 className="text-base font-semibold">{page.title}</h3>
        <p className="text-xs text-muted-foreground">
          <PageLink href={href} linkMenu={props.linkMenu}>
            Open it elsewhere <ExternalLinkIcon className="size-3" />
          </PageLink>
        </p>
      </div>
      {props.strip}
      <iframe
        ref={frameRef}
        title={page.title}
        src={href}
        sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals"
        className="min-h-96 w-full flex-1 border-t bg-background"
      />
    </div>
  );
}
