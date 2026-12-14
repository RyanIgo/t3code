import { useEffect, useState } from "react";

import { observeResize } from "~/lib/observeResize";

import { onePageLayout } from "./onePage";

/**
 * Whether the Work Items list fits beside the middle column's minimum, with the right panel
 * closed and open, measured on the page's row. Only those answers are kept, so the chat page
 * re-renders when one flips, not on every pixel of a resize. Null until measured.
 */
export function useOnePageFit(row: HTMLElement | null): {
  readonly closed: boolean | null;
  readonly open: boolean | null;
} {
  const [closed, setClosed] = useState<boolean | null>(null);
  const [open, setOpen] = useState<boolean | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the page's row to fold the list on a narrow window
  useEffect(() => {
    if (row === null) return;
    const measure = () => {
      const rowWidth = row.clientWidth;
      setClosed(onePageLayout({ rowWidth, listWanted: true, panelOpen: false }).list);
      setOpen(onePageLayout({ rowWidth, listWanted: true, panelOpen: true }).list);
    };
    measure();
    return observeResize(row, measure);
  }, [row]);
  return { closed, open };
}
