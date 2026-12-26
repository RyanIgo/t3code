import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { MicIcon, MonitorIcon, SendIcon, SmartphoneIcon } from "lucide-react";
import { createContext, type ReactNode, use, useState } from "react";

import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";
import { useVisibleThreadShells } from "~/state/entities";
import { useEnvironments } from "~/state/environments";
import { buildThreadRouteParams } from "~/threadRoutes";

import { useTablet } from "../touch/ipad";
import { openSignIn, refusalToast, signInOffered, signInState } from "../signIn/signIn";
import { useDictation } from "../workItems/dictation";
import { Tip } from "../TipButton";

/**
 * Fleet fork (#12): set by the desktop home. At a computer everything can be done, so the phone's
 * Phone / Needs a computer tags, greyed computer-only actions and phone-only hints are left out.
 */
const AtComputer = createContext(false);

export function AtComputerProvider(props: { readonly children: ReactNode }) {
  return <AtComputer value>{props.children}</AtComputer>;
}

/**
 * Drawn on the desktop (a computer), not on the phone. An iPad counts as a computer, even in
 * Split View's phone layout: its browser opens the preview, so nothing waits for a computer.
 */
export function useAtComputer(): boolean {
  const desktop = use(AtComputer);
  const tablet = useTablet();
  return desktop || tablet;
}

/**
 * Fleet fork (#13): the machine a chat runs on, for every chat link in the panel: what the hub
 * heard from that machine, else this browser's name for the chat's environment (found by the
 * chat's id when the hub hasn't heard where it runs).
 */
export function useMachineOf(): (
  environmentId: string | null | undefined,
  hubMachine?: string | null,
  threadId?: string | null,
) => string | null {
  const { environments } = useEnvironments();
  const threads = useVisibleThreadShells();
  return (environmentId, hubMachine, threadId) => {
    if (hubMachine) return hubMachine;
    const env =
      environmentId ??
      (threadId ? threads.find((thread) => thread.id === threadId)?.environmentId : null);
    return environments.find((environment) => environment.environmentId === env)?.label ?? null;
  };
}

/** A chat this browser can reach, by id: its title and environment; null when it can't. */
export function useChatOf(): (
  threadId: string,
) => { readonly title: string; readonly environmentId: string } | null {
  const threads = useVisibleThreadShells();
  return (threadId) => {
    const thread = threads.find((entry) => entry.id === threadId);
    return thread ? { title: thread.title, environmentId: thread.environmentId } : null;
  };
}

/** "📱 Phone" or "💻 Needs a computer": whether Rigo can act on it from here. */
export function WhereTag(props: {
  readonly where: "phone" | "computer";
  readonly short?: boolean;
}) {
  const phone = props.where === "phone";
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-px text-2xs font-semibold whitespace-nowrap",
        phone ? "bg-success/15 text-success-foreground" : "bg-muted text-muted-foreground",
      )}
    >
      {phone ? <SmartphoneIcon className="size-3" /> : <MonitorIcon className="size-3" />}
      {phone ? "Phone" : props.short ? "Computer" : "Needs a computer"}
    </span>
  );
}

/**
 * A phone page's top bar. The sidebar button floats at the top left of every page, so the
 * title starts to its right, and the bar stays put while the page scrolls under it.
 */
export function PhoneTopBar(props: {
  readonly title: ReactNode;
  readonly detail?: ReactNode;
  readonly start?: ReactNode;
  readonly end?: ReactNode;
  readonly bordered?: boolean;
}) {
  // ☰ shows on every phone page, so every bar leaves room for it.
  return (
    <header
      className={cn(
        "flex h-(--workspace-topbar-height) shrink-0 items-center gap-2 bg-background pe-2",
        "ps-(--workspace-titlebar-content-left)",
        props.bordered && "border-b",
      )}
    >
      {props.start}
      <span className="flex min-w-0 flex-1 items-baseline gap-2">
        <span className="min-w-0 truncate text-xl font-bold">{props.title}</span>
        {props.detail ? (
          <span className="shrink-0 text-xs text-muted-foreground">{props.detail}</span>
        ) : null}
      </span>
      {props.end}
    </header>
  );
}

export const failToast = (error: unknown) => {
  // Signed out on this device, a refused write offers Sign in right on the toast.
  const shown = refusalToast(
    error instanceof Error ? error.message : String(error),
    signInState.current(),
    signInOffered(),
  );
  toastManager.add({
    type: "error",
    title: shown.title,
    description: shown.description,
    ...(shown.offerSignIn
      ? { actionProps: { children: "Sign in", onClick: () => void openSignIn() } }
      : {}),
  });
};

/** Opens a chat by thread id, among the chats this T3 knows. */
export function useOpenChat() {
  const navigate = useNavigate();
  const threads = useVisibleThreadShells();
  return (
    threadId: string,
    environmentId: string | null,
    options?: { readonly replace?: boolean },
  ) => {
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
      ...(options?.replace ? { replace: true } : {}),
    });
  };
}

/** A chat's address among the chats this T3 knows; null when no machine here has it. */
export function useChatPath() {
  const threads = useVisibleThreadShells();
  return (threadId: string, environmentId: string | null): string | null => {
    const found = threads.find(
      (thread) =>
        thread.id === threadId &&
        (environmentId === null || thread.environmentId === environmentId),
    );
    return found
      ? `/${encodeURIComponent(found.environmentId)}/${encodeURIComponent(found.id)}`
      : null;
  };
}

/** Reply in your own words: type, or tap the mic to dictate. */
export function ReplyBox(props: {
  readonly placeholder?: string;
  readonly busy: boolean;
  readonly sendLabel?: string;
  /** One line that grows, with small buttons: for a narrow column at a computer. */
  readonly compact?: boolean;
  /** Focus the box when it shows (opened in a sheet on purpose). */
  readonly autoFocus?: boolean;
  readonly onSend: (text: string) => void;
}) {
  const buttonSize = props.compact ? "icon-sm" : "icon-xl";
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
        autoFocus={props.autoFocus}
        className={cn("flex-1", !props.compact && "min-h-11")}
        {...(props.compact ? { size: "sm" as const, rows: 1 } : {})}
      />
      {dictation.supported ? (
        <Tip tip={dictation.listening ? "Stop dictating" : "Dictate"}>
          <Button
            type="button"
            size={buttonSize}
            variant={dictation.listening ? "destructive" : "outline"}
            aria-label={dictation.listening ? "Stop dictating" : "Dictate"}
            onClick={dictation.toggle}
          >
            <MicIcon />
          </Button>
        </Tip>
      ) : null}
      <Tip tip={props.sendLabel ?? "Send"}>
        <Button
          type="submit"
          size={buttonSize}
          aria-label={props.sendLabel ?? "Send"}
          disabled={props.busy || !text.trim()}
        >
          <SendIcon />
        </Button>
      </Tip>
    </form>
  );
}
