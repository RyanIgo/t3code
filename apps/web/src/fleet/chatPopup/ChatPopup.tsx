import { Maximize2Icon, XIcon } from "lucide-react";
import { useState } from "react";

import { Dialog, DialogPopup } from "~/components/ui/dialog";

import { chatHref, itemHref } from "../fleetLinks";
import { useOpenChat } from "../phoneNow/phoneParts";
import { TipButton } from "../TipButton";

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
  return (
    <Dialog open={chat !== null} onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup
        showCloseButton={false}
        bottomStickOnMobile={false}
        className="flex h-[85dvh] w-full flex-col overflow-hidden sm:max-w-5xl"
      >
        {chat ? (
          <PopupBody
            key={`${chat.threadId}:${chat.start ?? "chat"}`}
            chat={chat}
            onClose={props.onClose}
          />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

function PopupBody(props: { readonly chat: PopupChat; readonly onClose: () => void }) {
  const { chat } = props;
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
      <div className="flex items-center gap-1 border-b px-3 py-1.5">
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">
          <span className="me-1.5 font-normal text-muted-foreground">Quick look ·</span>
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
                className={
                  tab === entry
                    ? "cursor-pointer rounded-full bg-primary px-2.5 py-0.5 text-primary-foreground"
                    : "cursor-pointer rounded-full px-2.5 py-0.5 text-muted-foreground"
                }
              >
                {entry === "chat" ? "Chat" : "Work item"}
              </button>
            ))}
          </span>
        ) : null}
        <TipButton
          size="icon-sm"
          variant="ghost"
          label="Open the chat"
          onClick={() => {
            props.onClose();
            openChat(chat.threadId, chat.environmentId);
          }}
        >
          <Maximize2Icon />
        </TipButton>
        <TipButton size="icon-sm" variant="ghost" label="Close" onClick={props.onClose}>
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
