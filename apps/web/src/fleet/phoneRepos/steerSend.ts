import { refreshNeeds } from "../needs/needsData";
import { refreshPhoneNow } from "../phoneNow/phoneNowData";
import { changeWorkItems, freshWorkItems } from "../workItems/workItemsStore";
import { messageAgent, moveBacklogItem } from "./phoneReposData";
import { chipLabel, type SteerChip } from "./steer";

/** Realtime: the agents hear it now. Later: saved, picked up at the chat's daily time. */
export type SteerMode = "realtime" | "later";

export interface SteerOutcome {
  readonly sent: number;
  readonly failed: ReadonlyArray<{ readonly label: string; readonly error: string }>;
  /** Chats switched to Later so what was saved waits for the pickup. */
  readonly switched: number;
}

/**
 * Fleet fork (#8 stage B): carries out the chips Rigo kept, in order, through the hub's existing
 * endpoints: backlog lane moves, a Work Item's status (park), answers, and messages to an agent
 * (a Work Item it's told about, or onto the backlog). In Later, a chat that isn't already in Later
 * is switched to it first, so the hub holds what's sent until the daily pickup.
 */
export async function sendSteer(
  app: string,
  chips: ReadonlyArray<SteerChip>,
  mode: SteerMode,
): Promise<SteerOutcome> {
  const failed: Array<{ label: string; error: string }> = [];
  let sent = 0;
  let switched = 0;
  const laterReady = new Set<string>();
  const holdForLater = async (threadId: string) => {
    if (mode !== "later" || laterReady.has(threadId)) return;
    laterReady.add(threadId);
    const { meta } = await freshWorkItems(threadId);
    if (meta.mode === "later") return;
    await changeWorkItems(threadId, { op: "mode", mode: "later" });
    switched += 1;
  };
  for (const chip of chips) {
    try {
      switch (chip.kind) {
        case "lane":
          // #15: into Now, the item waits on the chosen agent's chat for its downtime (the hub
          // hands it over as a Work Item); Nobody keeps it unassigned. Later mode lets the hub
          // give it to the Developer.
          await moveBacklogItem(app, chip.backlogId, {
            lane: chip.lane,
            position: "top",
            ...(chip.lane === "now" && mode === "realtime"
              ? chip.tell
                ? { queuedFor: chip.tell.threadId }
                : { agent: null }
              : {}),
          });
          break;
        case "park":
          await holdForLater(chip.threadId);
          await changeWorkItems(chip.threadId, {
            op: "status",
            item: chip.itemId,
            status: "parked",
            reason: chip.reason.trim() || "Parked from Steer",
          });
          break;
        case "answer":
          await holdForLater(chip.threadId);
          await changeWorkItems(
            chip.threadId,
            chip.question
              ? { op: "answer", item: chip.itemId, question: chip.question, answer: chip.text }
              : { op: "block-answer", item: chip.itemId, answer: chip.text },
          );
          break;
        case "message":
          // Never into a dead chat: a chip with no live chat waits for Rigo to pick one.
          if (chip.missing) throw new Error(`No live ${chip.missing.name} chat`);
          if (chip.threadId !== null && chip.delivery !== "backlog")
            await holdForLater(chip.threadId);
          await messageAgent({
            app,
            threadId: chip.threadId,
            text: chip.text,
            delivery: chip.delivery,
            later: mode === "later",
          });
          break;
      }
      sent += 1;
    } catch (error) {
      const { verb, what } = chipLabel(chip, mode === "realtime");
      failed.push({
        label: `${verb}: ${what}`,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  await Promise.all([refreshPhoneNow(), refreshNeeds()]).catch(() => undefined);
  return { sent, failed, switched };
}
