import { useRouter } from "@tanstack/react-router";
import { ArrowRightIcon, ExternalLinkIcon } from "lucide-react";

import { useOneAddress } from "~/components/review/reviewWindow";
import { Button } from "~/components/ui/button";
import { useSidebar } from "~/components/ui/sidebar";

import { isOutsideLink, itemAddressFor, linkClick } from "../fleetLinks";
import type { NeedLink } from "./needsData";

/**
 * Fleet fork (#58): a Needs you entry's link to its Work Item (or chat, or ticket). A real link, so
 * right-click works. On a computer it opens a new tab; on the phone it opens in place. With one address on,
 * an item opens at its one Review address, and every in-app link opens in place; only another
 * site gets a new tab.
 */
export function OpenNeedLink(props: {
  readonly link: NeedLink | null;
  readonly inPlace?: boolean;
  /** "text": a small inline link, for tight rows like the chat list. */
  readonly look?: "button" | "text";
  readonly size?: "xs" | "sm" | "lg";
  readonly variant?: "ghost" | "outline" | "secondary";
  readonly className?: string;
  /** In place only: what to close before leaving. */
  readonly onOpen?: () => void;
}) {
  const router = useRouter();
  const oneAddress = useOneAddress();
  // On a phone an item opens on the phone's Work Items screen, which fits it.
  const { isMobile } = useSidebar();
  if (!props.link) return null;
  const link = oneAddress
    ? { ...props.link, href: itemAddressFor(props.link.href, isMobile) }
    : props.link;
  const inPlace = oneAddress
    ? !isOutsideLink(link.href, window.location.origin)
    : props.inPlace === true;
  const href = router.history.createHref(link.href);
  const Icon = oneAddress && inPlace ? ArrowRightIcon : ExternalLinkIcon;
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
