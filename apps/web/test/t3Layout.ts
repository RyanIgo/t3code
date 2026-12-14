import { setReviewView } from "~/components/review/reviewWindow";
import { showHomeChats } from "~/fleet/desktopHome/homeSidebar";

/**
 * Fleet fork: on a computer the fleet panel replaces T3's chat list and the one chat page opens
 * on its Work Items. Tests of T3's own sidebar and chat open the chat list and the
 * chat first, as ☰ → All chats and the Chat switch do, and put the fleet's defaults back after.
 */
export function showT3Layout(): Disposable {
  showHomeChats(true);
  setReviewView("chat");
  return {
    [Symbol.dispose]: () => {
      showHomeChats(false);
      setReviewView("items");
    },
  };
}
