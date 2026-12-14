import { type ReactNode } from "react";

import { type RepoItemRow, repoWorkItems } from "../desktopHome/desktopRepoData";
import { type HomeChat } from "../home/itemsHomeData";
import { type WorkItem } from "../workItems/workItems";
import { useWorkItems } from "../workItems/workItemsStore";
import { chatSettled } from "./repoItemsData";

/** One chat's items, read live, handed up with whether they have loaded. */
function ChatItems(props: {
  readonly threadId: string;
  readonly render: (
    items: ReadonlyArray<WorkItem>,
    loaded: boolean,
    error: string | null,
  ) => ReactNode;
}) {
  const { items, loaded, error } = useWorkItems(props.threadId);
  return <>{props.render(items, loaded, error)}</>;
}

interface Collected {
  readonly threadId: string;
  readonly environmentId: string | null;
  readonly chat: string | null;
  readonly items: ReadonlyArray<WorkItem>;
}

/** Every chat of the repo, read live: one store per chat, nested, then drawn together. */
export function WithRepoItems(props: {
  readonly chats: ReadonlyArray<HomeChat>;
  /** A chat whose read failed counts as read, so the list doesn't wait on it. */
  readonly settleOnError: boolean;
  readonly render: (rows: ReadonlyArray<RepoItemRow>, loaded: boolean) => ReactNode;
}) {
  const collect = (at: number, acc: ReadonlyArray<Collected>, loaded: boolean): ReactNode => {
    const chat = props.chats[at];
    if (!chat) return props.render(repoWorkItems(acc), loaded);
    return (
      <ChatItems
        threadId={chat.threadId}
        render={(items, chatLoaded, chatError) =>
          collect(
            at + 1,
            [
              ...acc,
              {
                threadId: chat.threadId,
                environmentId: chat.environmentId,
                chat: chat.chat,
                items,
              },
            ],
            loaded &&
              (props.settleOnError
                ? chatSettled({ loaded: chatLoaded, error: chatError })
                : chatLoaded),
          )
        }
      />
    );
  };
  return <>{collect(0, [], true)}</>;
}
