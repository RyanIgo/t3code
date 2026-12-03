import type { ScopedThreadRef } from "@t3tools/contracts";
import { useRef } from "react";

import { usePageDictation } from "./usePageDictation";

/** Fleet fork: the chat's Page, the hub's editor (fleet/hub/workpage.html) for this thread. */
export function WorkPageFrame(props: { readonly threadRef: ScopedThreadRef }) {
  const frame = useRef<HTMLIFrameElement>(null);
  usePageDictation(frame, props.threadRef);
  const src = `/fleet/workpage?thread=${encodeURIComponent(props.threadRef.threadId)}`;
  return (
    // oxlint-disable-next-line react/iframe-missing-sandbox -- the hub's own same-origin page; a sandbox allowing its scripts would protect nothing
    <iframe
      ref={frame}
      key={src}
      src={src}
      title="Page"
      allow="clipboard-write; fullscreen; microphone"
      className="block size-full border-0 bg-background"
    />
  );
}
