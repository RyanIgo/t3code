import { useRouter } from "@tanstack/react-router";
import { ChevronRightIcon, RocketIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";

import { linkClick, phoneItemAddress } from "../fleetLinks";
import { type AgentChat, agentChat, type RepoPage } from "../phoneRepos/phoneReposData";
import { openDeploy, type ItemsMeta } from "./workItems";
import { useWorkItems } from "./workItemsStore";
import { deploysHref, releaseChatOf, releaseLines } from "./releaseScreen";

export interface ReadChat {
  readonly threadId: string;
  readonly meta: ItemsMeta;
  readonly loaded: boolean;
}

/** Each chat's Work Items, read live (one store per chat), handed down together. */
function WithChatMetas(props: {
  readonly threadIds: ReadonlyArray<string>;
  readonly children: (chats: ReadonlyArray<ReadChat>) => ReactNode;
}) {
  const collect = (at: number, acc: ReadonlyArray<ReadChat>): ReactNode => {
    const threadId = props.threadIds[at];
    if (threadId === undefined) return props.children(acc);
    return (
      <ChatMeta
        key={threadId}
        threadId={threadId}
        render={(chat) => collect(at + 1, [...acc, chat])}
      />
    );
  };
  return <>{collect(0, [])}</>;
}

function ChatMeta(props: {
  readonly threadId: string;
  readonly render: (chat: ReadChat) => ReactNode;
}) {
  const { meta, loaded } = useWorkItems(props.threadId);
  return <>{props.render({ threadId: props.threadId, meta, loaded })}</>;
}

/** The repo's agent chats that can hold its releases (each agent's live chat). */
export function releaseCandidates(page: RepoPage, nowMs: number): ReadonlyArray<AgentChat> {
  return page.roster.flatMap((agent) => {
    const chat = agentChat(agent, nowMs);
    return chat ? [chat] : [];
  });
}

// The sidebar's phone breakpoint; read here because the Work Items may sit outside its provider.
const onPhone = () =>
  typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches;

/** Opens a chat's Deploys: in place, or the phone's Work Items screen on a phone. */
export function useDeploysLink() {
  const router = useRouter();
  const hrefOf = (threadId: string, environmentId: string | null) => {
    const href = deploysHref(threadId, environmentId);
    const phone = onPhone() ? phoneItemAddress(href) : null;
    return phone ? `${phone}&panel=deploys` : href;
  };
  return {
    hrefOf,
    open: (threadId: string, environmentId: string | null) =>
      router.history.push(hrefOf(threadId, environmentId)),
  };
}

/**
 * A chat with no release of its own: its Deploys row opens the repo's release chat's Deploys and
 * says where that is. `own` (the chat's own row) shows while nothing else holds a release.
 */
export function RepoDeploysRow(props: {
  readonly page: RepoPage;
  readonly threadId: string;
  readonly now: Date;
  readonly own: ReactNode;
}) {
  const candidates = releaseCandidates(props.page, props.now.getTime()).filter(
    (chat) => chat.threadId !== props.threadId,
  );
  return (
    <WithChatMetas threadIds={candidates.map((chat) => chat.threadId)}>
      {(chats) => {
        const release = releaseChatOf(chats.filter((chat) => chat.loaded));
        const chat = release
          ? candidates.find((entry) => entry.threadId === release.threadId)
          : undefined;
        if (!release || !chat) return props.own;
        return (
          <ElsewhereRow
            chat={chat}
            lines={releaseLines(release.meta, props.now)}
            running={openDeploy(release.meta.deploys)?.status === "running"}
          />
        );
      }}
    </WithChatMetas>
  );
}

function ElsewhereRow(props: {
  readonly chat: AgentChat;
  readonly lines: ReadonlyArray<string>;
  readonly running: boolean;
}) {
  const link = useDeploysLink();
  const environmentId = props.chat.environmentId ?? null;
  return (
    <a
      href={link.hrefOf(props.chat.threadId, environmentId)}
      onClick={linkClick(() => link.open(props.chat.threadId, environmentId))}
      className="mb-2 flex w-full cursor-pointer items-center gap-2 rounded-lg border bg-background px-2.5 py-2 text-left hover:border-foreground/25"
    >
      <RocketIcon
        className={cn("size-4 shrink-0 text-primary", props.running && "animate-pulse")}
      />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">Deploys</span>
        {props.lines.map((line) => (
          <span key={line} className="block text-2xs leading-snug text-muted-foreground">
            {line}
          </span>
        ))}
        <span className="block truncate text-2xs text-muted-foreground italic">
          in {props.chat.title ?? "the repo's dev chat"}
        </span>
      </span>
      <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </a>
  );
}
