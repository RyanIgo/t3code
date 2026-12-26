import { useLocation } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import { useSidebar } from "~/components/ui/sidebar";

/** A side list sliding over the page (iPad portrait) closes once a pick in it opens something. */
export function CloseOverlayOnNavigate() {
  const href = useLocation({ select: (location) => location.href });
  const { overlay, setOpenMobile } = useSidebar();
  const seen = useRef(href);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the sliding side list (owned by the sidebar) when the address changes
  useEffect(() => {
    if (seen.current === href) return;
    seen.current = href;
    if (overlay) setOpenMobile(false);
  }, [href, overlay, setOpenMobile]);
  return null;
}
