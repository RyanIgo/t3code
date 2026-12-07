import { useRouter } from "@tanstack/react-router";
import { ExternalLinkIcon, RocketIcon } from "lucide-react";
import { useState } from "react";

import { openReviewWindow } from "~/components/review/reviewWindow";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";

import { NeedsColumn } from "../needs/NeedsColumn";
import type { Need } from "../needs/needsData";
import { timeAgo } from "../workItems/workItems";
import { type HomeChat, useItemsHome } from "./itemsHomeData";

const blocked = () =>
  toastManager.add({
    type: "error",
    title: "The browser blocked the new window",
    description: "Allow pop-ups for this site.",
  });

function Pill(props: { readonly n: number; readonly label: string; readonly tone: string }) {
  if (props.n === 0) return null;
  return (
    <span className={cn("rounded-full px-1.5 text-2xs font-medium", props.tone)}>
      {props.n} {props.label}
    </span>
  );
}

function deployText(deploy: HomeChat["deploy"], now: Date): string | null {
  if (!deploy) return null;
  if (deploy.status === "running") return "deploying now";
  if (deploy.status === "requested")
    return `deploy asked for (${deploy.urgency === "now" ? "now" : "when free"})`;
  return `${deploy.status === "failed" ? "deploy failed" : "deployed"} ${timeAgo(deploy.at, now)}`;
}

function ChatCard(props: {
  readonly chat: HomeChat;
  readonly now: Date;
  readonly onOpen: (chat: HomeChat, item?: number) => void;
}) {
  const { chat, now } = props;
  const deploy = deployText(chat.deploy, now);
  return (
    <li
      className={cn(
        "rounded-lg border bg-background px-3 py-2",
        chat.counts.needsYou > 0 && "border-l-4 border-l-warning",
      )}
    >
      <button
        type="button"
        onClick={() => props.onOpen(chat)}
        className="flex w-full cursor-pointer items-center gap-2 text-left"
        aria-label="Open this chat and its Work Items in a new window"
      >
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">
          {chat.chat ?? "A chat on a machine that hasn't reported in"}
        </span>
        <ExternalLinkIcon className="size-3.5 shrink-0 text-muted-foreground" />
      </button>
      <div className="mt-1 flex flex-wrap items-center gap-1">
        <Pill n={chat.counts.needsYou} label="need you" tone="bg-warning/15 text-warning" />
        <Pill n={chat.counts.test} label="in test" tone="bg-fuchsia-500/10 text-fuchsia-600" />
        <Pill n={chat.counts.agent} label="with agent" tone="bg-info/10 text-info" />
        <Pill n={chat.counts.added} label="new" tone="bg-muted text-muted-foreground" />
        <Pill n={chat.counts.toDeploy} label="ready to deploy" tone="bg-success/15 text-success" />
        {deploy ? (
          <span className="ms-auto flex items-center gap-1 text-2xs text-muted-foreground">
            <RocketIcon className="size-3" /> {deploy}
          </span>
        ) : null}
      </div>
      {chat.needsYou.length > 0 ? (
        <ul className="mt-1.5 flex flex-col gap-0.5">
          {chat.needsYou.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => props.onOpen(chat, item.number)}
                className="flex w-full cursor-pointer gap-2 rounded px-1 text-left text-xs hover:bg-muted"
                aria-label={`Open #${item.number} in a new window`}
              >
                <span className="text-muted-foreground">#{item.number}</span>
                <span className="min-w-0 flex-1 truncate">{item.title}</span>
                <span className={cn(item.urgent ? "text-destructive" : "text-muted-foreground")}>
                  {item.why}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/**
 * Fleet fork (#16): the web home screen. Where Rigo stands across every chat's Work Items, by
 * repo, with the global Needs you list on the left. A chat or item opens in its own window.
 */
export function ItemsHome() {
  const home = useItemsHome();
  const router = useRouter();
  const [now] = useState(() => new Date());
  const open = (target: { environmentId: string | null; threadId: string }, item?: number) => {
    if (target.environmentId === null) {
      toastManager.add({
        type: "error",
        title: "That chat's machine hasn't reported in",
        description: "Open it from the sidebar.",
      });
      return;
    }
    const path = `/${encodeURIComponent(target.environmentId)}/${encodeURIComponent(target.threadId)}${item !== undefined ? `?item=${item}` : ""}`;
    if (!openReviewWindow(router.history.createHref(path))) blocked();
  };
  const openNeed = (need: Need) => open(need, need.item?.number);
  return (
    <div className="flex min-h-0 flex-1">
      <NeedsColumn now={now} onMoreInfo={openNeed} />
      <div className="min-h-0 flex-1 overflow-y-auto p-4 scrollbar-gutter-both">
        <div className="mx-auto flex max-w-4xl flex-col gap-4">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="text-lg font-semibold">Where you stand</h1>
            {home ? (
              <span className="text-sm text-muted-foreground">
                {home.totals.needsYou} need you · {home.totals.test} in test · {home.totals.agent}{" "}
                with agents · {home.totals.toDeploy} ready to deploy
              </span>
            ) : null}
          </div>
          {home === null ? (
            <p className="text-sm text-muted-foreground">Loading from the hub…</p>
          ) : home.repos.length === 0 ? (
            <p className="text-sm text-muted-foreground">No chat has Work Items yet.</p>
          ) : (
            home.repos.map((repo) => (
              <section key={repo.app ?? "-"}>
                <h2 className="mb-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  {repo.app ?? "Other chats"}
                </h2>
                <ul className="grid gap-2 md:grid-cols-2">
                  {repo.chats.map((chat) => (
                    <ChatCard key={chat.threadId} chat={chat} now={now} onOpen={open} />
                  ))}
                </ul>
              </section>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
