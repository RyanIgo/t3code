import { type ReactNode } from "react";

import { type RepoItemRow, repoWorkItems } from "../desktopHome/desktopRepoData";
import { type HomeChat } from "../home/itemsHomeData";
import { type LiveRuns, type WorkItem } from "../workItems/workItems";
import { useWorkItems } from "../workItems/workItemsStore";
import { chatSettled } from "./repoItemsData";

/** One chat's items, read live, handed up with whether they have loaded. */
function ChatItems(props: {
  readonly threadId: string;
  readonly render: (
    items: ReadonlyArray<WorkItem>,
    loaded: boolean,
    error: string | null,
    runs: LiveRuns | null,
  ) => ReactNode;
}) {
  const { items, loaded, error, meta } = useWorkItems(props.threadId);
  return <>{props.render(items, loaded, error, meta.runs ?? null)}</>;
}

interface Collected {
  readonly threadId: string;
  readonly environmentId: string | null;
  readonly chat: string | null;
  readonly items: ReadonlyArray<WorkItem>;
  readonly runs: LiveRuns | null;
}

/** Every chat of the repo, read live: one store per chat, nested, then drawn together. */
export function WithRepoItems(props: {
  readonly chats: ReadonlyArray<HomeChat>;
  /** tag each row with what is really happening (the chat list's rule). */
  readonly live?: boolean;
  readonly render: (rows: ReadonlyArray<RepoItemRow>, loaded: boolean) => ReactNode;
}) {
  const collect = (at: number, acc: ReadonlyArray<Collected>, loaded: boolean): ReactNode => {
    const chat = props.chats[at];
    if (!chat) return props.render(repoWorkItems(acc, props.live === true), loaded);
    return (
      <ChatItems
        threadId={chat.threadId}
        render={(items, chatLoaded, chatError, runs) =>
          collect(
            at + 1,
            [
              ...acc,
              {
                threadId: chat.threadId,
                environmentId: chat.environmentId,
                chat: chat.chat,
                items,
                runs,
              },
            ],
            // A chat whose read failed counts as read, so the list doesn't wait on it.
            loaded && chatSettled({ loaded: chatLoaded, error: chatError }),
          )
        }
      />
    );
  };
  return <>{collect(0, [], true)}</>;
}
