import type { ComponentProps, ReactElement } from "react";

import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";

/**
 * Fleet fork (#33): an icon button that always says what it does on hover. The label is both the
 * hover text and the screen-reader name, so the two can't drift apart.
 */
export function TipButton({
  label,
  side = "bottom",
  children,
  ...props
}: Omit<ComponentProps<typeof Button>, "aria-label" | "title"> & {
  readonly label: string;
  readonly side?: "top" | "bottom" | "left" | "right";
}) {
  return (
    <SharedTooltipTrigger
      side={side}
      label={label}
      render={<Button aria-label={label} {...props} />}
    >
      {children}
    </SharedTooltipTrigger>
  );
}

/** Hover text on any control (the project's tooltip, so it matches the rest of T3). */
export function Tip(props: { readonly tip: string; readonly children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger render={props.children} />
      <TooltipPopup>{props.tip}</TooltipPopup>
    </Tooltip>
  );
}
