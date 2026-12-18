import { cn } from "~/lib/utils";

import { useItemsHome } from "../home/itemsHomeData";
import { useReleaseFlag } from "../releaseFlags";
import { nextLineView, type NextLineView } from "./repoAgentCards.logic";

/** The chat's last Next line, with the flag on; null otherwise. */
export function useNextLine(threadId: string | null): NextLineView | null {
  const home = useItemsHome();
  const on = useReleaseFlag("e0a98a70c669");
  return on ? nextLineView(home, threadId) : null;
}

/** Whose move it is, as its own row: a bold label, then up to two lines of what. */
export function NextLineRow(props: { readonly next: NextLineView; readonly className?: string }) {
  const { next } = props;
  return (
    <span
      data-next-line
      className={cn(
        "line-clamp-2 text-xs leading-snug",
        next.yours ? "text-warning-foreground" : "text-muted-foreground",
        props.className,
      )}
    >
      <span className="font-semibold">{next.label}:</span> {next.text}
    </span>
  );
}
