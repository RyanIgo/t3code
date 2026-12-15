import { cn } from "~/lib/utils";

import { useItemsHome } from "../home/itemsHomeData";
import { useHubHome } from "../phoneRepos/phoneReposData";
import { useReleaseFlag } from "../releaseFlags";
import { useNeeds } from "./needsData";
import {
  NEED_WORD,
  type NeedWord,
  oneList,
  type OneList,
  type WordCounts,
  wordChips,
  wordsText,
} from "./oneList.logic";

/** Every screen reads the one hub list, grouped by repo then agent (Dev stage while Rigo tries it). */
const ONE_LIST_FLAG = "a95a7bc8224d";

export const useOneListOn = () => useReleaseFlag(ONE_LIST_FLAG);

/** The one list from what the screens already read (Needs you, the repos, the Work Items summary). */
export function useOneList(): OneList {
  const needs = useNeeds();
  const repos = useHubHome().repos;
  const items = useItemsHome();
  return oneList(needs.needs, needs.toTest ?? [], {
    repos,
    chats: (items?.repos ?? []).flatMap((repo) => repo.chats),
  });
}

const WORD_TONE: Record<NeedWord, string> = {
  fix: "bg-destructive/12 text-destructive",
  approve: "bg-warning/15 text-warning-foreground",
  answer: "bg-guest/15 text-guest-foreground",
  test: "bg-info/12 text-info-foreground",
};

/** One number, then a chip per word ("3  Fix 1 · Answer 2"); nothing when nothing waits. */
export function WordChips(props: {
  readonly words: WordCounts;
  readonly total: number;
  /** Leave the number out (a heading that already shows it). */
  readonly noNumber?: boolean;
  readonly className?: string;
}) {
  if (props.total === 0) return null;
  return (
    <span
      role="note"
      aria-label={`${props.total} waiting on you: ${wordsText(props.words)}`}
      className={cn("inline-flex flex-wrap items-center gap-1", props.className)}
    >
      {props.noNumber ? null : (
        <span className="rounded-full bg-foreground/85 px-1.5 text-2xs leading-4 font-semibold text-background tabular-nums">
          {props.total}
        </span>
      )}
      {wordChips(props.words).map((chip) => (
        <span
          key={chip.word}
          className={cn(
            "rounded-full px-1.5 text-2xs leading-4 font-semibold whitespace-nowrap",
            WORD_TONE[chip.word],
          )}
        >
          {NEED_WORD[chip.word]} {chip.n}
        </span>
      ))}
    </span>
  );
}
