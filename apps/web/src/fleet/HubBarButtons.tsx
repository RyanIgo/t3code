import { useNavigate } from "@tanstack/react-router";
import { HomeIcon, PanelLeftIcon } from "lucide-react";

import { isChatPopup } from "./chatPopup/chatPopupMode";
import { resetHomeView, showHomeChats, useHomeChatsShown } from "./desktopHome/homeSidebar";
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
