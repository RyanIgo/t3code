import { ExternalLinkIcon } from "lucide-react";

/**
 * Fleet fork: the links an entry carries to what it names (a commit, a page), so Rigo can look
 * before he answers. Nothing when it has none.
 */
export function NeedLinks(props: {
  readonly links?: ReadonlyArray<{ readonly label: string; readonly url: string }> | undefined;
}) {
  const links = props.links ?? [];
  if (links.length === 0) return null;
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs" data-need-links>
      {links.map((link) => (
        <a
          key={link.url}
          href={link.url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 font-medium text-primary underline-offset-2 hover:underline"
        >
          {link.label}
          <ExternalLinkIcon className="size-3" />
        </a>
      ))}
    </span>
  );
}
