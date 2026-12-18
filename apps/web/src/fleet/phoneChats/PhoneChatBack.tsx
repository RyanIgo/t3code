import { useRouter } from "@tanstack/react-router";
import { ChevronLeftIcon } from "lucide-react";

import { Button } from "~/components/ui/button";

import { isChatPopup } from "../chatPopup/chatPopupMode";
import { usePhoneFixes } from "../phoneTabs/phoneFixes";
import { fleetChatOf, useHubSidebar } from "../sidebar/fleetSidebarData";
import { useRepoHref } from "../useRepoLinks";

/**
 * A chat on the phone goes up one level: ‹ to its repo's page, or to Chats for a chat no
 * repo claims. The tab bar is hidden there, so this and the phone's back are the way out.
 */
export function PhoneChatBack(props: {
  readonly environmentId: string;
  readonly threadId: string;
}) {
  const on = usePhoneFixes() && !isChatPopup;
  const hub = useHubSidebar();
  const { href } = useRepoHref();
  const router = useRouter();
  if (!on) return null;
  const app = fleetChatOf(hub, props.environmentId, props.threadId)?.app ?? null;
  const to = app ? href(app) : "/hub/chats";
  return (
    // The header has no room for the name beside the chat's title; the page it opens is named.
    <Button
      size="icon-xl"
      variant="ghost"
      aria-label={`Back to ${app ?? "Chats"}`}
      title={app ?? "Chats"}
      className="-mx-2 shrink-0 touch-manipulation"
      onClick={() => router.history.push(to)}
    >
      <ChevronLeftIcon />
    </Button>
  );
}
