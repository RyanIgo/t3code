import { ChevronRightIcon } from "lucide-react";

import { cn } from "~/lib/utils";

import { useOneList } from "../needs/OneList";
import { PhoneTopBar } from "../phoneNow/phoneParts";
import { useRepoLinks } from "../useRepoLinks";
import { useScreenNow } from "../useScreenNow";
import { useHubHome, useHubHomeStatus } from "./phoneReposData";
import { repoListLine, repoListRows } from "./repoList.logic";

/**
 * The phone's Repos tab, a page of its own at /hub/repos (the slide-in panel stays on the
 * computer). Each repo in Rigo's saved order says what it waits on; a tap opens its page.
 */
export function PhoneRepoListPage() {
  const { repos } = useHubHome();
  const { loaded, error } = useHubHomeStatus();
  const list = useOneList();
  const links = useRepoLinks();
  const now = useScreenNow();
  const rows = repoListRows(repos, list, now.getTime());
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <PhoneTopBar title={<h1>Repos</h1>} />
      <ul
        aria-label="Repos"
        className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain px-4 pt-2 pb-6"
      >
        {rows.length === 0 ? (
          <li className="rounded-xl border bg-card p-3 text-sm text-muted-foreground">
            {loaded
              ? "No repo pages yet."
              : error
                ? `Can't read the repos (${error}).`
                : "Loading…"}
          </li>
        ) : null}
        {rows.map((row) => {
          const line = repoListLine(row);
          return (
            <li key={row.app}>
              <a
                href={links.href(row.app)}
                onClick={(event) => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey) return;
                  event.preventDefault();
                  links.open(row.app);
                }}
                className="flex min-h-14 touch-manipulation items-center gap-2 rounded-xl border bg-card px-3 py-2 active:bg-muted"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-semibold">{row.app}</span>
                  <span
                    className={cn(
                      "block truncate text-xs",
                      row.answers > 0 ? "text-warning-foreground" : "text-muted-foreground",
                    )}
                  >
                    {line ?? "Nothing waiting"}
                  </span>
                </span>
                <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              </a>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
