import { ChevronDownIcon } from "lucide-react";
import type { ReactNode } from "react";

import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";
import { cn } from "~/lib/utils";

import { useHubHome } from "../phoneRepos/phoneReposData";
import { repoChoices } from "./repoSwitch";

/**
 * Fleet fork (#60): a repo's name as a drop-down of every repo, the current one checked. Picking
 * another calls `onPick`; `top` adds items above the list (the chat line's "Open repo page").
 */
export function RepoSwitcher(props: {
  readonly app: string;
  readonly onPick: (app: string) => void;
  readonly className?: string;
  readonly top?: ReactNode;
}) {
  const apps = repoChoices(useHubHome().repos, props.app);
  return (
    <Menu>
      <MenuTrigger
        render={
          <button
            type="button"
            aria-label={`${props.app}: switch repo`}
            className={cn(
              "flex min-w-0 cursor-pointer items-center gap-1 rounded-md hover:bg-muted",
              props.className,
            )}
          />
        }
      >
        <span className="truncate">{props.app}</span>
        <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
      </MenuTrigger>
      <MenuPopup align="start">
        {props.top ? (
          <>
            {props.top}
            <MenuSeparator />
          </>
        ) : null}
        <MenuGroup>
          <MenuGroupLabel>Switch repo</MenuGroupLabel>
          <MenuRadioGroup
            value={props.app}
            onValueChange={(value: string) => {
              if (value !== props.app) props.onPick(value);
            }}
          >
            {apps.map((app) => (
              <MenuRadioItem key={app} value={app} closeOnClick>
                <span className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate">{app}</span>
                  <MenuRadioItemIndicator />
                </span>
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}
