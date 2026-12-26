// For tests about what a review card does once posted, not about the review rules: an agent's
// card without a judge line gets one, and its item the end-to-end proof every review comes after
// (reviewRules.mjs). reviewRules.test.mjs covers the rules themselves.
import { hasPictureProof } from "../reviewRules.mjs";
import { changeItems as change } from "../workItems.mjs";

const PROOF = {
  kind: "proof",
  level: "e2e",
  text: "Walked it end to end",
  images: ["0123456789abcdef01234567.png"],
};

/** workItems' changeItems, with an agent's test card made review-ready first. */
export function changeItems(state, body, context) {
  if (context?.by !== "agent" || body?.op !== "comment" || body.kind !== "test" || "judge" in body)
    return change(state, body, context);
  const key = String(body.item ?? "").replace(/^#/, "");
  const item = state.items?.find((entry) => entry.id === key || String(entry.number) === key);
  if (!item) return change(state, body, context);
  const proved = hasPictureProof(item)
    ? item
    : {
        ...item,
        comments: [
          ...(item.comments ?? []),
          { ...PROOF, id: `proof-${item.id}`, by: "agent", at: context.at },
        ],
      };
  return change(
    { ...state, items: state.items.map((entry) => (entry === item ? proved : entry)) },
    { ...body, judge: `Whether ${item.title} reads right` },
    context,
  );
}
