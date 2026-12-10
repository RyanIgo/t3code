import type { ScopedThreadRef } from "@t3tools/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { ArchiveIcon, Trash2Icon } from "lucide-react";
import { type ReactElement, useState } from "react";

import { Button } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { toastManager } from "~/components/ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useThreadActions } from "~/hooks/useThreadActions";

import type { WorkItem } from "./workItems";
import { changeWorkItems } from "./workItemsStore";
import { settle } from "../settle";

/**
 * Fleet fork (#29): delete a Work Item, and archive or delete the chat, from the top of the Items
 * panel. Stash stays the way to set an item aside; Delete removes it for good.
 */

function Tip(props: { readonly tip: string; readonly children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger render={props.children} />
      <TooltipPopup>{props.tip}</TooltipPopup>
    </Tooltip>
  );
}

const iconButton =
  "cursor-pointer rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground [&_svg]:size-4";

function failed(title: string, error: unknown) {
  toastManager.add({
    type: "error",
    title,
    description: error instanceof Error ? error.message : String(error),
  });
}

/** A trash icon that asks once in a popover before it runs `onConfirm`. */
function DeletePopover(props: {
  readonly label: string;
  readonly tip: string;
  readonly question: string;
  readonly detail: string;
  readonly onConfirm: () => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const confirm = async () => {
    setBusy(true);
    await settle(
      async () => {
        if (await props.onConfirm()) setOpen(false);
      },
      () => {
        setBusy(false);
      },
    );
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tip tip={props.tip}>
        <PopoverTrigger
          aria-label={props.label}
          render={<button type="button" className={iconButton} />}
        >
          <Trash2Icon />
        </PopoverTrigger>
      </Tip>
      <PopoverPopup align="end" width="md" padding="compact">
        <div className="flex flex-col gap-2 text-sm">
          <p className="font-medium">{props.question}</p>
          <p className="text-xs text-muted-foreground">{props.detail}</p>
          <div className="flex justify-end gap-1.5">
            <Button size="xs" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button size="xs" variant="destructive" disabled={busy} onClick={() => void confirm()}>
              <Trash2Icon /> Delete
            </Button>
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

/** Trash icon beside Close: asks once, then removes the item from this chat's Work Items. */
export function ItemDeletePopover(props: {
  readonly threadId: string;
  readonly item: Pick<WorkItem, "id" | "number" | "title">;
  readonly onDeleted: () => void;
}) {
  return (
    <DeletePopover
      label={`Delete #${props.item.number}`}
      tip="Delete this item for good"
      question={`Delete #${props.item.number} ${props.item.title}?`}
      detail="It and its comments are gone for good. To set it aside instead, use Stash."
      onConfirm={async () => {
        try {
          await changeWorkItems(props.threadId, { op: "remove", item: props.item.id });
        } catch (error) {
          failed(`Couldn't delete #${props.item.number}`, error);
          return false;
        }
        props.onDeleted();
        toastManager.add({ type: "success", title: `Deleted #${props.item.number}` });
        return true;
      }}
    />
  );
}

/** Archive and Delete for the chat itself, beside its role dropdown. */
export function ChatArchiveDelete(props: {
  readonly threadRef: ScopedThreadRef;
  readonly title: string;
}) {
  // Our own confirm: the desktop dialog behind confirmAndDeleteThread is missing on the web.
  const { archiveThread, deleteThread } = useThreadActions();
  const report = (title: string, result: Parameters<typeof isAtomCommandInterrupted>[0]) => {
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      failed(title, squashAtomCommandFailure(result));
    }
  };
  return (
    <span className="flex shrink-0 items-center">
      <Tip tip="Archive this chat (undo from the notice, or Settings → Archived)">
        <button
          type="button"
          aria-label="Archive this chat"
          className={iconButton}
          onClick={() =>
            void archiveThread(props.threadRef).then((result) =>
              report("Couldn't archive this chat", result),
            )
          }
        >
          <ArchiveIcon />
        </button>
      </Tip>
      <DeletePopover
        label="Delete this chat"
        tip="Delete this chat and its history for good"
        question={`Delete the chat "${props.title}"?`}
        detail="Its conversation history is gone for good. Archive keeps it instead."
        onConfirm={async () => {
          const result = await deleteThread(props.threadRef);
          report("Couldn't delete this chat", result);
          return result._tag !== "Failure";
        }}
      />
    </span>
  );
}
