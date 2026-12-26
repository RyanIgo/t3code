import { cardLines } from "../reviewQueue/reviewQueueData";
import { type ItemComment, openComments, type WorkItem } from "../workItems/workItems";

/** The testing ladder's agent rungs, in the order they're climbed. */
export type Rung = "code" | "check" | "e2e" | "live";

export const RUNG_LABEL: Record<Rung, string> = {
  code: "Code tests",
  check: "Agent check",
  e2e: "End-to-end",
  live: "Live check",
};

/** How a count of each rung reads: "2 code test runs". */
const RUNG_COUNTED: Record<Rung, string> = {
  code: "code test run",
  check: "agent check",
  e2e: "end-to-end run",
  live: "live check",
};

export interface Proof {
  readonly id: string;
  readonly rung: Rung;
  readonly at: string;
  readonly text: string;
  readonly result: string | null;
  readonly build: string | null;
  readonly images: ReadonlyArray<string>;
  /** An agent check's auditor word, once given. */
  readonly audit: string | null;
}

export interface ReviewCard {
  readonly id: string;
  readonly title: string;
  /** The one sentence he is judging, when the card leads with one. */
  readonly judge: string | null;
  readonly preview: string | null;
}

export interface PastReview {
  readonly id: string;
  readonly at: string;
  readonly outcome: "pass" | "fail";
  readonly title: string | null;
}

export interface Testing {
  /** What the agents proved, oldest first. */
  readonly proofs: ReadonlyArray<Proof>;
  /** Rigo's review waiting on the item (open test cards). */
  readonly review: ReadonlyArray<ReviewCard>;
  /** What he said on earlier reviews, oldest first. */
  readonly reviewed: ReadonlyArray<PastReview>;
  /** One line on what is his, when no review is waiting. */
  readonly yours: string;
}

const RUNG_ORDER: ReadonlyArray<Rung> = ["code", "check", "e2e", "live"];

const proofOf = (comment: ItemComment): Proof | null =>
  comment.kind === "proof" && !comment.withdrawnAt
    ? {
        id: comment.id,
        rung: comment.level ?? "code",
        at: comment.at,
        text: comment.text,
        result: comment.result ?? null,
        build: comment.build,
        images: comment.images,
        audit: null,
      }
    : null;

/**
 * an item's testing, as its Testing section shows it: what the agents proved (code tests,
 * the agent check on plumbing, end-to-end runs with pictures, the live check), and what is his:
 * only a review of how a new screen looks, reads and fits.
 */
export function itemTesting(
  item: Pick<WorkItem, "comments" | "kind" | "check" | "status" | "passed">,
): Testing {
  const proofs = item.comments.flatMap((comment) => proofOf(comment) ?? []);
  if (item.check)
    proofs.push({
      id: "check",
      rung: "check",
      at: item.check.at,
      text: item.check.what,
      result: item.check.result || null,
      build: item.check.build || null,
      images: [],
      audit: item.check.audit
        ? `${item.check.audit.outcome === "confirmed" ? "Auditor confirmed" : "Auditor disputed"}: ${item.check.audit.text}`
        : null,
    });
  const cards = new Map(item.comments.map((comment) => [comment.id, comment]));
  const review = openComments(item)
    .filter((comment) => comment.kind === "test")
    .map((comment) => ({
      id: comment.id,
      title: cardLines(comment.text).title,
      judge: comment.judge ?? null,
      preview: comment.preview,
    }));
  const reviewed = item.comments.flatMap((comment) =>
    comment.kind === "result" && comment.outcome
      ? [
          {
            id: comment.id,
            at: comment.at,
            outcome: comment.outcome,
            title: comment.testId
              ? cardLines(cards.get(comment.testId)?.text ?? "").title || null
              : null,
          },
        ]
      : [],
  );
  const last = reviewed.at(-1);
  const yours =
    item.kind === "plumbing"
      ? "Nothing for you: there's nothing to see, so it passes on the agent check."
      : last?.outcome === "fail"
        ? "You asked for changes: the agent is fixing them and posts a new review here."
        : last?.outcome === "pass" || item.passed
          ? "Nothing for you: you passed its review."
          : item.status === "done"
            ? "Nothing for you."
            : "Nothing yet: the agents prove it works first, then ask you to review how it looks.";
  return {
    proofs: proofs.toSorted(
      (a, b) => RUNG_ORDER.indexOf(a.rung) - RUNG_ORDER.indexOf(b.rung) || a.at.localeCompare(b.at),
    ),
    review,
    reviewed,
    yours,
  };
}

/** The pictures of the item's latest end-to-end proof, which a review shows above its answer. */
export function reviewPictures(item: Pick<WorkItem, "comments">): {
  readonly text: string;
  readonly images: ReadonlyArray<string>;
} | null {
  const proof = item.comments.findLast(
    (comment) => comment.kind === "proof" && comment.level === "e2e" && comment.images.length > 0,
  );
  return proof ? { text: proof.text, images: proof.images } : null;
}

/** The section's one line while folded: "Agents: 2 code tests, 1 end-to-end · Yours: a review". */
export function testingLine(testing: Testing): string {
  const counts = RUNG_ORDER.flatMap((rung) => {
    const n = testing.proofs.filter((proof) => proof.rung === rung).length;
    return n === 0 ? [] : [`${n} ${RUNG_COUNTED[rung]}${n === 1 ? "" : "s"}`];
  });
  const agents = counts.length > 0 ? `Agents proved: ${counts.join(", ")}` : "Agents: nothing yet";
  const yours =
    testing.review.length === 0
      ? null
      : testing.review.length === 1
        ? "Yours: 1 review"
        : `Yours: ${testing.review.length} reviews`;
  return [agents, yours].filter(Boolean).join(" · ");
}
