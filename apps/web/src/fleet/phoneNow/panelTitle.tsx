import { createContext, type ReactNode, use } from "react";

import { SheetTitle } from "~/components/ui/sheet";
import { cn } from "~/lib/utils";

/**
 * Fleet fork (#11 pass 3): the phone's sheets also draw inline, in the desktop home's right-hand
 * area. There is no dialog around them then, so the title is a plain heading.
 */
const InlinePanel = createContext(false);

export function InlinePanelProvider(props: { readonly children: ReactNode }) {
  return <InlinePanel value>{props.children}</InlinePanel>;
}

/** Drawn inline (no sheet around it), not in a sheet. */
export const useInlinePanel = () => use(InlinePanel);

export function PanelTitle(props: { readonly className?: string; readonly children: ReactNode }) {
  const inline = useInlinePanel();
  if (inline)
    return (
      <h2 className={cn("font-semibold text-xl leading-snug", props.className)}>
        {props.children}
      </h2>
    );
  return <SheetTitle className={props.className}>{props.children}</SheetTitle>;
}
