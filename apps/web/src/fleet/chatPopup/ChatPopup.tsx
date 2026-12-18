import { Maximize2Icon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Dialog, DialogPopup } from "~/components/ui/dialog";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";

import { chatHref, itemHref } from "../fleetLinks";
import { useOpenChat } from "../phoneNow/phoneParts";
import { usePhoneFixes } from "../phoneTabs/phoneFixes";
import { TipButton } from "../TipButton";
import { isQuickLookEntry, pushQuickLook } from "./quickLookHistory";

export interface PopupChat {
  readonly threadId: string;
  readonly environmentId: string | null;
  readonly title: string;
  /** The Work Item it was opened for: Chat and Work item tabs switch between the two. */
  readonly item?: { readonly number: number; readonly title: string } | undefined;
  /** Which tab opens first; the chat unless said. */
  readonly start?: "chat" | "item" | undefined;
}

/** `href` with `popup` added, so the page in the frame shows itself alone. */
const inPopup = (href: string) => `${href}${href.includes("?") ? "&" : "?"}popup`;

/**
 * Fleet fork (#35): a chat over the page it was opened from, to read and reply without leaving.
 * Open the chat opens it as the window's chat; Close (or Escape) returns to the page.
 */
export function ChatPopup(props: {
  readonly chat: PopupChat | null;
  readonly onClose: () => void;
}) {
  const { chat } = props;
  const phone = usePhoneFixes();
  const open = chat !== null;
  const closed = useStableCallback(props.onClose);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the phone's back button is the browser history: an entry of its own while open
  useEffect(() => {
    if (!phone || !open) return;
    pushQuickLook(window.history);
    const onPop = () => {
      if (!isQuickLookEntry(window.history.state)) closed();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [phone, open, closed]);
  // Closed from the page (X, Escape, a tap outside): step back off its entry, which closes it.
  const close = () => {
    if (phone && isQuickLookEntry(window.history.state)) window.history.back();
    else props.onClose();
  };
  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogPopup
        showCloseButton={false}
        bottomStickOnMobile={false}
        className={cn(
          "flex h-[85dvh] w-full flex-col overflow-hidden sm:max-w-5xl",
          phone && "overscroll-contain",
        )}
      >
        {chat ? (
          <PopupBody
            key={`${chat.threadId}:${chat.start ?? "chat"}`}
            chat={chat}
            phone={phone}
            onClose={close}
            onExpanded={props.onClose}
          />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

function PopupBody(props: {
  readonly chat: PopupChat;
  readonly phone: boolean;
  readonly onClose: () => void;
  /** Expand took the page to the chat: close without stepping back. */
  readonly onExpanded: () => void;
}) {
  const { chat, phone } = props;
  const openChat = useOpenChat();
  const [tab, setTab] = useState<"chat" | "item">(chat.item ? (chat.start ?? "chat") : "chat");
  // Chats open in place; this pop-up is only a labelled Quick look.
  const href =
    tab === "item" && chat.item
      ? inPopup(itemHref(chat.threadId, chat.environmentId, chat.item.number))
      : (() => {
          const own = chatHref(chat.threadId, chat.environmentId);
          return own ? inPopup(own) : undefined;
        })();
  return (
    <>
      <div className={cn("flex items-center gap-1 border-b px-3", phone ? "py-1" : "py-1.5")}>
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">
          {phone ? null : (
            <span className="me-1.5 font-normal text-muted-foreground">Quick look ·</span>
          )}
          {tab === "item" && chat.item
            ? chat.item.number === 0
              ? chat.item.title
              : `#${chat.item.number} ${chat.item.title}`
            : chat.title}
        </h2>
        {chat.item ? (
          <span className="flex shrink-0 rounded-full border p-0.5 text-xs">
            {(["chat", "item"] as const).map((entry) => (
              <button
                key={entry}
                type="button"
                aria-pressed={tab === entry}
                onClick={() => setTab(entry)}
                className={cn(
                  "cursor-pointer touch-manipulation rounded-full px-2.5",
                  phone ? "min-h-11 px-3" : "py-0.5",
                  tab === entry ? "bg-primary text-primary-foreground" : "text-muted-foreground",
                )}
              >
                {entry === "chat" ? "Chat" : "Work item"}
              </button>
            ))}
          </span>
        ) : null}
        <TipButton
          size={phone ? "icon-xl" : "icon-sm"}
          variant="ghost"
          label="Open the chat"
          onClick={() => {
            if (phone) {
              // The chat page takes Quick look's history entry, so back goes to the page under it.
              props.onExpanded();
              openChat(chat.threadId, chat.environmentId, { replace: true });
              return;
            }
            props.onClose();
            openChat(chat.threadId, chat.environmentId);
          }}
        >
          <Maximize2Icon />
        </TipButton>
        <TipButton
          size={phone ? "icon-xl" : "icon-sm"}
          variant="ghost"
          label="Close"
          onClick={props.onClose}
        >
          <XIcon />
        </TipButton>
      </div>
      {href ? (
        // oxlint-disable-next-line react/iframe-missing-sandbox -- this app's own page, same origin
        <iframe
          key={href}
          src={href}
          title={tab === "item" ? "Work item" : chat.title}
          className="min-h-0 w-full flex-1 border-0 bg-background"
        />
      ) : (
        <p className="p-6 text-sm text-muted-foreground">
          This chat's machine hasn't reported in, so it can't open here. Open full screen instead.
        </p>
      )}
    </>
  );
}
