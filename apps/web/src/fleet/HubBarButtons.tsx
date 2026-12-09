import { useNavigate } from "@tanstack/react-router";
import { HomeIcon, PanelLeftIcon } from "lucide-react";

import { isReviewWindow } from "~/components/review/reviewWindow";

import { isChatPopup } from "./chatPopup/chatPopupMode";
import {
  resetHomeView,
  showHomeChats,
  useHomeChatsShown,
  useHubOwnsWindow,
} from "./desktopHome/homeSidebar";
import { TipButton } from "./TipButton";

/** #32, #34, #53: hub screens have no T3 chat list, so their bar carries Home. */
export function HomeButton() {
  const navigate = useNavigate();
  // Inside a chat pop-up, Home would move the pop-up, not the page behind it.
  if (isChatPopup) return null;
  return (
    <TipButton
      size="icon-sm"
      variant="ghost"
      label="Home"
      onClick={() => {
        resetHomeView();
        void navigate({ to: "/hub/$page", params: { page: "overview" } });
      }}
    >
      <HomeIcon />
    </TipButton>
  );
}

/** Brings T3's chat list back for this visit, as on the home. */
export function ChatListToggle() {
  const shown = useHomeChatsShown();
  if (isChatPopup) return null;
  return (
    <TipButton
      size="icon-sm"
      variant="ghost"
      label={shown ? "Hide T3's chat list" : "Show T3's chat list"}
      aria-pressed={shown}
      onClick={() => showHomeChats(!shown)}
    >
      <PanelLeftIcon />
    </TipButton>
  );
}

/**
 * #59: a repo chat's bar, where its chat list is hidden: Home, then the list's button. The Review
 * window and the repo page's chat pop-up never have the list, so they get neither.
 */
export function ChatBarButtons() {
  const owns = useHubOwnsWindow();
  if (!owns || isReviewWindow() || isChatPopup) return null;
  return (
    <span className="flex shrink-0 items-center gap-1">
      <HomeButton />
      <ChatListToggle />
    </span>
  );
}
