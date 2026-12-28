import type { ScopedThreadRef } from "@t3tools/contracts";
import { LibraryIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";

import { useReleaseFlag } from "../releaseFlags";
import { signInState } from "../signIn/signIn";
import { activeCount } from "./chatArtifacts.logic";
import { reloadMyNotes, useChatArtifacts, useMyNotes } from "./chatArtifactsData";
import { ArtifactsPopup } from "./ArtifactsPopup";
import { ChatDocButton } from "./ChatDocButton";
import { CHAT_DOC_FLAG } from "./chatDoc.logic";

type ButtonProps = {
  readonly threadRef: ScopedThreadRef;
  /** "outline": a bordered button of its own, beside Items in the narrow chat header. */
  readonly look?: "tab" | "outline";
  /** The doc opens beside the chat: show the chat if Work Items fill the view. */
  readonly onBeside?: () => void;
};

/** The chat's button left of Work Items: its doc's button, or Artifacts before that. */
export function ArtifactsButton(props: ButtonProps) {
  return useReleaseFlag(CHAT_DOC_FLAG) ? (
    <ChatDocButton {...props} />
  ) : (
    <ArtifactsListButton {...props} />
  );
}

/**
 * Artifacts in the chat's Chat · Artifacts · Work Items switch, with how many are Active. It
 * opens the pop-up over the chat; the view under it doesn't change.
 */
function ArtifactsListButton(props: ButtonProps) {
  const { threadRef } = props;
  const look = props.look ?? "tab";
  const [open, setOpen] = useState(false);
  const artifacts = useChatArtifacts(threadRef.threadId);
  const signedIn = signInState.useSelect((state) => state.signedIn);
  const mine = useMyNotes(threadRef.threadId, signedIn);
  const count = activeCount(artifacts, mine.notes);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Artifacts: ${count} active`}
        data-artifacts-button=""
        onClick={() => {
          setOpen(true);
          void reloadMyNotes(threadRef.threadId);
        }}
        className={cn(
          look === "outline"
            ? "relative inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2 text-xs font-medium after:absolute after:inset-x-0 after:-inset-y-2 ipad:h-11 ipad:px-3"
            : cn(
                "flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 text-xs font-medium ipad:min-h-11 ipad:px-3 ipad:text-sm",
                open
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              ),
        )}
      >
        {look === "outline" ? (
          <>
            <LibraryIcon className="size-4" />
            {/* A phone keeps the chat's title readable: the icon and count say it there. */}
            <span className="max-sm:hidden">Artifacts</span>
          </>
        ) : (
          "Artifacts"
        )}
        {count > 0 ? (
          <span className="min-w-4 rounded-full bg-muted-foreground/15 px-1 text-center text-2xs leading-4 tabular-nums">
            {count}
          </span>
        ) : null}
      </button>
      <ArtifactsPopup
        open={open}
        onClose={() => setOpen(false)}
        threadRef={threadRef}
        artifacts={artifacts}
        notes={mine.notes}
        notesRefused={mine.refused}
        onNotesChanged={() => void reloadMyNotes(threadRef.threadId)}
      />
    </>
  );
}
