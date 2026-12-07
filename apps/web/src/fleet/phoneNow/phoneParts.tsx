import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { MicIcon, MonitorIcon, SendIcon, SmartphoneIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";
import { useVisibleThreadShells } from "~/state/entities";
import { buildThreadRouteParams } from "~/threadRoutes";

import { useDictation } from "../workItems/dictation";

/** "📱 Phone" or "💻 Needs a computer": whether Rigo can act on it from here. */
export function WhereTag(props: {
  readonly where: "phone" | "computer";
  readonly short?: boolean;
}) {
  const phone = props.where === "phone";
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-px text-2xs font-semibold",
        phone ? "bg-success/15 text-success-foreground" : "bg-muted text-muted-foreground",
      )}
    >
      {phone ? <SmartphoneIcon className="size-3" /> : <MonitorIcon className="size-3" />}
      {phone ? "Phone" : props.short ? "Computer" : "Needs a computer"}
    </span>
  );
}

export const failToast = (error: unknown) =>
  toastManager.add({
    type: "error",
    title: "Couldn't send that",
    description: error instanceof Error ? error.message : String(error),
  });

/** Opens a chat by thread id, among the chats this T3 knows. */
export function useOpenChat() {
  const navigate = useNavigate();
  const threads = useVisibleThreadShells();
  return (threadId: string, environmentId: string | null) => {
    const found = threads.find(
      (thread) =>
        thread.id === threadId &&
        (environmentId === null || thread.environmentId === environmentId),
    );
    if (!found) {
      toastManager.add({ type: "warning", title: "That chat isn't on a machine you can reach" });
      return;
    }
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(found.environmentId, found.id)),
    });
  };
}

/** Reply in your own words: type, or tap the mic to dictate. */
export function ReplyBox(props: {
  readonly placeholder?: string;
  readonly busy: boolean;
  readonly sendLabel?: string;
  readonly onSend: (text: string) => void;
}) {
  const [text, setText] = useState("");
  const dictation = useDictation((spoken) =>
    setText((current) => (current ? `${current} ${spoken}` : spoken)),
  );
  return (
    <form
      className="flex items-end gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!text.trim()) return;
        dictation.stop();
        props.onSend(text.trim());
        setText("");
      }}
    >
      <Textarea
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder={props.placeholder ?? "Or reply in your own words"}
        className="min-h-11 flex-1"
      />
      {dictation.supported ? (
        <Button
          type="button"
          size="icon-xl"
          variant={dictation.listening ? "destructive" : "outline"}
          aria-label={dictation.listening ? "Stop dictating" : "Dictate"}
          onClick={dictation.toggle}
        >
          <MicIcon />
        </Button>
      ) : null}
      <Button
        type="submit"
        size="icon-xl"
        aria-label={props.sendLabel ?? "Send"}
        disabled={props.busy || !text.trim()}
      >
        <SendIcon />
      </Button>
    </form>
  );
}
