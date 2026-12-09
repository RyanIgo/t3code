import { useNavigate } from "@tanstack/react-router";
import { ListChecksIcon } from "lucide-react";

import { useSidebar } from "~/components/ui/sidebar";
import { useNowMinute } from "~/hooks/useNowMinute";

import { isChatPopup } from "../chatPopup/chatPopupMode";
import { ChatRoleLine } from "../chatRole/ChatRoleSelect";
import { useOpenItem } from "../desktopHome/desktopParts";
import { itemHref, linkClick, repoHref } from "../fleetLinks";
import { NeedsAlert } from "../needs/NeedsColumn";
import { needsOfChat, useNeeds } from "../needs/needsData";
import { useFleetChat } from "../sidebar/fleetSidebarData";
import { chatItemCounts } from "../workItems/workItems";
import { useWorkItems } from "../workItems/workItemsStore";

/**
 * Fleet fork (#59): the line under a repo chat's top bar, in place of T3's chat list: the repo
 * (its page), which of its agents this chat is, the chat's open Work Items, and what it raised
 * to Rigo. Computer only (the phone has Items in the bar and Needs you on Now), and not in the
 * repo page's chat pop-up, which shows the chat alone.
 */
export function ChatRepoLine(props: { readonly environmentId: string; readonly threadId: string }) {
  const { isMobile } = useSidebar();
  const chat = useFleetChat(props.environmentId, props.threadId);
  if (isMobile || isChatPopup || !chat?.app) return null;
  return <RepoLine app={chat.app} environmentId={props.environmentId} threadId={props.threadId} />;
}

function RepoLine(props: {
  readonly app: string;
  readonly environmentId: string;
  readonly threadId: string;
}) {
  const navigate = useNavigate();
  const openItem = useOpenItem();
  const now = new Date(useNowMinute());
  const { items, loaded } = useWorkItems(props.threadId);
  const counts = chatItemCounts(items);
  const raised = needsOfChat(useNeeds(), props.threadId);
  const raisedCount = raised.needs.length + (raised.reminders?.length ?? 0);
  const openRepo = () =>
    void navigate({
      to: "/hub/$page",
      params: { page: "repos" },
      search: { path: `/fleet/project?app=${encodeURIComponent(props.app)}` },
    });
  return (
    <div
      data-chat-repo-line=""
      className="flex h-10 shrink-0 items-center gap-3 border-b bg-muted/40 pr-(--workspace-gutter-end) pl-(--workspace-gutter-start) text-xs"
    >
      <a
        href={repoHref(props.app)}
        onClick={linkClick(openRepo)}
        aria-label={`Open the ${props.app} repo page`}
        className="max-w-60 shrink-0 truncate font-semibold text-foreground hover:underline"
      >
        {props.app}
      </a>
      <ChatRoleLine app={props.app} threadId={props.threadId} className="shrink" />
      {loaded ? (
        <a
          href={itemHref(props.threadId, props.environmentId)}
          onClick={linkClick(() =>
            openItem({ threadId: props.threadId, environmentId: props.environmentId }),
          )}
          aria-label="Open this chat's Work Items in a Review tab"
          className="flex shrink-0 items-center gap-1 text-muted-foreground hover:text-foreground hover:underline"
        >
          <ListChecksIcon className="size-3.5" />
          {counts.open === 0
            ? "No open Work Items"
            : `${counts.open} open Work Item${counts.open === 1 ? "" : "s"}`}
          {counts.needsYou > 0 ? (
            <span className="ms-0.5 rounded-full bg-warning/15 px-1.5 text-2xs leading-4 font-semibold text-warning">
              {counts.needsYou} for you
            </span>
          ) : null}
        </a>
      ) : null}
      <span className="flex-1" />
      {raisedCount > 0 ? <NeedsAlert now={now} threadId={props.threadId} /> : null}
    </div>
  );
}
