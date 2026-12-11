import { useRouter } from "@tanstack/react-router";
import { ArrowRightIcon, ExternalLinkIcon } from "lucide-react";

import { Button } from "~/components/ui/button";
import { useSidebar } from "~/components/ui/sidebar";

import { isOutsideLink, itemAddressFor, linkClick, ONE_CHAT_FLAG } from "../fleetLinks";
import { useReleaseFlag } from "../releaseFlags";
import type { NeedLink } from "./needsData";

/**
 * Fleet fork (#58): a Needs you entry's link to its Work Item (or chat, or ticket). A real link, so
 * right-click works. An item opens at its one Review address, and every in-app link opens in
 * place; only another site gets a new tab.
 */
export function OpenNeedLink(props: {
  readonly link: NeedLink | null;
  /** "text": a small inline link, for tight rows like the chat list. */
  readonly look?: "button" | "text";
  readonly size?: "xs" | "sm" | "lg";
  readonly variant?: "ghost" | "outline" | "secondary";
  readonly className?: string;
  /** In place only: what to close before leaving. */
  readonly onOpen?: () => void;
}) {
  const router = useRouter();
  // On a phone an item opens on the phone's Work Items screen, which fits it.
  const { isMobile } = useSidebar();
  const oneChat = useReleaseFlag(ONE_CHAT_FLAG);
  if (!props.link) return null;
  const link = { ...props.link, href: itemAddressFor(props.link.href, isMobile, oneChat) };
  const inPlace = !isOutsideLink(link.href, window.location.origin);
  const href = router.history.createHref(link.href);
  const Icon = inPlace ? ArrowRightIcon : ExternalLinkIcon;
  const anchorProps = inPlace
    ? {
        href,
        onClick: linkClick(() => {
          props.onOpen?.();
          router.history.push(link.href);
        }),
      }
    : { href, target: "_blank", rel: "noopener" };
  if (props.look === "text")
    return (
      <a
        {...anchorProps}
        className="inline-flex shrink-0 items-center gap-0.5 font-medium underline-offset-2 hover:underline"
      >
        <Icon className="size-3" /> {link.label}
      </a>
    );
  return (
    <Button
      size={props.size ?? "xs"}
      variant={props.variant ?? "ghost"}
      className={props.className}
      render={<a {...anchorProps} />}
    >
      <Icon /> {link.label}
    </Button>
  );
}
