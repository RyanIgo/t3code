import { Maximize2Icon, XIcon } from "lucide-react";

import { Dialog, DialogPopup } from "~/components/ui/dialog";

import { chatHref } from "../fleetLinks";
import { useOpenChat } from "../phoneNow/phoneParts";
import { TipButton } from "../TipButton";

export interface PopupChat {
  readonly threadId: string;
  readonly environmentId: string | null;
  readonly title: string;
}

/**
 * Fleet fork (#35): a chat over the page it was opened from, to read and reply without leaving.
 * Open the chat opens it as the window's chat; Close (or Escape) returns to the page.
 */
export function ChatPopup(props: {
  readonly chat: PopupChat | null;
  readonly onClose: () => void;
}) {
  const openChat = useOpenChat();
  // Chats open in place; this pop-up is only a labelled Quick look.
  const { chat } = props;
  const href = chat ? chatHref(chat.threadId, chat.environmentId) : undefined;
  return (
    <Dialog open={chat !== null} onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup
        showCloseButton={false}
        bottomStickOnMobile={false}
        className="flex h-[85dvh] w-full flex-col overflow-hidden sm:max-w-5xl"
      >
        {chat ? (
          <>
            <div className="flex items-center gap-1 border-b px-3 py-1.5">
              <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">
                <span className="me-1.5 font-normal text-muted-foreground">Quick look ·</span>
                {chat.title}
              </h2>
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
              // oxlint-disable-next-line react/iframe-missing-sandbox -- this app's own chat page, same origin
              <iframe
                src={`${href}?popup`}
                title={chat.title}
                className="min-h-0 w-full flex-1 border-0 bg-background"
              />
            ) : (
              <p className="p-6 text-sm text-muted-foreground">
                This chat's machine hasn't reported in, so it can't open here. Open full screen
                instead.
              </p>
            )}
          </>
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}
