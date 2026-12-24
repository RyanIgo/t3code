import { useNavigate } from "@tanstack/react-router";
import {
  CalendarClockIcon,
  ChartColumnIcon,
  CircleDotIcon,
  ClipboardListIcon,
  EllipsisIcon,
  GaugeIcon,
  LockIcon,
  ServerIcon,
  SettingsIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { type ReactNode } from "react";

import { readIssueListPreferences } from "~/components/issue/issueListPreferences";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { readPullRequestListPreferences } from "~/components/pullRequest/pullRequestListPreferences";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { useIssuesSupported, usePullRequestsSupported } from "~/state/environments";

import { useFleetNavItem } from "../fleetNavData";
import { useReleaseFlag } from "../releaseFlags";
import { FRIDAY_SUMMARY_FLAG } from "../summary/summary.logic";
import { openSignIn, signInState } from "../signIn/signIn";

/** The phone home's ⋯ menu: pull requests, issues, progress, machines, scheduled tasks, usage, settings. */
export function PhoneMoreMenu() {
  const navigate = useNavigate();
  const pullRequests = usePullRequestsSupported();
  const issues = useIssuesSupported();
  // Sign in (or see that you are) from the phone; the dialog also signs out.
  const signIn = signInState.useValue();
  const progress = useFleetNavItem("progress") !== undefined;
  const summaryListed = useFleetNavItem("summary") !== undefined;
  const summary = useReleaseFlag(FRIDAY_SUMMARY_FLAG) && summaryListed;
  const more: ReadonlyArray<{ label: string; icon: ReactNode; open: () => void }> = [
    ...(pullRequests
      ? [
          {
            label: "Pull requests",
            icon: <PullRequestGlyph.pullRequest />,
            open: () =>
              void navigate({ to: "/pull-requests", search: readPullRequestListPreferences() }),
          },
        ]
      : []),
    ...(issues
      ? [
          {
            label: "Issues",
            icon: <CircleDotIcon />,
            open: () => void navigate({ to: "/issues", search: readIssueListPreferences() }),
          },
        ]
      : []),
    ...(progress
      ? [
          {
            label: "Progress",
            icon: <ChartColumnIcon />,
            open: () => void navigate({ to: "/hub/$page", params: { page: "progress" } }),
          },
        ]
      : []),
    ...(summary
      ? [
          {
            label: "Friday summary",
            icon: <ClipboardListIcon />,
            open: () => void navigate({ to: "/hub/$page", params: { page: "summary" } }),
          },
        ]
      : []),
    {
      label: "Machines",
      icon: <ServerIcon />,
      open: () => void navigate({ to: "/hub/$page", params: { page: "machines" } }),
    },
    {
      label: "Scheduled tasks",
      icon: <CalendarClockIcon />,
      open: () => void navigate({ to: "/hub/$page", params: { page: "scheduled" } }),
    },
    ...(signIn.known
      ? [
          {
            label: signIn.signedIn ? "Signed in as Rigo" : "Sign in",
            icon: signIn.signedIn ? <ShieldCheckIcon /> : <LockIcon />,
            open: () => void openSignIn(),
          },
        ]
      : []),
    { label: "Usage", icon: <GaugeIcon />, open: () => void navigate({ to: "/usage" }) },
    { label: "Settings", icon: <SettingsIcon />, open: () => void navigate({ to: "/settings" }) },
  ];

  return (
    <Menu>
      <MenuTrigger
        render={
          <button
            type="button"
            aria-label="More"
            className="flex size-11 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-muted"
          />
        }
      >
        <EllipsisIcon className="size-5" />
      </MenuTrigger>
      <MenuPopup align="end">
        {more.map((item) => (
          <MenuItem key={item.label} density="touch" className="min-h-11" onClick={item.open}>
            {item.icon}
            {item.label}
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}
