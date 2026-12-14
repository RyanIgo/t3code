import { NEED_TYPES_FLAG } from "../needs/needsData";
import { useReleaseFlag } from "../releaseFlags";
import { useFleetChats } from "../sidebar/FleetSidebar";
import { buildNow } from "../sidebar/fleetSidebar.logic";
import { useHubSidebar } from "../sidebar/fleetSidebarData";
import {
  asksByChat,
  needWhere,
  type UrgentRow,
  usePhoneNow,
  withoutSnoozedRows,
} from "./phoneNowData";

const NO_QUIET: ReadonlySet<string> = new Set();

export const isRed = (row: UrgentRow) => (row.kind === "need" ? row.red : true);

/**
 * Fleet fork (#2, #11): every row only Rigo can unblock (raised needs, chats' questions, chats
 * waiting on an approval, hot fixes) less what's snoozed, red first then newest. Shared by the
 * phone's Now and the desktop home's For you.
 */
export function useUrgentRows() {
  const data = usePhoneNow();
  const hub = useHubSidebar();
  const { chats, byKey } = useFleetChats(NO_QUIET);
  const askChats = asksByChat(data.asks);
  // Needs you types on: a question lifted from a chat reply isn't in the Answer list, so it
  // stays a row of its own (it was counted but never listed).
  const typesOn = useReleaseFlag(NEED_TYPES_FLAG);
  const nowEntries = buildNow(chats, hub);
  const all: UrgentRow[] = [
    // Questions the phone can answer are the asks, one row per chat here.
    ...data.needs
      .filter(
        (need) =>
          !(
            need.kind === "question" &&
            needWhere(need) === "phone" &&
            !(typesOn && need.chatAsk !== undefined)
          ),
      )
      .map((need): UrgentRow => ({ kind: "need", need, red: need.urgent, at: need.at })),
    ...askChats.map((chat): UrgentRow => ({
      kind: "asks",
      chat,
      at: chat.asks.reduce((max, ask) => (ask.at > max ? ask.at : max), ""),
    })),
    ...nowEntries.flatMap((entry): UrgentRow[] => {
      if (entry.kind !== "chat") return [];
      if (entry.reason !== "approval" && entry.reason !== "question") return [];
      const thread = byKey.get(entry.chat.key);
      return [
        {
          kind: "chat",
          key: entry.chat.key,
          threadId: entry.chat.threadId,
          environmentId: entry.chat.environmentId,
          title: thread?.title ?? "A chat",
          reason: entry.reason,
          app: entry.app,
          at: entry.chat.at,
        },
      ];
    }),
    ...data.hotfixes.map((ticket): UrgentRow => ({ kind: "hotfix", ticket, at: ticket.at })),
  ].toSorted((a, b) => Number(isRed(b)) - Number(isRed(a)) || b.at.localeCompare(a.at));
  const { shown, hidden } = withoutSnoozedRows(all, data.rowSnoozes ?? []);
  return { data, urgent: shown, snoozedRows: hidden, nowEntries, chats, byKey };
}
