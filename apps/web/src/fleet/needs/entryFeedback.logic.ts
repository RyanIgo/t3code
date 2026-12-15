// Fleet fork: Rigo's Feedback on a Needs you entry (flag 84ca802419d4). One button opens a
// sub-screen with three kinds; this builds the hub write and says what is still missing.

import type { HistoryEvent } from "./needsData";

export const ENTRY_HISTORY_FLAG = "84ca802419d4";

export type FeedbackKind = "respond" | "better" | "fix";

const FEEDBACK_KINDS: ReadonlyArray<{
  readonly kind: FeedbackKind;
  readonly label: string;
  readonly hint: string;
  readonly placeholder: string;
}> = [
  {
    kind: "respond",
    label: "Respond",
    hint: "Reply to the agent about this question without picking a choice.",
    placeholder: "What you want the agent to know",
  },
  {
    kind: "better",
    label: "Enough to decide, could be better",
    hint: "A note for the agent on how to ask better next time.",
    placeholder: "How it could be asked better",
  },
  {
    kind: "fix",
    label: "Fix this option",
    hint: "Pick the choice that's wrong and say why. It goes back to the agent to rewrite.",
    placeholder: "What's wrong with it",
  },
];

/** The kinds this entry takes: a chat's own question can't be sent back to rewrite. */
export const kindsFor = (entry: { readonly chatAsk?: string | undefined }) =>
  FEEDBACK_KINDS.filter((kind) => kind.kind !== "fix" || entry.chatAsk === undefined);

/** The hub write for the feedback, or what is missing. */
export function feedbackBody(input: {
  readonly entryId: string | undefined;
  readonly kind: FeedbackKind | null;
  readonly text: string;
  readonly option: string | null;
}): { readonly body: Record<string, string> } | { readonly missing: string } {
  if (!input.entryId) return { missing: "This entry can't take feedback yet." };
  if (!input.kind) return { missing: "Pick what kind of feedback." };
  if (input.kind === "fix" && !input.option) return { missing: "Pick the choice that's wrong." };
  const text = input.text.trim();
  if (!text) return { missing: input.kind === "fix" ? "Say why it's wrong." : "Write your note." };
  return {
    body: {
      op: "entry-feedback",
      entry: input.entryId,
      kind: input.kind,
      text,
      ...(input.kind === "fix" && input.option ? { option: input.option } : {}),
    },
  };
}

const WHAT: Record<string, string> = {
  raised: "Asked",
  edited: "Edited",
  merged: "Answered with its twin",
  snoozed: "Snoozed",
  answered: "Answered",
  withdrawn: "Withdrawn",
  moved: "Moved to History",
  feedback: "Feedback",
  rewritten: "Rewritten",
};
const KIND: Record<string, string> = {
  respond: "respond",
  better: "could be better",
  fix: "fix this option",
};

/** One history line: "Feedback (fix this option: "Keep it"): Friday is too late". */
export function historyLine(event: HistoryEvent): string {
  const what = WHAT[event.what] ?? event.what;
  const kind = event.kind ? (KIND[event.kind] ?? event.kind) : null;
  const detail = [kind, event.option ? `"${event.option}"` : null].filter(Boolean).join(": ");
  return `${what}${detail ? ` (${detail})` : ""}${event.text ? `: ${event.text}` : ""}`;
}
